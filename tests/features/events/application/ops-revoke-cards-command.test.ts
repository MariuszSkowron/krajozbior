import { describe, expect, it, vi } from "vitest";

import {
  parseOpsRevokeCardsArgs,
  revokeErrorOutput,
  revokeInputErrorOutput,
  runOpsRevokeCards,
  type RevokeCardsConnection,
  type RevokeCardsInput,
  type RevokeCardsPreview,
  type RevokeCardsResult,
} from "@/features/events/application/ops-revoke-cards-command";
import {
  createRevokeCardsGateway,
  type QueryClient,
} from "@/features/events/infrastructure/postgres-ops-revoke-cards";

const NOW = new Date("2026-05-17T10:00:00.000Z");
const EVENT = "0b1f6c1e-3f0e-4a5e-9d56-0c7f3f0d6a11";
const base = [
  "--event-id",
  EVENT,
  "--from",
  "2026-05-16T17:00:00.000Z",
  "--to",
  "2026-05-16T19:00:00.000Z",
  "--reason",
  "Zla strefa czasowa",
];

function connection(
  result: RevokeCardsResult | Error,
  previewResult: RevokeCardsPreview = {
    outcome: "preview",
    organizationId: "org-1",
    cardCount: 4,
  },
): {
  connect: () => Promise<RevokeCardsConnection>;
  revoke: ReturnType<typeof vi.fn>;
  preview: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  const preview = vi.fn<(input: RevokeCardsInput) => Promise<RevokeCardsPreview>>(
    async () => previewResult,
  );
  const revoke = vi.fn<(input: RevokeCardsInput) => Promise<RevokeCardsResult>>(async () => {
    if (result instanceof Error) {
      throw result;
    }

    return result;
  });
  const close = vi.fn(async () => undefined);

  return {
    connect: async () => ({ gateway: { revoke, preview }, close }),
    revoke,
    preview,
    close,
  };
}

const deps = (target: ReturnType<typeof connection>) => ({
  getConnectionString: () => "postgres://ops",
  connect: target.connect,
  defaultOperator: "op-1",
  now: () => NOW,
});

describe("ops:revoke-cards argument parsing", () => {
  it("parses the command and builds the window once", () => {
    const parsed = parseOpsRevokeCardsArgs([...base, "--operator", "Operator"], NOW);

    expect(parsed).toMatchObject({
      ok: true,
      command: {
        eventId: EVENT,
        operator: "Operator",
        reason: "Zla strefa czasowa",
        window: { fromIso: "2026-05-16T17:00:00.000Z", toIso: "2026-05-16T19:00:00.000Z" },
      },
    });
  });

  it("takes the default operator and lowercases the id of the event", () => {
    const parsed = parseOpsRevokeCardsArgs(
      ["--event-id", EVENT.toUpperCase(), ...base.slice(2)],
      NOW,
      "op-1",
    );

    expect(parsed).toMatchObject({ ok: true, command: { eventId: EVENT, operator: "op-1" } });
  });

  it("refuses bad input with a hint that names flags, not values", () => {
    expect(parseOpsRevokeCardsArgs(base, NOW)).toEqual({
      ok: false,
      hint: "nieprawidłowa lub brakująca flaga --operator",
    });
    expect(
      parseOpsRevokeCardsArgs(["--event-id", "nie-uuid", ...base.slice(2)], NOW, "op"),
    ).toEqual({ ok: false, hint: "nieprawidłowa lub brakująca flaga --event-id" });
    expect(parseOpsRevokeCardsArgs([...base, "--email", "a@b.pl"], NOW, "op")).toMatchObject({
      ok: false,
    });
    expect(parseOpsRevokeCardsArgs(["--bogus"], NOW, "op")).toEqual({
      ok: false,
      hint: "Nieznana flaga lub flaga bez wartości.",
    });
    expect(parseOpsRevokeCardsArgs(["cofnij", ...base], NOW, "op")).toEqual({
      ok: false,
      hint: "Polecenie nie przyjmuje argumentów poza flagami.",
    });

    const withAddress = parseOpsRevokeCardsArgs(
      [...base.slice(0, 6), "--reason", "Skarga od jan@example.com"],
      NOW,
      "op",
    );

    expect(withAddress).toEqual({ ok: false, hint: "nieprawidłowa lub brakująca flaga --reason" });
  });

  it("explains every refusal of the window and refuses microseconds before any database call", () => {
    const withWindow = (from: string, to: string) => [
      "--event-id",
      EVENT,
      "--from",
      from,
      "--to",
      to,
      "--reason",
      "r",
    ];
    const hint = (from: string, to: string) => {
      const parsed = parseOpsRevokeCardsArgs(withWindow(from, to), NOW, "op");

      return parsed.ok ? "" : parsed.hint;
    };

    expect(hint("wczoraj", "2026-05-16T19:00:00Z")).toContain("ze strefą");
    expect(hint("2026-05-16T17:00:00.123456Z", "2026-05-16T19:00:00Z")).toContain("milisekundy");
    expect(hint("2026-05-16T19:00:00Z", "2026-05-16T17:00:00Z")).toContain("przed końcem");
    expect(hint("2026-05-16T17:00:00Z", "2026-05-18T19:00:00Z")).toContain("w przyszłości");
  });
});

