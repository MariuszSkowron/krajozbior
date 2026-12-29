import { Migration } from "@mikro-orm/migrations";

// E6-3a (spec E6, D-E6-1, D-E6-2, D-E6-3, D-E6-6, D-E6-7, D-E6-11, D-E6-13; docs/data-isolation.md
// sections 2 and 5): the base of legendary cards. A card is given for a visit on site that falls
// in the window of an announced event, in the same transaction as the visit.
//
// Data class. `legendary_cards` is PRIV: only the owner reads a row, and the only thing the owner
// may change is `opened_at` (from empty to a moment; it never goes back). `krajozbior_app` has no
// `insert` and no `delete`: a card is made only by `grant_event_cards()`, which only
// `record_on_site_visit()` calls. `krajozbior_auth` and `krajozbior_ops` get nothing (the operator
// path of E6-3c is a separate migration). The card keeps a copy of the text of the event, the
// collection and the place (D-E6-3), so it needs none of them to be shown; the keys to them are
// nullable and `on delete set null`, so a card outlives them and never blocks their removal.
//
// The visit function. `record_on_site_visit()` is rewritten from the version of
// `Migration20261129100000_visit_accuracy_by_radius.ts` (not from the album migration): the accuracy
// threshold of D-64 point 8, `greatest(150, visit_radius_m)`, the search path, the validation, the
// visibility filter and the idempotency stay as they are. New: a lock per person and the time of
// the visit read after it with `clock_timestamp()` (D-E6-1), the id of the new visit, the call of
// `grant_event_cards()` in a block that turns an error into `cards_withheld = 'error'` (the visit
// stays), and two more columns of the result (D-E6-2). `down()` returns exactly the D-64 version.
//
// The function runs as `krajozbior_owner` and the new tables are FORCEd, so it gets narrow
// policies `to krajozbior_owner` (D-E6-7). They are permissive and OR-ed with the wider ones of
// earlier migrations (`collections_owner_saves_select`, `organizations_operator_select using
// (true)`), so `grant_event_cards()` states `c.status = 'published'` and `o.status = 'approved'`
// itself and does not rely on row security for them (audit W8).
//
// Frozen copies (an integration test compares them with the domain): the card categories
// (src/features/events/domain/card-category.ts), MAX_CARDS_PER_DAY and MAX_TRAVEL_SPEED_MPS
// (src/features/events/domain/limits.ts).

const SIGNATURE =
  "record_on_site_visit(uuid, double precision, double precision, double precision, uuid)";
const GRANT_SIGNATURE = "grant_event_cards(uuid, uuid, uuid, timestamptz)";

const cardCategories = [
  "culture_night",
  "heritage",
  "national_holiday",
  "nature_sky",
  "trail_community",
  "krajozbior",
]
  .map((value) => `'${value}'`)
  .join(", ");

// "Publicly visible" collection: published, owned by an approved organization.
const publicCollection = (collection: string) => `
  exists (
    select
      from public.collections pc
      join public.organizations po on po.id = pc.organization_id
     where pc.id = ${collection}
       and pc.status = 'published'
       and po.status = 'approved'
  )`;

