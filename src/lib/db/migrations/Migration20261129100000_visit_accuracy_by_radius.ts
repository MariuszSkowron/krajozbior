import { Migration } from "@mikro-orm/migrations";

// D-64 point 8: the accuracy threshold of record_on_site_visit() was a fixed 150 m. A place with a
// large radius (up to 2000 m) could not be confirmed on a phone that reports 200 m, although the
// reading is good enough for that radius. The reading now suffices when the accuracy is at most
// the larger of 150 m and the radius of the place.
//
// Only the threshold changes. The signature, SECURITY DEFINER, the search_path, the validation,
// the visibility filter, the idempotency and the grants stay as in the album migration:
// `create or replace` keeps the owner and the existing EXECUTE grant (krajozbior_app only), and
// the revoke is repeated below to make the state explicit. The tables read by the function, their
// RLS and their policies are not touched.

const SIGNATURE =
  "record_on_site_visit(uuid, double precision, double precision, double precision, uuid)";

// `poorAccuracy` is the SQL condition for an accuracy that is too poor.
const functionSql = (poorAccuracy: string, comment: string): string => `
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

    -- ${comment}
    if ${poorAccuracy} then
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

export class Migration20261129100000_visit_accuracy_by_radius extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      functionSql(
        "p_accuracy_m > greatest(150, v_place.visit_radius_m)",
        "accuracy threshold: at most the larger of 150 m and the radius of the place (D-64)",
      ),
    );
    this.addSql(
      `revoke all on function ${SIGNATURE} from public, krajozbior_auth, krajozbior_ops;`,
    );
    this.addSql(`grant execute on function ${SIGNATURE} to krajozbior_app;`);
  }

  override async down(): Promise<void> {
    this.addSql(functionSql("p_accuracy_m > 150", "accuracy threshold: a fixed 150 m (D-14)"));
    this.addSql(
      `revoke all on function ${SIGNATURE} from public, krajozbior_auth, krajozbior_ops;`,
    );
    this.addSql(`grant execute on function ${SIGNATURE} to krajozbior_app;`);
  }
}
