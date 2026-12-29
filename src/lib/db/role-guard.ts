// Raised when a runtime connection (krajozbior_app or krajozbior_auth) reaches a role
// that could skip row policies (issues #42, #44), e.g. an old local `.env`
// with the administrator. The message names the reason only, never the
// connection string or the role's password.
export class UnsafeDatabaseRoleError extends Error {
  constructor() {
    super(
      "Database role must not be privileged, own objects, belong to roles or switch roles, and must be the role the caller expects (the connection reaches another role name)",
    );
    this.name = "UnsafeDatabaseRoleError";
  }
}

// The only roles a runtime connection may be. The rename script replaces the
// project slug in these literals like in every other identifier.
export type RuntimeDatabaseRole = "krajozbior_app" | "krajozbior_auth";

export type RoleFlags = {
  name: string;
  switched: boolean;
  privileged: boolean;
  owner: boolean;
  member: boolean;
};

// session_user differs after SET ROLE from a privileged login; an owner can
// turn FORCE ROW LEVEL SECURITY off; a member can SET ROLE to what it belongs
// to (NOINHERIT does not prevent that).
export const unsafeRoleQuery = `select r.rolname::text as name,
       session_user <> current_user as switched,
       r.rolsuper or r.rolbypassrls as privileged,
       exists (select from pg_class c where c.relowner = r.oid)
         or exists (select from pg_namespace n where n.nspowner = r.oid) as owner,
       exists (select from pg_auth_members m where m.member = r.oid) as member
  from pg_roles r
 where r.rolname = current_user`;

// The connection must also be the role the caller expects (krajozbior_app or
// krajozbior_auth): a URL that reaches another unprivileged role, such as the
// operator's, would run with that role's policies.
// Fails closed: a missing row, another role name or any flag that is not exactly false refuses.
export async function assertSafeDatabaseRole(
  queryOne: (sql: string) => Promise<Partial<RoleFlags> | undefined>,
  expectedRole: RuntimeDatabaseRole,
): Promise<void> {
  const flags = await queryOne(unsafeRoleQuery);
  const safe =
    flags !== undefined &&
    flags.name === expectedRole &&
    flags.switched === false &&
    flags.privileged === false &&
    flags.owner === false &&
    flags.member === false;

  if (!safe) {
    throw new UnsafeDatabaseRoleError();
  }
}
