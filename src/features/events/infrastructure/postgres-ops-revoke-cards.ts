import "server-only";

import { Client } from "pg";

import { writeAuditEntry } from "@/lib/db/operations-audit";

import type {
  RevokeCardsConnection,
  RevokeCardsGateway,
  RevokeCardsInput,
  RevokeCardsPreview,
  RevokeCardsResult,
} from "../application/ops-revoke-cards-command";

// The command as SQL, on one connection as krajozbior_ops (DATABASE_OPS_URL; D-20, D-21), in ONE
// transaction (D-E6-9 point 3): (a) the number of cards in the window, (b) an unknown event leaves
// a `rejected` entry, (c) no cards is a `noop` without an entry, (d) the entry `revoke_event_cards`
// with the reason, (e) the deletion by `revoke_event_cards()`, which the database allows only with
// that entry in the same transaction and with the same number. The parameters of (a) and (e) and
// `after.from` / `after.to` of (d) come from the same two `Date` objects (audit S-4).
// The entry has no subject: the operator never learns who held a card.

export type QueryClient = Readonly<{
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}>;

async function revoke(client: QueryClient, input: RevokeCardsInput): Promise<RevokeCardsResult> {
  const { eventId, window, operator, reason } = input;
  const params = [eventId, window.from, window.to];
  const target = { event_id: eventId, from: window.fromIso, to: window.toIso };

  const summary = await client.query(
    `select organization_id, card_count
       from public.ops_event_cards_summary($1::uuid, $2::timestamptz, $3::timestamptz)`,
    params,
  );
  const row = summary.rows[0];

  if (row === undefined) {
    const auditId = await writeAuditEntry(client, {
      operation: "revoke_event_cards",
      operator,
      reason,
      subjectUserId: null,
      organizationId: null,
      before: null,
      after: target,
      outcome: "rejected",
      code: "event_not_found",
    });

    return { outcome: "rejected", code: "event_not_found", auditId };
  }

  const organizationId = row.organization_id as string;
  const count = Number(row.card_count);

  if (count === 0) {
    return { outcome: "noop", organizationId };
  }

  const auditId = await writeAuditEntry(client, {
    operation: "revoke_event_cards",
    operator,
    reason,
    subjectUserId: null,
    organizationId,
    before: null,
    after: { ...target, revoked_count: count },
    outcome: "applied",
    code: null,
  });
  const deleted = await client.query(
    `select public.revoke_event_cards($1::uuid, $2::timestamptz, $3::timestamptz) as revoked`,
    params,
  );

  return {
    outcome: "applied",
    auditId,
    organizationId,
    revokedCount: Number(deleted.rows[0]!.revoked),
  };
}

// `--dry-run`: the same count query as (a), outside any transaction and with no write of any kind.
async function preview(client: QueryClient, input: RevokeCardsInput): Promise<RevokeCardsPreview> {
  const { eventId, window } = input;
  const summary = await client.query(
    `select organization_id, card_count
       from public.ops_event_cards_summary($1::uuid, $2::timestamptz, $3::timestamptz)`,
    [eventId, window.from, window.to],
  );
  const row = summary.rows[0];

  if (row === undefined) {
    return { outcome: "event_not_found" };
  }

  return {
    outcome: "preview",
    organizationId: row.organization_id as string,
    cardCount: Number(row.card_count),
  };
}

export function createRevokeCardsGateway(client: QueryClient): RevokeCardsGateway {
  return {
    preview: (input) => preview(client, input),
    revoke: async (input) => {
      await client.query("begin");
      try {
        const result = await revoke(client, input);

        await client.query("commit");

        return result;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      }
    },
  };
}

// A lock wait of at most 5 s and a run of at most 30 s, as `ops:curator`; either error (55P03,
// 57014) ends the command as an infrastructure failure, nothing saved.
const LOCK_TIMEOUT_MS = 5_000;
const STATEMENT_TIMEOUT_MS = 30_000;

// One connection as krajozbior_ops (DATABASE_OPS_URL).
export async function connectRevokeCards(connectionString: string): Promise<RevokeCardsConnection> {
  const client = new Client({
    connectionString,
    lock_timeout: LOCK_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
  });

  await client.connect();

  return {
    gateway: createRevokeCardsGateway(client as unknown as QueryClient),
    close: () => client.end(),
  };
}
