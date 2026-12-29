import { parseArgs } from "node:util";

import { z } from "zod";

import { auditOperatorSchema, auditReasonSchema } from "@/lib/db/operations-audit";

import {
  parseRevokeWindow,
  type RevokeWindow,
  type RevokeWindowRefusal,
} from "../domain/revoke-window";

// Pure part of the ops:revoke-cards command (spec E6, D-E6-9 point 3, N6): argument parsing and the
// mapping of results and errors to exit codes. No I/O of its own, so it runs without a database.
// The command takes legendary cards of ONE event back in a window of time, as `krajozbior_ops`,
// with an entry `revoke_event_cards` in the operations audit in the same transaction.
// Exit codes: 0 applied/noop, 2 input error, 3 domain refusal, 1 infrastructure failure.

export type RevokeCardsInput = Readonly<{
  eventId: string;
  window: RevokeWindow;
  operator: string;
  reason: string;
}>;

export type RevokeCardsResult =
  | Readonly<{ outcome: "applied"; auditId: string; organizationId: string; revokedCount: number }>
  | Readonly<{ outcome: "noop"; organizationId: string }>
  | Readonly<{ outcome: "rejected"; code: "event_not_found"; auditId: string }>;

// Result of `--dry-run`: only the number of cards, nothing is written (not even an audit entry).
export type RevokeCardsPreview =
  | Readonly<{ outcome: "preview"; organizationId: string; cardCount: number }>
  | Readonly<{ outcome: "event_not_found" }>;

export type RevokeCardsGateway = Readonly<{
  revoke: (input: RevokeCardsInput) => Promise<RevokeCardsResult>;
  preview: (input: RevokeCardsInput) => Promise<RevokeCardsPreview>;
}>;

export type RevokeCardsConnection = Readonly<{
  gateway: RevokeCardsGateway;
  close: () => Promise<void>;
}>;

export type RevokeCardsCliOutput = Readonly<{
  exitCode: 0 | 1 | 2 | 3;
  stdout: readonly string[];
  stderr: readonly string[];
}>;

export type ParsedRevokeCards =
  | Readonly<{ ok: true; command: RevokeCardsInput; dryRun: boolean }>
  | Readonly<{ ok: false; hint: string }>;

const USAGE = [
  "Użycie:",
  '  ops:revoke-cards --event-id <uuid> --from <początek> --to <koniec> --reason "<powód>" [--operator <etykieta>] [--dry-run]',
  "--dry-run tylko liczy karty w przedziale: niczego nie zapisuje, nawet wpisu w dzienniku.",
  "Początek i koniec: data i godzina ze strefą, np. 2026-05-16T17:00:00Z albo 2026-05-16T19:00:00+02:00,",
  "z dokładnością do milisekundy; przedział to [początek, koniec), koniec nie może być w przyszłości.",
  "Polecenie służy wyłącznie do cofania kart po zgłoszonym błędzie; powód trafia do dziennika na stałe,",
  "bez adresów e-mail (znak @) i bez nazwisk.",
].join("\n");

const FLAGS = ["event-id", "from", "to", "reason", "operator"] as const;

const argsSchema = z.strictObject({
  "event-id": z.uuid(),
  from: z.string().min(1),
  to: z.string().min(1),
  reason: auditReasonSchema,
  operator: auditOperatorSchema,
});

const WINDOW_HINTS: Record<RevokeWindowRefusal, string> = {
  invalid_moment: "początek i koniec to data i godzina ze strefą (np. 2026-05-16T17:00:00Z)",
  sub_millisecond: "początek i koniec podaj z dokładnością do milisekundy (bez mikrosekund)",
  not_ordered: "początek musi być przed końcem",
  future: "koniec nie może być w przyszłości",
};

// Hints name flags only, never the values.
function issueHint(error: z.ZodError): string {
  const parts = error.issues.map((issue) => {
    if (issue.code === "unrecognized_keys") {
      return `flaga niedozwolona w tej komendzie: ${issue.keys.join(", ")}`;
    }

    const flag = issue.path.map(String).join(".");

    return `nieprawidłowa lub brakująca flaga --${flag}`;
  });

  return [...new Set(parts)].join("; ");
}

export function parseOpsRevokeCardsArgs(
  argv: readonly string[],
  now: Date,
  defaultOperator?: string,
): ParsedRevokeCards {
  let parsed;

  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        ...Object.fromEntries(FLAGS.map((flag) => [flag, { type: "string" as const }])),
        "dry-run": { type: "boolean" as const },
      },
    });
  } catch {
    return { ok: false, hint: "Nieznana flaga lub flaga bez wartości." };
  }
  if (parsed.positionals.length > 0) {
    return { ok: false, hint: "Polecenie nie przyjmuje argumentów poza flagami." };
  }

  const { "dry-run": dryRun, ...flagValues } = parsed.values;
  const raw = { ...flagValues } as Record<string, string | undefined>;

  raw.operator ??= defaultOperator;

  const result = argsSchema.safeParse(raw);

  if (!result.success) {
    return { ok: false, hint: issueHint(result.error) };
  }

  const values = result.data;
  const window = parseRevokeWindow(values.from, values.to, now);

  if (!window.ok) {
    return { ok: false, hint: WINDOW_HINTS[window.reason] };
  }

  return {
    ok: true,
    dryRun: dryRun === true,
    command: {
      eventId: values["event-id"].toLowerCase(),
      window: window.window,
      operator: values.operator,
      reason: values.reason,
    },
  };
}