// The visit function of Migration20261129100000_visit_accuracy_by_radius.ts (D-64), kept as it
// was for `down()`: two columns of the result and the threshold of D-64.
const baseFunctionSql = `
  create or replace function record_on_site_visit(
    p_place_id uuid,
    p_latitude double precision,
    p_longitude double precision,
    p_accuracy_m double precision,
    p_client_visit_id uuid
  ) returns table (result text, distance_m integer)
  language plpgsql volatile security definer
  set search_path = pg_catalog, public, pg_temp
  as $$
  declare
    v_user uuid := public.app_current_user_id();
    v_place record;
    v_found boolean := false;
    v_a double precision;
    v_distance double precision;
    v_inserted integer;
    v_existing record;
  begin
    -- (1) guest; (2) the owner of the row is never a parameter
    if v_user is null then
      raise exception 'authentication required' using errcode = '42501';
    end if;

    -- (3) validation before any read; null and NaN/infinity fail "between"
    if p_place_id is null
       or p_client_visit_id is null
       or p_latitude is null or p_latitude not between -90 and 90
       or p_longitude is null or p_longitude not between -180 and 180
       or p_accuracy_m is null or p_accuracy_m not between 0 and 100000 then
      -- (9) no value in the message
      raise exception 'invalid visit input' using errcode = '22023';
    end if;

    -- (7) the place belongs to a published collection of an approved
    -- organization; membership of a curator is not enough. The explicit
    -- organizations.status filter is needed (M-1): the PR1 policy of the
    -- owner on organizations is using (true).
    for v_place in
      select p.latitude, p.longitude, p.visit_radius_m
        from public.places p
       where p.id = p_place_id
         and exists (
           select
             from public.collection_places cp
             join public.collections c on c.id = cp.collection_id
             join public.organizations o on o.id = c.organization_id
            where cp.place_id = p.id
              and c.status = 'published'
              and o.status = 'approved'
         )
    loop
      v_found := true;
    end loop;

    if not v_found then
      result := 'not_found';
      distance_m := null;
      return next;
      return;
    end if;

    -- haversine on a sphere of the mean Earth radius, no PostGIS
    v_a := power(sin(radians(v_place.latitude - p_latitude) / 2), 2)
         + cos(radians(p_latitude)) * cos(radians(v_place.latitude))
           * power(sin(radians(v_place.longitude - p_longitude) / 2), 2);
    v_distance := 2 * 6371008.8 * asin(least(1, sqrt(v_a)));
    -- rounded up, so a distance just past the radius never looks inside it
    distance_m := ceil(v_distance)::integer;

    -- accuracy threshold: at most the larger of 150 m and the radius of the place (D-64)
    if p_accuracy_m > greatest(150, v_place.visit_radius_m) then
      result := 'inaccurate';
      distance_m := null;
      return next;
      return;
    end if;

    if v_distance > v_place.visit_radius_m then
      result := 'out_of_range';
      return next;
      return;
    end if;

    -- (6) idempotent: the same (user, client_visit_id) never adds a row
    insert into public.visits (user_id, place_id, kind, client_visit_id)
    values (v_user, p_place_id, 'on_site', p_client_visit_id)
    on conflict (user_id, client_visit_id) do nothing;
    get diagnostics v_inserted = row_count;

    if v_inserted = 0 then
      for v_existing in
        select v.place_id, v.kind
          from public.visits v
         where v.user_id = v_user
           and v.client_visit_id = p_client_visit_id
      loop
        if v_existing.place_id <> p_place_id or v_existing.kind <> 'on_site' then
          raise exception 'client_visit_id already used' using errcode = '22023';
        end if;
      end loop;
    end if;

    result := 'recorded';
    return next;
  end
  $$;
`;