describe("ops:revoke-cards --dry-run (preview for scripts/ops/deploy.ps1)", () => {
  it("parses the switch and leaves it off by default", () => {
    expect(parseOpsRevokeCardsArgs([...base, "--operator", "Op", "--dry-run"], NOW)).toMatchObject({
      ok: true,
      dryRun: true,
    });
    expect(parseOpsRevokeCardsArgs([...base, "--operator", "Op"], NOW)).toMatchObject({
      ok: true,
      dryRun: false,
    });
    // A value after the switch is a stray argument, not part of the switch.
    expect(parseOpsRevokeCardsArgs([...base, "--operator", "Op", "--dry-run", "x"], NOW)).toEqual({
      ok: false,
      hint: "Polecenie nie przyjmuje argumentów poza flagami.",
    });
  });

  it("prints only the number of cards, exit 0, and never calls revoke", async () => {
    const target = connection({ outcome: "noop", organizationId: "org-1" });
    const output = await runOpsRevokeCards([...base, "--dry-run"], deps(target));

    expect(output.exitCode).toBe(0);
    expect(JSON.parse(output.stdout[0]!)).toEqual({
      outcome: "preview",
      eventId: EVENT,
      from: "2026-05-16T17:00:00.000Z",
      to: "2026-05-16T19:00:00.000Z",
      cardCount: 4,
    });
    expect(output.stdout[0]).not.toContain("auditId");
    expect(target.preview).toHaveBeenCalledTimes(1);
    expect(target.revoke).not.toHaveBeenCalled();
    expect(target.close).toHaveBeenCalledTimes(1);
  });

  it("exit 3 for an unknown event, again without a write", async () => {
    const target = connection(new Error("unused"), { outcome: "event_not_found" });
    const output = await runOpsRevokeCards([...base, "--dry-run"], deps(target));

    expect(output.exitCode).toBe(3);
    expect(JSON.parse(output.stdout[0]!)).toMatchObject({
      outcome: "rejected",
      code: "event_not_found",
    });
    expect(output.stdout[0]).not.toContain("auditId");
    expect(target.revoke).not.toHaveBeenCalled();
  });

  it("validates before connecting, also with the switch", async () => {
    const target = connection({ outcome: "noop", organizationId: "org-1" });
    const connect = vi.fn(target.connect);
    const output = await runOpsRevokeCards(["--dry-run"], { ...deps(target), connect });

    expect(output.exitCode).toBe(2);
    expect(connect).not.toHaveBeenCalled();
  });

  it("the gateway counts with one read query: no transaction, no entry, no deletion", async () => {
    const calls: string[] = [];
    const queryClient: QueryClient = {
      query: async (sql) => {
        calls.push(sql.trim().split(/\s+/)[0]!);

        return { rows: [{ organization_id: "org-1", card_count: "7" }] };
      },
    };
    const window = {
      from: new Date("2026-05-16T17:00:00.000Z"),
      to: new Date("2026-05-16T19:00:00.000Z"),
      fromIso: "2026-05-16T17:00:00.000Z",
      toIso: "2026-05-16T19:00:00.000Z",
    };
    const gateway = createRevokeCardsGateway(queryClient);

    expect(
      await gateway.preview({ eventId: EVENT, window, operator: "Op", reason: "Powod" }),
    ).toEqual({ outcome: "preview", organizationId: "org-1", cardCount: 7 });
    expect(calls).toEqual(["select"]);

    const empty = createRevokeCardsGateway({ query: async () => ({ rows: [] }) });

    expect(
      await empty.preview({ eventId: EVENT, window, operator: "Op", reason: "Powod" }),
    ).toEqual({ outcome: "event_not_found" });
  });
});