export function revokeInputErrorOutput(hint: string): RevokeCardsCliOutput {
  return { exitCode: 2, stdout: [], stderr: [`Błąd wejścia: ${hint}`, USAGE] };
}

// Only the SQLSTATE class (first two characters) is shown: messages and SQL could carry
// identifiers or the connection string. `55000` is the refusal of the database when the number of
// cards changed between the summary and the deletion (a card granted or taken back in the
// meantime): nothing is saved, the command can simply be run again.
export function revokeErrorOutput(error: unknown): RevokeCardsCliOutput {
  const code = (error as { code?: unknown } | null)?.code;
  const sqlState = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;

  if (error instanceof Error && error.name === "ServerConfigError") {
    return { exitCode: 1, stdout: [], stderr: [error.message] };
  }
  if (sqlState === "55000") {
    return {
      exitCode: 1,
      stdout: [],
      stderr: [
        "Liczba kart zmieniła się w trakcie polecenia; nic nie zapisano, uruchom polecenie jeszcze raz.",
        "SQLSTATE: klasa 55",
      ],
    };
  }

  if (sqlState === "22023") {
    return {
      exitCode: 1,
      stdout: [],
      stderr: [
        "Baza odrzuciła przedział: koniec jest w przyszłości według zegara bazy albo dane są niepoprawne; nic nie zapisano. Podaj wcześniejszy koniec.",
        "SQLSTATE: klasa 22",
      ],
    };
  }

  const detail =
    sqlState === undefined ? "brak (błąd połączenia lub roli)" : `klasa ${sqlState.slice(0, 2)}`;

  return {
    exitCode: 1,
    stdout: [],
    stderr: [
      "Operacja przerwana awarią infrastruktury; nic nie zapisano, można ponowić polecenie.",
      `SQLSTATE: ${detail}`,
    ],
  };
}

function finish(input: RevokeCardsInput, result: RevokeCardsResult): RevokeCardsCliOutput {
  const base = {
    outcome: result.outcome,
    eventId: input.eventId,
    from: input.window.fromIso,
    to: input.window.toIso,
  };

  if (result.outcome === "rejected") {
    return {
      exitCode: 3,
      stdout: [JSON.stringify({ ...base, code: result.code, auditId: result.auditId })],
      stderr: [
        "Odmowa: nie ma wydarzenia o tym identyfikatorze (ani szkicu, który kart nie daje).",
      ],
    };
  }
  if (result.outcome === "noop") {
    return {
      exitCode: 0,
      stdout: [JSON.stringify({ ...base, revokedCount: 0 })],
      stderr: ["W tym przedziale nie ma kart tego wydarzenia; niczego nie zmieniono."],
    };
  }

  return {
    exitCode: 0,
    stdout: [
      JSON.stringify({ ...base, auditId: result.auditId, revokedCount: result.revokedCount }),
    ],
    stderr: [],
  };
}

// The preview names the window as given (no audit id: nothing was written).
function finishPreview(input: RevokeCardsInput, preview: RevokeCardsPreview): RevokeCardsCliOutput {
  const base = { eventId: input.eventId, from: input.window.fromIso, to: input.window.toIso };

  if (preview.outcome === "event_not_found") {
    return {
      exitCode: 3,
      stdout: [JSON.stringify({ outcome: "rejected", ...base, code: "event_not_found" })],
      stderr: [
        "Odmowa: nie ma wydarzenia o tym identyfikatorze (ani szkicu, który kart nie daje). Podgląd niczego nie zapisał.",
      ],
    };
  }

  return {
    exitCode: 0,
    stdout: [JSON.stringify({ outcome: "preview", ...base, cardCount: preview.cardCount })],
    stderr: [],
  };
}

export type OpsRevokeCardsDeps = Readonly<{
  getConnectionString: () => string;
  connect: (connectionString: string) => Promise<RevokeCardsConnection>;
  defaultOperator?: string;
  now: () => Date;
}>;

// Validates before connecting; the connection string is read only afterwards.
export async function runOpsRevokeCards(
  argv: readonly string[],
  deps: OpsRevokeCardsDeps,
): Promise<RevokeCardsCliOutput> {
  const parsed = parseOpsRevokeCardsArgs(argv, deps.now(), deps.defaultOperator);

  if (!parsed.ok) {
    return revokeInputErrorOutput(parsed.hint);
  }

  try {
    const connection = await deps.connect(deps.getConnectionString());

    try {
      if (parsed.dryRun) {
        return finishPreview(parsed.command, await connection.gateway.preview(parsed.command));
      }

      return finish(parsed.command, await connection.gateway.revoke(parsed.command));
    } finally {
      await connection.close().catch(() => undefined);
    }
  } catch (error) {
    return revokeErrorOutput(error);
  }
}
