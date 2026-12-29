import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  memberships: vi.fn(),
}));

vi.mock("@/app/shell/shell-role", () => ({ shellRole: mocks.role }));
vi.mock("@/app/request-organizations", () => ({ getMyOrganizations: mocks.memberships }));
vi.mock("@/app/request-actor", () => ({ logReadFailure: vi.fn() }));

const { shellAccount } = await import("@/app/shell/shell-account");

const org = (status: "approved" | "pending" | "suspended") => ({
  id: "o1",
  name: "Gmina",
  slug: "gmina",
  kind: "municipality",
  status,
});

beforeEach(() => {
  mocks.role.mockReset().mockResolvedValue("user");
  mocks.memberships.mockReset().mockResolvedValue([]);
});

// `staff` decides the wording of "Nie akceptuję — wyloguj": it must match what the database does
// (auth_account_is_abandoned): only a plain account without any membership is deleted.
describe("shellAccount staff", () => {
  it("is false for a plain account with no membership", async () => {
    expect((await shellAccount()).staff).toBe(false);
  });

  it.each(["approved", "pending", "suspended"] as const)(
    "is true for an account with a %s organization membership",
    async (status) => {
      mocks.memberships.mockResolvedValue([org(status)]);

      const account = await shellAccount();

      expect(account.staff).toBe(true);
      expect(account.curatorOrganizations).toEqual(status === "approved" ? ["Gmina"] : []);
    },
  );

  it("is true for an administrator", async () => {
    mocks.role.mockResolvedValue("admin");

    expect((await shellAccount()).staff).toBe(true);
  });

  it("is true when the read of the memberships fails", async () => {
    mocks.memberships.mockRejectedValue(new Error("db down"));

    expect(await shellAccount()).toMatchObject({ staff: true, curatorOrganizations: [] });
  });

  it("is false for a guest", async () => {
    mocks.role.mockResolvedValue(null);

    expect(await shellAccount()).toEqual({ role: null, curatorOrganizations: [], staff: false });
  });
});