describe("ops:revoke-cards results and exit codes", () => {
  it("exit 0 and the number of cards for an applied revoke, with the window as in the audit", async () => {
    const target = connection({
      outcome: "applied",
      auditId: "audit-1",
      organizationId: "org-1",
      revokedCount: 3,
    });
    const output = await runOpsRevokeCards(base.concat(["--operator", "Op"]), deps(target));

    expect(output.exitCode).toBe(0);
    expect(JSON.parse(output.stdout[0]!)).toEqual({
      outcome: "applied",
      eventId: EVENT,
      from: "2026-05-16T17:00:00.000Z",
      to: "2026-05-16T19:00:00.000Z",
      auditId: "audit-1",
      revokedCount: 3,
    });
    expect(output.stderr).toEqual([]);
    expect(target.revoke).toHaveBeenCalledTimes(1);
    expect(target.close).toHaveBeenCalledTimes(1);
  });

  it("exit 0 with a hint for a noop and exit 3 for an unknown event", async () => {
    const noop = await runOpsRevokeCards(
      base,
      deps(connection({ outcome: "noop", organizationId: "org-1" })),
    );
    const unknown = await runOpsRevokeCards(
      base,
      deps(connection({ outcome: "rejected", code: "event_not_found", auditId: "audit-2" })),
    );

    expect(noop.exitCode).toBe(0);
    expect(JSON.parse(noop.stdout[0]!)).toMatchObject({ outcome: "noop", revokedCount: 0 });
    expect(noop.stderr).toHaveLength(1);
    expect(unknown.exitCode).toBe(3);
    expect(JSON.parse(unknown.stdout[0]!)).toMatchObject({
      outcome: "rejected",
      code: "event_not_found",
    });
  });

  it("exit 2 with the usage and no connection when the input is wrong", async () => {
    const target = connection({ outcome: "noop", organizationId: "org-1" });
    const connect = vi.fn(target.connect);
    const output = await runOpsRevokeCards(["--event-id", "x"], { ...deps(target), connect });

    expect(output.exitCode).toBe(2);
    expect(output.stderr[1]).toContain("Użycie:");
    expect(connect).not.toHaveBeenCalled();
    expect(revokeInputErrorOutput("x").exitCode).toBe(2);
  });

  it("exit 1 on a failure, shows only the class of the SQLSTATE and closes the connection", async () => {
    const target = connection(Object.assign(new Error("password=secret"), { code: "57014" }));
    const output = await runOpsRevokeCards(base, deps(target));

    expect(output.exitCode).toBe(1);
    expect(JSON.stringify(output)).not.toContain("secret");
    expect(output.stderr[1]).toBe("SQLSTATE: klasa 57");
    expect(target.close).toHaveBeenCalledTimes(1);
  });

  it("tells the operator to run the command again when the database refuses with 55000", () => {
    const output = revokeErrorOutput(Object.assign(new Error("x"), { code: "55000" }));

    expect(output.exitCode).toBe(1);
    expect(output.stderr[0]).toContain("jeszcze raz");
  });

  it("reports a window the database refuses with 22023 as wrong input, not as an infrastructure failure", () => {
    const output = revokeErrorOutput(Object.assign(new Error("x"), { code: "22023" }));

    expect(output.exitCode).toBe(1);
    expect(output.stderr[0]).toContain("Podaj wcześniejszy koniec");
    expect(output.stderr[0]).not.toContain("awarią infrastruktury");
    expect(output.stderr[1]).toBe("SQLSTATE: klasa 22");
  });

  it("maps a missing configuration, a connection error and a non-error to exit 1", async () => {
    const config = Object.assign(new Error("Brakuje DATABASE_OPS_URL"), {
      name: "ServerConfigError",
    });
    const configOutput = await runOpsRevokeCards(base, {
      ...deps(connection({ outcome: "noop", organizationId: "o" })),
      getConnectionString: () => {
        throw config;
      },
    });

    expect(configOutput).toEqual({ exitCode: 1, stdout: [], stderr: ["Brakuje DATABASE_OPS_URL"] });
    expect(revokeErrorOutput(new Error("no code")).stderr[1]).toBe(
      "SQLSTATE: brak (błąd połączenia lub roli)",
    );
    expect(revokeErrorOutput(null).exitCode).toBe(1);
  });

  it("does not let a failing close hide the result", async () => {
    const target = connection({ outcome: "noop", organizationId: "org-1" });
    const output = await runOpsRevokeCards(base, {
      ...deps(target),
      connect: async () => ({
        gateway: {
          revoke: async () => ({ outcome: "noop", organizationId: "org-1" }),
          preview: async () => ({ outcome: "event_not_found" }),
        },
        close: async () => {
          throw new Error("close");
        },
      }),
    });

    expect(output.exitCode).toBe(0);
  });
});

