import { describe, expect, it, vi } from "vitest";

import {
  describeDigestFailure,
  executeReportDigest,
  runReportDigest,
  type DigestClaimResult,
  type ReportDigestDeps,
  type ReportDigestRepository,
} from "@/features/reports/application/report-digest";
import { MemoryEmailSender } from "@/lib/email/memory-email-sender";
import type { EmailSender } from "@/lib/email/email-sender";

// The whole run with fakes: the database decides the day and what is new (integration test
// `report-digest-access.test.ts`); here: one message per address, no list of recipients, the
// end counts, the logs and a failure that cannot leak an address.
const claim = {
  digestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  organizationId: "22222222-2222-4222-8222-222222222222",
  organizationName: "Gmina Testowa",
  newCount: 2,
  openCount: 5,
};

function setup(
  options: {
    claims?: DigestClaimResult["claims"];
    skipped?: number;
    maxOrgRecipients?: number;
    recipients?: string[];
    emailSender?: EmailSender;
    dailyMax?: number;
  } = {},
) {
  const sender = new MemoryEmailSender();
  const logs: [string, unknown][] = [];
  const repository = {
    claim: vi.fn(async () => ({
      claims: options.claims ?? [claim],
      skipped: options.skipped ?? 0,
      maxOrgRecipients: options.maxOrgRecipients ?? 0,
    })),
    recipientIds: vi.fn(async () => ["u1", "u2", "u3"]),
    finish: vi.fn(async () => true),
  } satisfies ReportDigestRepository;
  const addresses = {
    addressesOf: vi.fn(async () => options.recipients ?? ["a@example.com", "b@example.com"]),
  };
  const deps: ReportDigestDeps = {
    repository,
    addresses,
    emailSender: options.emailSender ?? sender,
    siteUrl: "https://krajozbior.example",
    dailyMax: options.dailyMax ?? 40,
    log: (event, fields) => logs.push([event, fields]),
  };

  return { deps, repository, addresses, sender, logs };
}

describe("runReportDigest", () => {
  it("sends one message per address, never to several recipients at once", async () => {
    const { deps, sender, repository } = setup({
      recipients: ["a@example.com", "b@example.com", "A@example.com "],
    });

    const summary = await runReportDigest(deps);
    const sent = sender.all();

    expect(sent.map((message) => message.to)).toEqual([
      "a@example.com",
      "b@example.com",
      "A@example.com",
    ]);
    for (const message of sent) {
      expect(message.tag).toBe("report_digest");
      expect(message.to).not.toMatch(/[,;\s]/);
    }
    expect(sent[0]?.subject).toBe("2 nowe zgłoszenia od odkrywców: Gmina Testowa");
    expect(repository.finish).toHaveBeenCalledWith(claim.digestId, {
      recipients: 3,
      delivered: 3,
      failed: 0,
    });
    expect(summary).toEqual({ organizations: 1, messages: 3, failed: 0, skipped: 0 });
  });

  it("sends nothing when no organization was taken (nothing new, before 7:00, second run)", async () => {
    const { deps, sender, repository, addresses } = setup({ claims: [] });

    expect(await runReportDigest(deps)).toEqual({
      organizations: 0,
      messages: 0,
      failed: 0,
      skipped: 0,
    });
    expect(sender.all()).toEqual([]);
    expect(addresses.addressesOf).not.toHaveBeenCalled();
    expect(repository.finish).not.toHaveBeenCalled();
  });

  it("ends the digest with zero delivered when everybody failed, without a second try", async () => {
    const failing: EmailSender = {
      send: vi.fn(async () => ({ ok: false as const, retryable: true, reason: "network" })),
    };
    const { deps, repository } = setup({ emailSender: failing });

    const summary = await runReportDigest(deps);

    expect(failing.send).toHaveBeenCalledTimes(2);
    expect(repository.finish).toHaveBeenCalledWith(claim.digestId, {
      recipients: 2,
      delivered: 0,
      failed: 2,
    });
    expect(summary.failed).toBe(2);
  });

  it("keeps sending to the others after a failure of one address", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, retryable: false, reason: "invalid_recipient" })
      .mockResolvedValueOnce({ ok: true });
    const { deps, repository } = setup({ emailSender: { send } });

    await runReportDigest(deps);

    expect(send).toHaveBeenCalledTimes(2);
    expect(repository.finish).toHaveBeenCalledWith(claim.digestId, {
      recipients: 2,
      delivered: 1,
      failed: 1,
    });
  });

  it("counts a sender that throws as a failure, not as a crash", async () => {
    const send = vi.fn(async () => {
      throw new Error("provider said: a@example.com is bad");
    });
    const { deps, repository, logs } = setup({ emailSender: { send } });

    await runReportDigest(deps);

    expect(repository.finish).toHaveBeenCalledWith(claim.digestId, {
      recipients: 2,
      delivered: 0,
      failed: 2,
    });
    expect(JSON.stringify(logs)).not.toContain("a@example.com");
  });

  it("logs the cap and a warning for an organization that never fits", async () => {
    const { deps, logs } = setup({ claims: [], skipped: 2, maxOrgRecipients: 50, dailyMax: 40 });

    await runReportDigest(deps);

    expect(logs).toContainEqual([
      "report_digest.cap_reached",
      { skipped: 2, max_org_recipients: 50 },
    ]);
    expect(logs).toContainEqual(["report_digest.org_exceeds_cap", { max_org_recipients: 50 }]);
    expect(logs.at(-1)).toEqual([
      "report_digest.done",
      { organizations: 0, messages: 0, failed: 0, skipped: 2, skipped_cap: 2 },
    ]);
  });

  it("does not warn about an organization that only waits for tomorrow", async () => {
    const { deps, logs } = setup({ claims: [], skipped: 1, maxOrgRecipients: 10, dailyMax: 40 });

    await runReportDigest(deps);

    expect(logs.map(([event]) => event)).toEqual([
      "report_digest.cap_reached",
      "report_digest.done",
    ]);
  });

  it("logs only counts at the end: no address, no name of the organization", async () => {
    const { deps, logs } = setup();

    await runReportDigest(deps);

    const text = JSON.stringify(logs);

    expect(text).not.toContain("@");
    expect(text).not.toContain("Gmina Testowa");
  });
});