// The new visit function: the base above plus the lock, the clock, the id of the visit and the
// cards (D-E6-1, D-E6-2, D-E6-7).
const cardsFunctionSql = `
  create function record_on_site_visit(
    p_place_id uuid,
    p_latitude double precision,
    p_longitude double precision,
    p_accuracy_m double precision,
    p_client_visit_id uuid
  ) returns table (result text, distance_m integer, cards jsonb, cards_withheld text)
  language plpgsql volatile security definer
  set search_path = pg_catalog, public, pg_temp
  as $$
  declare
    v_user uuid := public.app_current_user_id();
    v_place record;
    v_found boolean := false;
    v_a double precision;
    v_distance double precision;
    v_inserted integer;
    v_existing record;
    v_now timestamptz;
    v_visit_id uuid;
    v_grant record;
  begin
    -- (1) guest; (2) the owner of the row is never a parameter
    if v_user is null then
      raise exception 'authentication required' using errcode = '42501';
    end if;

    -- (3) validation before any read; null and NaN/infinity fail "between"
    if p_place_id is null
       or p_client_visit_id is null
       or p_latitude is null or p_latitude not between -90 and 90
       or p_longitude is null or p_longitude not between -180 and 180
       or p_accuracy_m is null or p_accuracy_m not between 0 and 100000 then
      -- (9) no value in the message
      raise exception 'invalid visit input' using errcode = '22023';
    end if;

    -- (7) the place belongs to a published collection of an approved
    -- organization; membership of a curator is not enough. The explicit
    -- organizations.status filter is needed (M-1): the PR1 policy of the
    -- owner on organizations is using (true).
    for v_place in
      select p.latitude, p.longitude, p.visit_radius_m
        from public.places p
       where p.id = p_place_id
         and exists (
           select
             from public.collection_places cp
             join public.collections c on c.id = cp.collection_id
             join public.organizations o on o.id = c.organization_id
            where cp.place_id = p.id
              and c.status = 'published'
              and o.status = 'approved'
         )
    loop
      v_found := true;
    end loop;

    if not v_found then
      result := 'not_found';
      distance_m := null;
      return next;
      return;
    end if;

    -- haversine on a sphere of the mean Earth radius, no PostGIS
    v_a := power(sin(radians(v_place.latitude - p_latitude) / 2), 2)
         + cos(radians(p_latitude)) * cos(radians(v_place.latitude))
           * power(sin(radians(v_place.longitude - p_longitude) / 2), 2);
    v_distance := 2 * 6371008.8 * asin(least(1, sqrt(v_a)));
    -- rounded up, so a distance just past the radius never looks inside it
    distance_m := ceil(v_distance)::integer;

    -- accuracy threshold: at most the larger of 150 m and the radius of the place (D-64)
    if p_accuracy_m > greatest(150, v_place.visit_radius_m) then
      result := 'inaccurate';
      distance_m := null;
      return next;
      return;
    end if;

    if v_distance > v_place.visit_radius_m then
      result := 'out_of_range';
      return next;
      return;
    end if;

    -- (0) one lock per person, then the clock (D-E6-1): the visits and the cards of one person
    -- are ordered, so the checks of grant_event_cards() see the result of the earlier requests.
    -- now() is the start of the transaction and could precede a wait for the lock.
    perform pg_advisory_xact_lock(hashtextextended('visits:' || v_user::text, 0));
    v_now := clock_timestamp();

    -- (6) idempotent: the same (user, client_visit_id) never adds a row
    insert into public.visits (user_id, place_id, kind, client_visit_id, visited_at)
    values (v_user, p_place_id, 'on_site', p_client_visit_id, v_now)
    on conflict (user_id, client_visit_id) do nothing
    returning id into v_visit_id;
    get diagnostics v_inserted = row_count;

    if v_inserted = 0 then
      for v_existing in
        select v.place_id, v.kind
          from public.visits v
         where v.user_id = v_user
           and v.client_visit_id = p_client_visit_id
      loop
        if v_existing.place_id <> p_place_id or v_existing.kind <> 'on_site' then
          raise exception 'client_visit_id already used' using errcode = '22023';
        end if;
      end loop;
    end if;

    result := 'recorded';
    cards := '{"granted": [], "already_held": []}'::jsonb;
    cards_withheld := null;

    -- A new visit may give cards; a repeated request (v_inserted = 0) never does. An error in the
    -- logic of the cards undoes only this sub-transaction: the visit stays (D-E6-7).
    if v_inserted = 1 then
      begin
        for v_grant in
          select g.o_cards, g.o_withheld
            from public.grant_event_cards(v_user, v_visit_id, p_place_id, v_now) g
        loop
          cards := v_grant.o_cards;
          cards_withheld := v_grant.o_withheld;
        end loop;
      exception when others then
        cards := '{"granted": [], "already_held": []}'::jsonb;
        cards_withheld := 'error';
      end;
    end if;

    return next;
  end
  $$;
`;