describe("the gateway of ops:revoke-cards (one transaction, one window)", () => {
  const window = {
    from: new Date("2026-05-16T17:00:00.000Z"),
    to: new Date("2026-05-16T19:00:00.000Z"),
    fromIso: "2026-05-16T17:00:00.000Z",
    toIso: "2026-05-16T19:00:00.000Z",
  };
  const input: RevokeCardsInput = { eventId: EVENT, window, operator: "Op", reason: "Powod" };

  function client(rowsFor: (sql: string) => Record<string, unknown>[]) {
    const calls: { sql: string; params?: unknown[] }[] = [];
    const queryClient: QueryClient = {
      query: async (sql, params) => {
        calls.push({ sql, params });

        return { rows: rowsFor(sql) };
      },
    };

    return { calls, queryClient };
  }

  it("writes the entry before the deletion and gives both functions and the entry the same moments", async () => {
    const { calls, queryClient } = client((sql) => {
      if (sql.includes("ops_event_cards_summary")) {
        return [{ organization_id: "org-1", card_count: "3" }];
      }
      if (sql.includes("revoke_event_cards(")) {
        return [{ revoked: 3 }];
      }

      return [{ id: "audit-1" }];
    });
    const result = await createRevokeCardsGateway(queryClient).revoke(input);

    expect(result).toEqual({
      outcome: "applied",
      auditId: "audit-1",
      organizationId: "org-1",
      revokedCount: 3,
    });
    expect(calls.map((call) => call.sql.trim().split(/\s+/)[0])).toEqual([
      "begin",
      "select",
      "insert",
      "select",
      "commit",
    ]);

    const [, summary, audit, revoke] = calls;
    const after = JSON.parse(audit!.params![6] as string);

    expect(summary!.params).toEqual([EVENT, window.from, window.to]);
    expect(revoke!.params).toEqual([EVENT, window.from, window.to]);
    expect(after).toEqual({
      event_id: EVENT,
      from: "2026-05-16T17:00:00.000Z",
      to: "2026-05-16T19:00:00.000Z",
      revoked_count: 3,
    });
    // No person in the entry: no subject, the organization of the event.
    expect(audit!.params![2]).toBeNull();
    expect(audit!.params![3]).toBe("org-1");
    expect(audit!.params![4]).toBe("applied");
    // Same instants as the Date objects of the parameters.
    expect(new Date(after.from).getTime()).toBe(window.from.getTime());
    expect(new Date(after.to).getTime()).toBe(window.to.getTime());
  });

  it("leaves a rejected entry for an unknown event and nothing for zero cards", async () => {
    const unknown = client((sql) =>
      sql.includes("ops_event_cards_summary") ? [] : [{ id: "a-2" }],
    );

    expect(await createRevokeCardsGateway(unknown.queryClient).revoke(input)).toEqual({
      outcome: "rejected",
      code: "event_not_found",
      auditId: "a-2",
    });
    expect(unknown.calls[2]!.params![4]).toBe("rejected");
    expect(unknown.calls[2]!.params![8]).toBe("event_not_found");

    const none = client(() => [{ organization_id: "org-1", card_count: 0 }]);

    expect(await createRevokeCardsGateway(none.queryClient).revoke(input)).toEqual({
      outcome: "noop",
      organizationId: "org-1",
    });
    expect(none.calls.map((call) => call.sql.trim().split(/\s+/)[0])).toEqual([
      "begin",
      "select",
      "commit",
    ]);
  });

  it("rolls back and rethrows on an error, even when the rollback fails", async () => {
    const calls: string[] = [];
    const queryClient: QueryClient = {
      query: async (sql) => {
        calls.push(sql.trim().split(/\s+/)[0]!);
        if (sql.includes("ops_event_cards_summary")) {
          throw new Error("boom");
        }
        if (sql.trim() === "rollback") {
          throw new Error("rollback failed");
        }

        return { rows: [] };
      },
    };

    await expect(createRevokeCardsGateway(queryClient).revoke(input)).rejects.toThrow("boom");
    expect(calls).toEqual(["begin", "select", "rollback"]);
  });
});
