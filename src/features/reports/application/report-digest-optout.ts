import { CURATOR_WRITE_ACTION, curatorWriteLimit } from "@/features/catalog/domain/limits";
import type { ActionRateLimiter } from "@/features/identity/domain/action-rate-limit";
import {
  AuthenticationRequiredError,
  requireActor,
  type Actor,
} from "@/features/identity/domain/actor";
import type { TransactionContext } from "@/lib/db/user-context";

// The personal switch of the daily e-mail about new reports (D-77): each member of an
// organization turns the message off and on for themselves, per organization; it is on by
// default. The actor is always the signed-in person, never a value from the caller; the database
// repeats the check (a member of an approved organization, one's own rows only).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DigestOptOutRepository = Readonly<{
  /** Whether the actor is a member of the (approved) organization. */
  isMember(tx: TransactionContext, organizationId: string): Promise<boolean>;
  /** True when the actor has not turned the message off for this organization. */
  isEnabled(tx: TransactionContext, organizationId: string): Promise<boolean>;
  setEnabled(tx: TransactionContext, organizationId: string, enabled: boolean): Promise<void>;
}>;

export type DigestOptOutDeps = Readonly<{
  /** The same write limit as the other writes of a curator (counted per user). */
  limiter: ActionRateLimiter;
  withUserContext: <T>(actor: Actor, work: (tx: TransactionContext) => Promise<T>) => Promise<T>;
  repository: DigestOptOutRepository;
}>;

export type DigestOptOutOutcome =
  | Readonly<{ status: "ok"; enabled: boolean }>
  | Readonly<{ status: "unauthenticated" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "rate_limited"; retryAfterSeconds: number }>;

function admit(actor: Actor | null): Actor | null {
  try {
    return requireActor(actor);
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return null;
    }
    throw error;
  }
}

/** Whether the actor gets the daily e-mail of the organization. A foreign one is `not_found`. */
export async function getReportDigestSetting(
  actor: Actor | null,
  organizationId: string,
  deps: DigestOptOutDeps,
): Promise<DigestOptOutOutcome> {
  const admitted = admit(actor);

  if (admitted === null) {
    return { status: "unauthenticated" };
  }

  if (!UUID.test(organizationId)) {
    return { status: "not_found" };
  }

  return deps.withUserContext(admitted, async (tx) =>
    (await deps.repository.isMember(tx, organizationId))
      ? { status: "ok", enabled: await deps.repository.isEnabled(tx, organizationId) }
      : { status: "not_found" },
  );
}

/** Turns the daily e-mail of the organization on or off for the actor (idempotent). */
export async function setReportDigestSetting(
  actor: Actor | null,
  organizationId: string,
  enabled: boolean,
  deps: DigestOptOutDeps,
): Promise<DigestOptOutOutcome> {
  const admitted = admit(actor);

  if (admitted === null) {
    return { status: "unauthenticated" };
  }

  // Counted before anything else is checked, like the other curator writes.
  const limit = await deps.limiter.reserve(CURATOR_WRITE_ACTION, admitted.id, curatorWriteLimit);

  if (!limit.allowed) {
    return { status: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };
  }

  if (!UUID.test(organizationId)) {
    return { status: "not_found" };
  }

  return deps.withUserContext(admitted, async (tx) => {
    if (!(await deps.repository.isMember(tx, organizationId))) {
      return { status: "not_found" } as const;
    }

    await deps.repository.setEnabled(tx, organizationId, enabled);

    return { status: "ok", enabled } as const;
  });
}
