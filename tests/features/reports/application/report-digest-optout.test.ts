import { describe, expect, it, vi } from "vitest";

import {
  getReportDigestSetting,
  setReportDigestSetting,
  type DigestOptOutDeps,
} from "@/features/reports/application/report-digest-optout";

// Roles and answers of the personal switch; the database (policies of the table) has its own
// integration test (`report-digest-access.test.ts`).
const actor = { id: "11111111-1111-4111-8111-111111111111", role: "user" as const };
const organizationId = "22222222-2222-4222-8222-222222222222";

function setup(
  options: {
    member?: boolean;
    enabled?: boolean;
    limit?: { allowed: false; retryAfterSeconds: number };
  } = {},
) {
  const reserve = vi.fn(async () => options.limit ?? { allowed: true as const });
  const repository = {
    isMember: vi.fn(async () => options.member ?? true),
    isEnabled: vi.fn(async () => options.enabled ?? true),
    setEnabled: vi.fn(async () => undefined),
  };
  const deps: DigestOptOutDeps = {
    limiter: { reserve },
    withUserContext: (_who, work) => work({} as never),
    repository,
  };

  return { deps, repository, reserve };
}

describe("getReportDigestSetting", () => {
  it("answers unauthenticated for a guest, before anything is read", async () => {
    const { deps, repository } = setup();

    expect(await getReportDigestSetting(null, organizationId, deps)).toEqual({
      status: "unauthenticated",
    });
    expect(repository.isMember).not.toHaveBeenCalled();
  });

  it("reports the state of a member (on by default)", async () => {
    expect(await getReportDigestSetting(actor, organizationId, setup().deps)).toEqual({
      status: "ok",
      enabled: true,
    });
    expect(
      await getReportDigestSetting(actor, organizationId, setup({ enabled: false }).deps),
    ).toEqual({ status: "ok", enabled: false });
  });

  it("answers not_found for a foreign organization and for a malformed id", async () => {
    const { deps, repository } = setup({ member: false });

    expect(await getReportDigestSetting(actor, organizationId, deps)).toEqual({
      status: "not_found",
    });
    expect(repository.isEnabled).not.toHaveBeenCalled();
    expect(await getReportDigestSetting(actor, "nie-uuid", setup().deps)).toEqual({
      status: "not_found",
    });
  });
});

describe("setReportDigestSetting", () => {
  it("answers unauthenticated for a guest and counts nothing", async () => {
    const { deps, reserve } = setup();

    expect(await setReportDigestSetting(null, organizationId, false, deps)).toEqual({
      status: "unauthenticated",
    });
    expect(reserve).not.toHaveBeenCalled();
  });

  it.each([true, false])("saves %s for a member", async (enabled) => {
    const { deps, repository, reserve } = setup();

    expect(await setReportDigestSetting(actor, organizationId, enabled, deps)).toEqual({
      status: "ok",
      enabled,
    });
    expect(reserve).toHaveBeenCalledOnce();
    expect(repository.setEnabled).toHaveBeenCalledWith({}, organizationId, enabled);
  });

  it("does not write for somebody who is not a member", async () => {
    const { deps, repository } = setup({ member: false });

    expect(await setReportDigestSetting(actor, organizationId, false, deps)).toEqual({
      status: "not_found",
    });
    expect(repository.setEnabled).not.toHaveBeenCalled();
  });

  it("does not write for a malformed organization id", async () => {
    const { deps, repository } = setup();

    expect(await setReportDigestSetting(actor, "x", false, deps)).toEqual({ status: "not_found" });
    expect(repository.setEnabled).not.toHaveBeenCalled();
  });

  it("refuses over the write limit, before reading anything", async () => {
    const { deps, repository } = setup({ limit: { allowed: false, retryAfterSeconds: 30 } });

    expect(await setReportDigestSetting(actor, organizationId, false, deps)).toEqual({
      status: "rate_limited",
      retryAfterSeconds: 30,
    });
    expect(repository.isMember).not.toHaveBeenCalled();
  });
});
