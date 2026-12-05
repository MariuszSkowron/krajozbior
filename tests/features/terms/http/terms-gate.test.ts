import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TermsDeps } from "@/features/terms/application/terms-types";

const provider = vi.hoisted(() => ({ getActor: vi.fn() }));

vi.mock("@/features/identity/infrastructure", () => ({
  getIdentityProvider: () => provider,
}));

const { requireAcceptedTerms, withAcceptedTerms } =
  await import("@/features/terms/http/terms-gate");

const actor = { id: "11111111-1111-4111-8111-111111111111", role: "user" } as const;

function depsWith(hasAccepted: () => Promise<boolean>): TermsDeps {
  return {
    withUserContext: async (_actor: unknown, work: (tx: never) => Promise<unknown>) =>
      work({} as never),
    repository: { hasAccepted, hasAnyAcceptance: async () => false, accept: async () => undefined },
  } as unknown as TermsDeps;
}

const request = () => new Request("http://localhost/api/anything", { method: "POST" });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  provider.getActor.mockReset().mockResolvedValue(actor);
});

describe("the terms gate", () => {
  it("lets a guest through, so the route answers 401 itself", async () => {
    provider.getActor.mockResolvedValue(null);

    expect(
      await requireAcceptedTerms(
        request(),
        depsWith(async () => false),
      ),
    ).toBeNull();
  });

  it("lets an account that accepted the current terms through", async () => {
    expect(
      await requireAcceptedTerms(
        request(),
        depsWith(async () => true),
      ),
    ).toBeNull();
  });

  it("refuses an account that did not accept with 403 terms_required and skips the write", async () => {
    const run = vi.fn(async () => new Response(null, { status: 204 }));
    const response = await withAcceptedTerms(
      request(),
      run,
      depsWith(async () => false),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "terms_required" });
    expect(run).not.toHaveBeenCalled();
  });

  it("closes the gate with 503 when the acceptance lookup fails, without leaking the error", async () => {
    const run = vi.fn(async () => new Response(null, { status: 204 }));
    const failing = depsWith(async () => {
      throw new Error("connection to db-host-secret:5432 refused");
    });
    const response = await withAcceptedTerms(request(), run, failing);
    const text = await response.text();

    expect(response.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ error: "unavailable" });
    expect(text).not.toContain("db-host-secret");
    expect(run).not.toHaveBeenCalled();
  });

  it("closes the gate with 503 when the session lookup fails", async () => {
    provider.getActor.mockRejectedValue(new Error("boom"));

    const response = await requireAcceptedTerms(
      request(),
      depsWith(async () => true),
    );

    expect(response?.status).toBe(503);
  });
});
