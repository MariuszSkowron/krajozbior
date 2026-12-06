import { describe, expect, it } from "vitest";

import {
  assertSafeDatabaseRole,
  unsafeRoleQuery,
  UnsafeDatabaseRoleError,
} from "@/lib/db/role-guard";

const flags = { switched: false, privileged: false, owner: false, member: false };
const safe = { name: "krajozbior_app", ...flags };

describe("assertSafeDatabaseRole", () => {
  it("accepts the expected role with every flag false and asks the catalog about the current role", async () => {
    const queries: string[] = [];

    await assertSafeDatabaseRole(async (sql) => {
      queries.push(sql);
      return safe;
    }, "krajozbior_app");

    expect(queries).toEqual([unsafeRoleQuery]);
  });

  it.each(Object.keys(flags))("refuses a role when %s is true", async (flag) => {
    await expect(
      assertSafeDatabaseRole(async () => ({ ...safe, [flag]: true }), "krajozbior_app"),
    ).rejects.toThrow(UnsafeDatabaseRoleError);
  });

  it("refuses an unprivileged role other than the expected one", async () => {
    await expect(
      assertSafeDatabaseRole(async () => ({ ...safe, name: "krajozbior_ops" }), "krajozbior_app"),
    ).rejects.toThrow(UnsafeDatabaseRoleError);
    await expect(assertSafeDatabaseRole(async () => safe, "krajozbior_auth")).rejects.toThrow(
      UnsafeDatabaseRoleError,
    );
  });

  it("fails closed when the role is missing or a flag is not a boolean", async () => {
    await expect(assertSafeDatabaseRole(async () => undefined, "krajozbior_app")).rejects.toThrow(
      UnsafeDatabaseRoleError,
    );
    await expect(
      assertSafeDatabaseRole(async () => ({ ...safe, member: undefined }), "krajozbior_app"),
    ).rejects.toThrow(UnsafeDatabaseRoleError);
  });

  it("names the reason only", () => {
    expect(new UnsafeDatabaseRoleError().message).toBe(
      "Database role must not be privileged, own objects, belong to roles or switch roles, and must be the role the caller expects (the connection reaches another role name)",
    );
  });
});
