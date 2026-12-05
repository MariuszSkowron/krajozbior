import { Migration } from "@mikro-orm/migrations";

// `ops_set_user_role` ends the account's sessions in the same transaction as
// an actual role change (the same role again leaves them): a session created under one role never carries over to
// another. The rest of the function (security definer, empty search_path, the
// owner, EXECUTE for krajozbior_ops only) stays as in
// Migration20261118120000_operations_audit_ops_role; `create or replace`
// keeps the owner and the grants.
export class Migration20261204120000_ops_set_user_role_ends_sessions extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create or replace function ops_set_user_role(p_user_id uuid, p_role text) returns text
      language plpgsql security definer
      set search_path = ''
      as $$
      declare
        v_previous text;
      begin
        v_previous := (select u.role from auth.users u where u.id = p_user_id for update);
        if v_previous is null then
          raise exception 'account not found' using errcode = 'P0002';
        end if;
        update auth.users set role = p_role, updated_at = now() where id = p_user_id;
        if v_previous is distinct from p_role then
          delete from auth.sessions where user_id = p_user_id;
        end if;
        return v_previous;
      end
      $$;
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`
      create or replace function ops_set_user_role(p_user_id uuid, p_role text) returns text
      language plpgsql security definer
      set search_path = ''
      as $$
      declare
        v_previous text;
      begin
        v_previous := (select u.role from auth.users u where u.id = p_user_id for update);
        if v_previous is null then
          raise exception 'account not found' using errcode = 'P0002';
        end if;
        update auth.users set role = p_role, updated_at = now() where id = p_user_id;
        return v_previous;
      end
      $$;
    `);
  }
}
