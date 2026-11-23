import { Migration } from "@mikro-orm/migrations";

// E1-S10, phase S10-1 step 5: the cleanup of old history entries (Q5, DT-S10-9 pt 6).
//
// `app_job_place_history_purge(limit)` removes whole entries (also those of kind
// 'delete') older than the retention period, at most `limit` of the oldest ones
// per run (default 1000, at most 10000), and returns how many it removed. It is
// meant for the daily job of the application; it runs as the owner and
// - refuses (42501, "forbidden") inside the context of a signed-in person, so a
//   request of a user cannot start it;
// - can remove only what is past the period: the policy `place_changes_purge_delete`
//   and the append-only trigger both allow only those rows, so a call at a wrong
//   moment (from the application, twice) removes nothing else;
// - has EXECUTE for `krajozbior_app` only (`krajozbior_auth` and `krajozbior_ops`
//   have none).
// The owner needs one more SELECT policy for the `where` of the delete:
// `place_changes_purge_select`, the same condition as the delete policy.

export class Migration20261123120000_place_history_purge extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create policy place_changes_purge_select on place_changes
        for select to krajozbior_owner
        using (changed_at < public.place_changes_retention_cutoff());
    `);
    this.addSql(`
      create function app_job_place_history_purge(p_limit integer default 1000) returns integer
      language plpgsql security definer
      set search_path = ''
      as $$
      declare
        v_removed integer;
      begin
        if public.app_current_user_id() is not null then
          raise exception 'forbidden' using errcode = '42501';
        end if;

        delete from public.place_changes
         where id in (
           select c.id
             from public.place_changes c
            where c.changed_at < public.place_changes_retention_cutoff()
            order by c.changed_at, c.id
            limit least(greatest(coalesce(p_limit, 1000), 1), 10000)
         );
        get diagnostics v_removed = row_count;

        return v_removed;
      end
      $$;
    `);
    this.addSql(`revoke all on function app_job_place_history_purge(integer) from public;`);
    this.addSql(
      `grant execute on function app_job_place_history_purge(integer) to krajozbior_app;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop function app_job_place_history_purge(integer);`);
    this.addSql(`drop policy place_changes_purge_select on place_changes;`);
  }
}