describe("executeReportDigest", () => {
  it("is off without the switch: one line, no connection", async () => {
    const create = vi.fn();
    const lines: string[] = [];

    const code = await executeReportDigest({ enabled: false, create, write: (l) => lines.push(l) });

    expect(code).toBe(0);
    expect(create).not.toHaveBeenCalled();
    expect(lines).toEqual([JSON.stringify({ event: "report_digest.disabled" })]);
  });

  it("runs, writes the summary and closes the connection", async () => {
    const { deps } = setup();
    const close = vi.fn(async () => undefined);
    const lines: string[] = [];

    const code = await executeReportDigest({
      enabled: true,
      create: async () => ({ ...deps, close }),
      write: (l) => lines.push(l),
    });

    expect(code).toBe(0);
    expect(close).toHaveBeenCalledOnce();
    expect(lines.at(-1)).toContain("report_digest.done");
  });

  it("prints no address and no parameter when the database fails with them in the message", async () => {
    const { deps } = setup();
    const failure = Object.assign(
      new Error('duplicate key value violates "(a@example.com, secret-param)"'),
      { code: "23505", detail: "Key (email)=(a@example.com) exists" },
    );
    const close = vi.fn(async () => undefined);
    const lines: string[] = [];
    const stderr = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const code = await executeReportDigest({
      enabled: true,
      create: async () => ({
        ...deps,
        repository: { ...deps.repository, claim: async () => Promise.reject(failure) },
        close,
      }),
      write: (l) => lines.push(l),
    });

    expect(code).toBe(1);
    expect(lines).toEqual([JSON.stringify({ event: "report_digest.db_error", code: "23505" })]);
    expect(stderr).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    stderr.mockRestore();
  });

  it("prints no address when the sender throws an error with the address", async () => {
    const send = vi.fn(async () => {
      throw new Error("cannot reach a@example.com");
    });
    const { deps } = setup({ emailSender: { send } });
    const lines: string[] = [];

    const code = await executeReportDigest({
      enabled: true,
      create: async () => ({ ...deps, close: async () => undefined }),
      write: (l) => lines.push(l),
    });

    // A failed sender does not fail the task: the digest ends with zero delivered.
    expect(code).toBe(0);
    expect(lines.join("\n")).not.toContain("a@example.com");
  });

  it("prints a failure of the creation (no connection) as an event only, and closes nothing", async () => {
    const lines: string[] = [];
    const code = await executeReportDigest({
      enabled: true,
      create: async () => {
        throw new Error("password authentication failed for postgres://u:secret@db/x");
      },
      write: (l) => lines.push(l),
    });

    expect(code).toBe(1);
    expect(lines).toEqual([JSON.stringify({ event: "report_digest.error" })]);
  });

  it("does not hide the failure when closing the connection fails too", async () => {
    const { deps } = setup();
    const lines: string[] = [];

    const code = await executeReportDigest({
      enabled: true,
      create: async () => ({
        ...deps,
        repository: { ...deps.repository, claim: async () => Promise.reject(new Error("x")) },
        close: async () => Promise.reject(new Error("close")),
      }),
      write: (l) => lines.push(l),
    });

    expect(code).toBe(1);
    expect(lines).toEqual([JSON.stringify({ event: "report_digest.error" })]);
  });
});

describe("describeDigestFailure", () => {
  it("names the wrong settings, never their values", () => {
    const error = Object.assign(new Error("Invalid server configuration: BREVO_API_KEY"), {
      name: "ServerConfigError",
      invalidNames: ["BREVO_API_KEY", 5, "EMAIL_FROM"],
    });

    expect(describeDigestFailure(error)).toEqual({
      event: "report_digest.config_error",
      names: "BREVO_API_KEY,EMAIL_FROM",
    });
  });

  it("knows an unsafe database role", () => {
    expect(
      describeDigestFailure(Object.assign(new Error("x"), { name: "UnsafeDatabaseRoleError" })),
    ).toEqual({
      event: "report_digest.unsafe_role",
    });
  });

  it("gives only the SQLSTATE of a database error", () => {
    expect(describeDigestFailure({ code: "42501", message: "a@example.com" })).toEqual({
      event: "report_digest.db_error",
      code: "42501",
    });
  });

  it("does not take a code that is not a SQLSTATE, and survives a missing error", () => {
    expect(describeDigestFailure({ code: "ECONNREFUSED" })).toEqual({
      event: "report_digest.error",
    });
    expect(describeDigestFailure(undefined)).toEqual({ event: "report_digest.error" });
  });
});