// The cards of one visit (D-E6-7). Only record_on_site_visit() calls it (no EXECUTE for any role
// of the application). Returns the lists `granted` and `already_held` and, when a check stopped
// the cards of this visit, the reason; both lists are then empty.
const grantFunctionSql = `
  create function grant_event_cards(
    p_user uuid,
    p_visit_id uuid,
    p_place_id uuid,
    p_now timestamptz
  ) returns table (o_cards jsonb, o_withheld text)
  language plpgsql volatile security definer
  set search_path = pg_catalog, public, pg_temp
  as $$
  declare
    -- Frozen copies of MAX_CARDS_PER_DAY and MAX_TRAVEL_SPEED_MPS (250 km/h) of the domain.
    c_max_cards_per_day constant integer := 10;
    c_max_travel_speed_mps constant double precision := 69.44;
    v_place record;
    v_found boolean := false;
    v_previous record;
    v_row record;
    v_event_ids uuid[];
    v_held_ids uuid[];
    v_new_ids uuid[];
    v_held jsonb;
    v_granted jsonb := '[]'::jsonb;
    v_a double precision;
    v_distance double precision;
    v_remaining double precision;
    v_elapsed double precision;
    v_day_start timestamptz;
    v_today integer;
  begin
    o_cards := '{"granted": [], "already_held": []}'::jsonb;
    o_withheld := null;

    -- A place marked as a place of worship, memory or a military area (D-E6-11) and a place closed
    -- for the time being (D1: the last day of the closure included, "the day in Poland" as in the
    -- readers of the state of a place) do not take part: no card and no reason.
    for v_place in
      select p.name, p.latitude, p.longitude, p.visit_radius_m
        from public.places p
       where p.id = p_place_id
         and p.event_exclusion = 'none'
         and (p.unavailable_until is null
              or p.unavailable_until < public.app_warsaw_date(p_now))
    loop
      v_found := true;
    end loop;

    if not v_found then
      return next;
      return;
    end if;

    -- (1) the events of the moment that cover the place. The state of the collection and of the
    -- organization is stated here (W8), not left to the policies of the owner.
    v_event_ids := coalesce((
      select array_agg(e.id order by e.starts_at, e.id)
        from public.collection_events e
        join public.collections c on c.id = e.collection_id
        join public.organizations o on o.id = c.organization_id
       where e.status = 'announced'
         and e.starts_at <= p_now and p_now < e.ends_at
         and c.status = 'published'
         and o.status = 'approved'
         and exists (
           select
             from public.collection_places cp
            where cp.collection_id = e.collection_id
              and cp.place_id = p_place_id
         )
         and (e.scope = 'all_places'
              or exists (
                select
                  from public.collection_event_places ep
                 where ep.event_id = e.id
                   and ep.place_id = p_place_id
              ))
    ), '{}'::uuid[]);

    -- (2) nothing to give: the result as it was, without cards
    if cardinality(v_event_ids) = 0 then
      return next;
      return;
    end if;

    -- The events whose card the person already holds (D2) and the ones that would give a new card.
    v_held_ids := coalesce((
      select array_agg(lc.event_id)
        from public.legendary_cards lc
       where lc.user_id = p_user
         and lc.event_id = any (v_event_ids)
    ), '{}'::uuid[]);
    v_new_ids := coalesce((
      select array_agg(t.id order by t.n)
        from unnest(v_event_ids) with ordinality as t(id, n)
       where t.id <> all (v_held_ids)
    ), '{}'::uuid[]);
    v_held := coalesce((
      select jsonb_agg(jsonb_build_object('event_name', e.name) order by e.starts_at, e.id)
        from public.collection_events e
       where e.id = any (v_held_ids)
    ), '[]'::jsonb);

    if cardinality(v_new_ids) = 0 then
      o_cards := jsonb_build_object('granted', '[]'::jsonb, 'already_held', v_held);
      return next;
      return;
    end if;

    -- (3b) an impossible travel (D-E6-6): the newest other visit on site of this person at a place
    -- the owner of the tables sees (an inner join with places, so the policy of places applies;
    -- no visible visit means the check passes). The radii of both places are subtracted from the
    -- distance, and there is no division: with 0 seconds any positive distance that is left is
    -- impossible.
    for v_previous in
      select pv.visited_at, pp.latitude, pp.longitude, pp.visit_radius_m
        from public.visits pv
        join public.places pp on pp.id = pv.place_id
       where pv.user_id = p_user
         and pv.kind = 'on_site'
         and pv.id <> p_visit_id
       order by pv.visited_at desc, pv.id
       limit 1
    loop
      v_a := power(sin(radians(v_place.latitude - v_previous.latitude) / 2), 2)
           + cos(radians(v_previous.latitude)) * cos(radians(v_place.latitude))
             * power(sin(radians(v_place.longitude - v_previous.longitude) / 2), 2);
      v_distance := 2 * 6371008.8 * asin(least(1, sqrt(v_a)));
      v_remaining := greatest(0, v_distance - v_previous.visit_radius_m - v_place.visit_radius_m);
      v_elapsed := greatest(0, extract(epoch from (p_now - v_previous.visited_at)));

      if v_remaining > 0 and v_remaining > c_max_travel_speed_mps * v_elapsed then
        o_withheld := 'implausible_travel';
        return next;
        return;
      end if;
    end loop;

    -- (3a) the daily limit, all or nothing (W3): the cards of the Polish day of this visit plus the
    -- new ones of this visit may not exceed the limit; otherwise none of them is given.
    v_day_start := date_trunc('day', p_now at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw';
    v_today := (
      select count(*)
        from public.legendary_cards lc
       where lc.user_id = p_user
         and lc.granted_at >= v_day_start
    );

    if v_today + cardinality(v_new_ids) > c_max_cards_per_day then
      o_withheld := 'daily_limit';
      return next;
      return;
    end if;

    -- (4) a card for every new event, with copies of the text (D-E6-3), the category (D-52) and
    -- the collection (D-E6-13)
    for v_row in
      insert into public.legendary_cards (
        user_id, event_id, place_id, visit_id, collection_id, event_name, collection_title,
        place_name, card_category, event_starts_at, event_ends_at, granted_at
      )
      select p_user, e.id, p_place_id, p_visit_id, c.id, e.name, c.title,
             v_place.name, e.card_category, e.starts_at, e.ends_at, p_now
        from public.collection_events e
        join public.collections c on c.id = e.collection_id
       where e.id = any (v_new_ids)
       order by e.starts_at, e.id
      on conflict do nothing
      returning id, event_name
    loop
      v_granted := v_granted || jsonb_build_object('card_id', v_row.id, 'event_name', v_row.event_name);
    end loop;

    o_cards := jsonb_build_object('granted', v_granted, 'already_held', v_held);
    return next;
    return;
  end
  $$;
`;

