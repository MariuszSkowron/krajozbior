import { Migration } from "@mikro-orm/migrations";

// E1-S10, phase S10-1 step 3: reading the history of a place (DT-S10-6, DT-S10-9
// pt 5).
//
// `krajozbior_app` has no privilege on `place_changes`; it reads only through
// `app_place_history(place_id, before_id, limit)`, a security definer function
// (owner krajozbior_owner) with EXECUTE for `krajozbior_app` alone:
// - a place the reader has no permission for (guest, explorer, curator of
//   another organization, a member of a suspended organization) and a place that
//   does not exist give the same error `not_found` (P0002), so the function does
//   not reveal that the place exists;
// - the page has at most 100 entries (default 50, D-25), newest first, the cursor
//   `before_id` works only inside the one place;
// - entries older than the retention period are not returned, even before the
//   daily cleanup removes them (N-2);
// - the author comes back as a label, never as an account id or an e-mail
//   (Q1): "Anna K.", "Członek zespołu" (no name), "Usunięte konto" (account
//   deleted) or "System" (no actor); the name is read from the profile at the
//   time of reading, whatever the visibility of the profile (the history is seen
//   only by the team of the place);
// - the reference of a source is returned only for `import` and `restore`; the
//   reference of a report needs the queue of reports (E5), which does not exist
//   yet.
//
// The function runs as the owner, and the owner is bound by row security
// (FORCE), so three narrow SELECT policies let it see exactly what it needs and
// only for a reader with the permission on the organization:
// - `place_changes_function_select` on `place_changes`;
// - `places_history_function_select` on `places` (also an unpublished place; the
//   application sees it through `places_select` anyway, so nothing leaks);
// - `profiles_history_function_select` on `profiles`: the profile of an author of
//   an entry of an organization the reader has permission on. SELECT policies of
//   the owner on `profiles` add up (E9-7), so every function of the owner that
//   reads `profiles` must filter explicitly.
// No policy refers back to `profiles` or `places`, so the chain has no recursion.

export class Migration20261123110000_place_history_read extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create policy place_changes_function_select on place_changes
        for select to krajozbior_owner
        using (public.app_org_permission(organization_id) is not null);
    `);
    this.addSql(`
      create policy places_history_function_select on places
        for select to krajozbior_owner
        using (public.app_org_permission(organization_id) is not null);
    `);
    this.addSql(`
      create policy profiles_history_function_select on profiles
        for select to krajozbior_owner
        using (
          exists (
            select from public.place_changes c
             where c.author_user_id = profiles.user_id
               and public.app_org_permission(c.organization_id) is not null
          )
        );
    `);

    this.addSql(`
      create function app_place_history(p_place_id uuid, p_before_id bigint, p_limit integer)
      returns table (
        entry_id bigint,
        entry_changed_at timestamptz,
        entry_kind text,
        entry_source text,
        entry_source_ref text,
        entry_author_label text,
        entry_changes jsonb
      )
      language plpgsql stable security definer
      set search_path = ''
      as $$
      declare
        v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
      begin
        if p_place_id is null or not exists (
          select from public.places p
           where p.id = p_place_id
             and public.app_org_permission(p.organization_id) is not null
        ) then
          raise exception 'not_found' using errcode = 'P0002';
        end if;

        return query
          select c.id,
                 c.changed_at,
                 c.kind,
                 c.source,
                 case when c.source in ('import', 'restore') then c.source_ref end,
                 case
                   when c.author_kind = 'system' then 'System'
                   when c.author_user_id is null then 'Usunięte konto'
                   when pr.first_name is null then 'Członek zespołu'
                   when pr.family_initial is null then pr.first_name
                   else pr.first_name || ' ' || pr.family_initial || '.'
                 end,
                 c.changes
            from public.place_changes c
            left join public.profiles pr on pr.user_id = c.author_user_id
           where c.place_id = p_place_id
             and (p_before_id is null or c.id < p_before_id)
             and c.changed_at >= public.place_changes_retention_cutoff()
           order by c.id desc
           limit v_limit;
      end
      $$;
    `);
    this.addSql(`revoke all on function app_place_history(uuid, bigint, integer) from public;`);
    this.addSql(
      `grant execute on function app_place_history(uuid, bigint, integer) to krajozbior_app;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop function app_place_history(uuid, bigint, integer);`);
    this.addSql(`drop policy profiles_history_function_select on profiles;`);
    this.addSql(`drop policy places_history_function_select on places;`);
    this.addSql(`drop policy place_changes_function_select on place_changes;`);
  }
}
