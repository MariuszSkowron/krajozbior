import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((target: string) => {
    throw new Error(`REDIRECT:${target}`);
  }),
  revalidatePath: vi.fn(),
  getRequestActor: vi.fn(),
  setReportDigestSetting: vi.fn(),
  shellTermsAccepted: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/app/request-actor", () => ({
  getRequestActor: mocks.getRequestActor,
  loginHref: (path: string) => `/login?next=${path}`,
}));
vi.mock("@/app/shell/terms-state", () => ({ shellTermsAccepted: mocks.shellTermsAccepted }));
vi.mock("@/features/reports/application/report-digest-optout", () => ({
  setReportDigestSetting: mocks.setReportDigestSetting,
}));
vi.mock("@/features/reports/infrastructure/postgres-digest-optout-repository", () => ({
  getDigestOptOutDeps: () => ({}),
}));
vi.mock("@/lib/log-failure", () => ({ logFailure: vi.fn() }));

import { setDigestSetting } from "@/app/curator/reports/actions";

const ORGANIZATION = "0b9a7a52-5f0e-4f7e-9d3a-1c2b3d4e5f60";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
}

async function redirectedTo(data: FormData): Promise<string | null> {
  try {
    await setDigestSetting(data);
  } catch (error) {
    const message = (error as Error).message;

    if (message.startsWith("REDIRECT:")) {
      return message.slice("REDIRECT:".length);
    }

    throw error;
  }

  return null;
}

describe("setDigestSetting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRequestActor.mockResolvedValue({ id: "actor" });
    mocks.shellTermsAccepted.mockResolvedValue(true);
  });

  it("saves nothing and goes to the home page when the terms are not accepted", async () => {
    mocks.shellTermsAccepted.mockResolvedValue(false);

    const target = await redirectedTo(
      form({ organizationId: ORGANIZATION, enabled: "false", state: "open" }),
    );

    expect(target).toBe("/");
    expect(mocks.setReportDigestSetting).not.toHaveBeenCalled();
  });

  it("returns to an address with the failure notice when saving fails", async () => {
    mocks.setReportDigestSetting.mockResolvedValue({ status: "error" });

    const target = await redirectedTo(
      form({ organizationId: ORGANIZATION, enabled: "false", state: "open" }),
    );

    expect(target).toContain("digest=error");
  });

  it("clears the failure notice from the address after a successful retry", async () => {
    mocks.setReportDigestSetting.mockResolvedValue({ status: "ok" });

    const target = await redirectedTo(
      form({ organizationId: ORGANIZATION, enabled: "false", state: "open" }),
    );

    expect(target).not.toBeNull();
    expect(target).not.toContain("digest=error");
    expect(target).toContain(`organization=${ORGANIZATION}`);
    expect(target).toContain("state=open");
    // The focus lands on the state text, so the new state is read out.
    expect(target).toMatch(/#digest-state$/);
  });

  it("drops an unknown queue state instead of passing it on", async () => {
    mocks.setReportDigestSetting.mockResolvedValue({ status: "ok" });

    const target = await redirectedTo(
      form({ organizationId: ORGANIZATION, enabled: "true", state: "<x>" }),
    );

    expect(target).not.toBeNull();
    expect(target).toContain(`organization=${ORGANIZATION}`);
    expect(target).not.toContain("state=");
  });
});