export class Migration20261206150000_legendary_cards extends Migration {
  override async up(): Promise<void> {
    // The card of a person for an event. `visit_id` is not unique: one visit in a place that is in
    // two collections with a running event gives two cards. One card per person and event is the
    // unique key below (E6-Q1 A).
    this.addSql(`
      create table legendary_cards (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null references auth.users (id) on delete cascade,
        event_id uuid null references collection_events (id) on delete set null,
        place_id uuid null references places (id) on delete set null,
        visit_id uuid null references visits (id) on delete set null,
        collection_id uuid null references collections (id) on delete set null,
        event_name text not null,
        collection_title text not null,
        place_name text not null,
        card_category text not null check (card_category in (${cardCategories})),
        event_starts_at timestamptz not null,
        event_ends_at timestamptz not null,
        granted_at timestamptz not null,
        opened_at timestamptz null,
        constraint legendary_cards_user_event_unique unique (user_id, event_id),
        constraint legendary_cards_opened_after_granted
          check (opened_at is null or opened_at >= granted_at)
      );
    `);
    // The daily limit counts by (user_id, granted_at); the page of a collection reads by
    // (user_id, collection_id) (D-E6-13). The keys to the event, the place, the visit and the
    // collection are looked up by the foreign keys when one of them is deleted.
    this.addSql(
      `create index legendary_cards_user_granted_idx on legendary_cards (user_id, granted_at);`,
    );
    this.addSql(
      `create index legendary_cards_user_collection_idx on legendary_cards (user_id, collection_id);`,
    );
    this.addSql(`create index legendary_cards_event_id_idx on legendary_cards (event_id);`);
    this.addSql(`create index legendary_cards_place_id_idx on legendary_cards (place_id);`);
    this.addSql(`create index legendary_cards_visit_id_idx on legendary_cards (visit_id);`);
    this.addSql(
      `create index legendary_cards_collection_id_idx on legendary_cards (collection_id);`,
    );

    this.addSql(`alter table legendary_cards enable row level security;`);
    // FORCE: the table owner is bound by the policies too.
    this.addSql(`alter table legendary_cards force row level security;`);
    this.addSql(
      `revoke all on legendary_cards from public, krajozbior_app, krajozbior_auth, krajozbior_ops;`,
    );
    // No insert and no delete for the application: only the function of the visit makes a card.
    this.addSql(`grant select on legendary_cards to krajozbior_app;`);
    this.addSql(`grant update (opened_at) on legendary_cards to krajozbior_app;`);

    this.addSql(`
      create policy legendary_cards_owner_select on legendary_cards for select to krajozbior_app
        using (user_id = (select app_current_user_id()));
    `);
    // The owner may only mark the card as opened: the row stays the person's and `opened_at` is
    // filled, so it cannot be taken back.
    this.addSql(`
      create policy legendary_cards_owner_update on legendary_cards for update to krajozbior_app
        using (user_id = (select app_current_user_id()))
        with check (user_id = (select app_current_user_id()) and opened_at is not null);
    `);

    // Narrow policies for the owner of record_on_site_visit() and grant_event_cards() (D-E6-7).
    this.addSql(`
      create policy legendary_cards_function_select on legendary_cards
        for select to krajozbior_owner
        using (user_id = (select app_current_user_id()));
    `);
    this.addSql(`
      create policy legendary_cards_function_insert on legendary_cards
        for insert to krajozbior_owner
        with check (user_id = (select app_current_user_id()));
    `);
    // The same condition as collections_owner_select (a published collection of an approved
    // organization), so a policy that works for every function of the owner reads nothing more
    // than an announced event of a public collection (audit N2).
    this.addSql(`
      create policy collection_events_function_select on collection_events
        for select to krajozbior_owner
        using (status = 'announced' and ${publicCollection("collection_events.collection_id")});
    `);
    this.addSql(`
      create policy collection_event_places_function_select on collection_event_places
        for select to krajozbior_owner
        using (
          exists (
            select
              from public.collection_events e
             where e.id = collection_event_places.event_id
               and e.status = 'announced'
               and ${publicCollection("e.collection_id")}
          )
        );
    `);

    // The type of the result changes (two more columns), so the function is dropped and made
    // again, with the grants given anew (D-E6-2).
    this.addSql(`drop function ${SIGNATURE};`);
    this.addSql(grantFunctionSql);
    this.addSql(
      `revoke all on function ${GRANT_SIGNATURE} from public, krajozbior_app, krajozbior_auth, krajozbior_ops;`,
    );
    this.addSql(cardsFunctionSql);
    this.addSql(
      `revoke all on function ${SIGNATURE} from public, krajozbior_auth, krajozbior_ops;`,
    );
    this.addSql(`grant execute on function ${SIGNATURE} to krajozbior_app;`);
  }

  override async down(): Promise<void> {
    // The visit function goes back to the version of D-64 (two columns, the threshold
    // greatest(150, radius)), not to the one of the album migration.
    this.addSql(`drop function ${SIGNATURE};`);
    this.addSql(`drop function ${GRANT_SIGNATURE};`);
    this.addSql(baseFunctionSql);
    this.addSql(
      `revoke all on function ${SIGNATURE} from public, krajozbior_auth, krajozbior_ops;`,
    );
    this.addSql(`grant execute on function ${SIGNATURE} to krajozbior_app;`);

    this.addSql(`drop policy collection_event_places_function_select on collection_event_places;`);
    this.addSql(`drop policy collection_events_function_select on collection_events;`);
    // The table goes with its own policies and indexes; no CASCADE.
    this.addSql(`drop table legendary_cards;`);
  }
}
