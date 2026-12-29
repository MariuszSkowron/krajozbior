import { Migration } from "@mikro-orm/migrations";

// Dzienny zbiorczy e-mail o nowych zgłoszeniach problemów z miejscami (D-77): dziennik wysyłek,
// wyłączenia członków zespołu i trzy funkcje, które uruchamia wyłącznie polecenie operatora
// (`npm run reports:digest`) jako rola krajozbior_auth.
//
// Dwie tabele, obie z włączonym i wymuszonym RLS:
//   - `report_digests`: dziennik wysyłek (klasa SYS, bez danych osobowych: organizacja, data,
//     liczby i stan). Klucz unikatowy (organizacja, data) jest jedynym zabezpieczeniem przed
//     drugą wysyłką tego dnia. Nie ma grantu dla żadnej roli; polityka właściciela działa tylko
//     wewnątrz trzech funkcji (rola zalogowana `krajozbior_auth` i znacznik transakcji).
//   - `report_digest_optouts`: wyłączenia wiadomości przez członka (klasa CUR). Członek widzi,
//     dodaje i usuwa tylko własne wiersze własnej organizacji.
//
// Funkcje (security definer, właściciel krajozbior_owner, pusty search_path, EXECUTE tylko dla
// krajozbior_auth, odmowa `forbidden` przy innej roli sesji):
//   - `auth_report_digest_claim(limit)` czyta `place_reports` (liczby), `organizations`,
//     `organization_members`, `report_digest_optouts` (liczba odbiorców) i zapisuje `report_digests`;
//   - `auth_report_digest_recipients(id)` czyta `report_digests`, `organizations`,
//     `organization_members` i `report_digest_optouts`; zwraca wyłącznie `user_id`;
//   - `auth_report_digest_finish(...)` zmienia tylko `report_digests`.
// Żadna z nich nie zwraca adresu e-mail ani imienia; adresy czyta samo polecenie z `auth.users`.
// Zgłoszenia czyta istniejąca polityka właściciela `place_reports_owner_open_select`
// (tylko otwarte, funkcja zwraca liczby).
//
// Data dnia i reguła „nie przed 7:00 czasu polskiego” należą do bazy (`report_digest_day`, zegar
// `report_digest_now`); polecenie nie przekazuje daty ani godziny.

const SCOPE = `session_user = 'krajozbior_auth' and current_setting('krajozbior.report_digest', true) = 'on'`;

export class Migration20261129140000_report_digest extends Migration {
  override name = "Migration20261129140000_report_digest";

  override async up(): Promise<void> {
    this.addSql(`
      create table report_digests (
        id uuid primary key default gen_random_uuid(),
        organization_id uuid not null references organizations (id),
        digest_date date not null,
        cutoff_at timestamptz not null,
        new_count integer not null check (new_count > 0),
        open_count integer not null check (open_count >= 0),
        status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
        recipients integer not null check (recipients >= 0),
        delivered integer null check (delivered >= 0),
        failed integer null check (failed >= 0),
        created_at timestamptz not null default now(),
        finished_at timestamptz null,
        unique (organization_id, digest_date)
      );
    `);
    // Retencja i suma dzienna szukają po dacie.
    this.addSql(`create index report_digests_date_idx on report_digests (digest_date);`);
    this.addSql(`alter table report_digests enable row level security;`);
    this.addSql(`alter table report_digests force row level security;`);
    this.addSql(
      `revoke all on report_digests from public, krajozbior_app, krajozbior_auth, krajozbior_ops;`,
    );
    // Rola zalogowana krajozbior_auth jest tu potrzebna, bo znacznik z kropką może ustawić
    // każda rola; sam znacznik niczego nie otwiera.
    this.addSql(`
      create policy report_digests_function_all on report_digests
        for all to krajozbior_owner
        using (${SCOPE})
        with check (${SCOPE});
    `);

    this.addSql(`
      create table report_digest_optouts (
        organization_id uuid not null,
        user_id uuid not null default app_current_user_id(),
        created_at timestamptz not null default now(),
        primary key (organization_id, user_id),
        foreign key (organization_id, user_id)
          references organization_members (organization_id, user_id) on delete cascade
      );
    `);
    this.addSql(`alter table report_digest_optouts enable row level security;`);
    this.addSql(`alter table report_digest_optouts force row level security;`);
    this.addSql(
      `revoke all on report_digest_optouts from public, krajozbior_app, krajozbior_auth, krajozbior_ops;`,
    );
    // `user_id` bez grantu kolumny: wypełnia go wartość domyślna (zalogowany aktor).
    this.addSql(`grant select, delete on report_digest_optouts to krajozbior_app;`);
    this.addSql(`grant insert (organization_id) on report_digest_optouts to krajozbior_app;`);
    this.addSql(`
      create policy report_digest_optouts_own_select on report_digest_optouts
        for select to krajozbior_app
        using (user_id = (select app_current_user_id()));
    `);
    // Klucz obcy do członkostwa omija RLS, więc o cudzym `user_id` i cudzej organizacji
    // rozstrzyga ta polityka (członkostwo w zatwierdzonej organizacji).
    this.addSql(`
      create policy report_digest_optouts_own_insert on report_digest_optouts
        for insert to krajozbior_app
        with check (
          user_id = (select app_current_user_id())
          and (select app_org_permission(organization_id)) is not null
        );
    `);
    this.addSql(`
      create policy report_digest_optouts_own_delete on report_digest_optouts
        for delete to krajozbior_app
        using (
          user_id = (select app_current_user_id())
          and (select app_org_permission(organization_id)) is not null
        );
    `);
    this.addSql(`
      create policy report_digest_optouts_function_select on report_digest_optouts
        for select to krajozbior_owner
        using (${SCOPE});
    `);

    // Zegar bazy w jednym miejscu; test podmienia tę funkcję w osobnej bazie, żeby sprawdzić
    // jawne chwile (zmiana czasu), a polecenie nigdy nie przekazuje daty.
    this.addSql(`
      create function report_digest_now() returns timestamptz
      language sql stable
      set search_path = ''
      as $$ select now() $$;
    `);
    this.addSql(`
      create function report_digest_day(p_at timestamptz) returns date
      language sql stable
      set search_path = ''
      as $$
        select case
          when (p_at at time zone 'Europe/Warsaw')::time >= time '07:00'
            then (p_at at time zone 'Europe/Warsaw')::date
        end
      $$;
    `);
    this.addSql(`revoke all on function report_digest_now() from public;`);
    this.addSql(`revoke all on function report_digest_day(timestamptz) from public;`);

    this.addSql(`
      create function auth_report_digest_claim(p_daily_max integer)
      returns table (
        digest_id uuid, organization_id uuid, organization_name text,
        new_count integer, open_count integer, skipped integer, max_org_recipients integer
      )
      language plpgsql volatile security definer
      set search_path = ''
      as $$
      #variable_conflict use_column
      declare
        v_now timestamptz;
        v_day date;
        v_cutoff timestamptz;
        v_remaining integer;
        v_skipped integer := 0;
        v_max_org integer := 0;
        v_candidate record;
        v_id uuid;
      begin
        if session_user <> 'krajozbior_auth' then
          raise exception 'forbidden' using errcode = 'P0001', constraint = 'forbidden';
        end if;

        if p_daily_max is null or p_daily_max < 0 then
          raise exception 'invalid_limit' using errcode = 'P0001', constraint = 'invalid_limit';
        end if;

        v_now := public.report_digest_now();
        v_day := public.report_digest_day(v_now);

        -- Przed 7:00 czasu polskiego nic nie robimy (nadrobienie po nocnym restarcie).
        if v_day is null then
          return;
        end if;

        -- Zgłoszenie zapisane w transakcji, która zaczęła się tuż przed granicą, nie wypadnie:
        -- ostatnie pięć minut wchodzi do następnej wysyłki.
        v_cutoff := v_now - interval '5 minutes';

        perform set_config('krajozbior.report_digest', 'on', true);

        -- Dwa równoległe przebiegi liczą dzienny limit jeden po drugim: drugi czeka na koniec
        -- transakcji pierwszego i widzi już jego wiersze.
        perform pg_advisory_xact_lock(hashtextextended('report_digest_claim', 0));

        -- Retencja 90 dni; ostatnia udana wysyłka organizacji zostaje, bo od niej liczy się
        -- granica „nowych” zgłoszeń.
        delete from public.report_digests d
         where d.digest_date < v_day - 90
           and not (
             d.status = 'sent'
             and not exists (
               select
                 from public.report_digests n
                where n.organization_id = d.organization_id
                  and n.status = 'sent'
                  and n.cutoff_at > d.cutoff_at
             )
           );

        -- Przerwane wcześniejszego dnia (nie wiemy, kto dostał): porządek w dzienniku, bez wpływu
        -- na granicę „nowych”.
        update public.report_digests d
           set status = 'failed', finished_at = v_now
         where d.status = 'sending' and d.digest_date < v_day;

        v_remaining := p_daily_max - coalesce(
          (select sum(d.recipients)::integer from public.report_digests d where d.digest_date = v_day),
          0
        );

        for v_candidate in
          select o.id as org_id, o.name as org_name, c.new_count, c.open_count, c.oldest,
                 r.recipients
            from public.organizations o
            cross join lateral (
              select max(s.cutoff_at) as prev
                from public.report_digests s
               where s.organization_id = o.id and s.status = 'sent'
            ) p
            cross join lateral (
              select count(*) filter (
                       where pr.created_at <= v_cutoff and (p.prev is null or pr.created_at > p.prev)
                     )::integer as new_count,
                     min(pr.created_at) filter (
                       where pr.created_at <= v_cutoff and (p.prev is null or pr.created_at > p.prev)
                     ) as oldest,
                     count(*)::integer as open_count
                from public.place_reports pr
               where pr.organization_id = o.id and pr.status = 'open'
            ) c
            cross join lateral (
              select count(*)::integer as recipients
                from public.organization_members m
               where m.organization_id = o.id
                 and not exists (
                   select
                     from public.report_digest_optouts x
                    where x.organization_id = m.organization_id and x.user_id = m.user_id
                 )
            ) r
           where o.status = 'approved'
             and c.new_count > 0
             and not exists (
               select
                 from public.report_digests d
                where d.organization_id = o.id and d.digest_date = v_day
             )
           order by c.oldest, o.id
        loop
          -- Wszyscy wyłączyli wiadomości: nie zajmujemy dnia.
          if v_candidate.recipients = 0 then
            continue;
          end if;

          -- Cała organizacja albo nic: jej zgłoszenia wejdą do wysyłki następnego dnia.
          if v_candidate.recipients > v_remaining then
            v_skipped := v_skipped + 1;
            v_max_org := greatest(v_max_org, v_candidate.recipients);
            continue;
          end if;

          v_id := null;
          insert into public.report_digests
            (organization_id, digest_date, cutoff_at, new_count, open_count, recipients)
          values
            (v_candidate.org_id, v_day, v_cutoff, v_candidate.new_count, v_candidate.open_count,
             v_candidate.recipients)
          on conflict (organization_id, digest_date) do nothing
          returning id into v_id;

          if v_id is not null then
            v_remaining := v_remaining - v_candidate.recipients;
            digest_id := v_id;
            organization_id := v_candidate.org_id;
            organization_name := v_candidate.org_name;
            new_count := v_candidate.new_count;
            open_count := v_candidate.open_count;
            skipped := 0;
            max_org_recipients := 0;
            return next;
          end if;
        end loop;

        -- Wiersz podsumowania pominiętych (bez identyfikatora wysyłki).
        if v_skipped > 0 then
          digest_id := null;
          organization_id := null;
          organization_name := null;
          new_count := null;
          open_count := null;
          skipped := v_skipped;
          max_org_recipients := v_max_org;
          return next;
        end if;

        perform set_config('krajozbior.report_digest', '', true);
      end
      $$;
    `);

    this.addSql(`
      create function auth_report_digest_recipients(p_digest_id uuid)
      returns table (user_id uuid)
      language plpgsql volatile security definer
      set search_path = ''
      as $$
      #variable_conflict use_column
      begin
        if session_user <> 'krajozbior_auth' then
          raise exception 'forbidden' using errcode = 'P0001', constraint = 'forbidden';
        end if;

        perform set_config('krajozbior.report_digest', 'on', true);

        -- Tylko wiersz w stanie „sending” i organizacja nadal zatwierdzona; bez wyłączonych.
        return query
          select m.user_id
            from public.report_digests d
            join public.organizations o on o.id = d.organization_id and o.status = 'approved'
            join public.organization_members m on m.organization_id = d.organization_id
           where d.id = p_digest_id
             and d.status = 'sending'
             and not exists (
               select
                 from public.report_digest_optouts x
                where x.organization_id = m.organization_id and x.user_id = m.user_id
             )
           order by m.user_id;

        perform set_config('krajozbior.report_digest', '', true);
      end
      $$;
    `);

    this.addSql(`
      create function auth_report_digest_finish(
        p_digest_id uuid, p_recipients integer, p_delivered integer, p_failed integer
      ) returns boolean
      language plpgsql volatile security definer
      set search_path = ''
      as $$
      declare
        v_rows integer;
      begin
        if session_user <> 'krajozbior_auth' then
          raise exception 'forbidden' using errcode = 'P0001', constraint = 'forbidden';
        end if;

        if p_recipients is null or p_delivered is null or p_failed is null
           or p_recipients < 0 or p_delivered < 0 or p_failed < 0
           or p_delivered + p_failed > p_recipients then
          raise exception 'invalid_counts' using errcode = 'P0001', constraint = 'invalid_counts';
        end if;

        perform set_config('krajozbior.report_digest', 'on', true);

        -- Tylko wiersz w stanie „sending”; przy zerze dostarczonych dzień kończy się jako
        -- „failed” i nie przesuwa granicy nowych zgłoszeń.
        update public.report_digests d
           set status = case when p_delivered > 0 then 'sent' else 'failed' end,
               recipients = p_recipients,
               delivered = p_delivered,
               failed = p_failed,
               finished_at = public.report_digest_now()
         where d.id = p_digest_id and d.status = 'sending';
        get diagnostics v_rows = row_count;

        perform set_config('krajozbior.report_digest', '', true);

        return v_rows = 1;
      end
      $$;
    `);

    for (const signature of [
      "auth_report_digest_claim(integer)",
      "auth_report_digest_recipients(uuid)",
      "auth_report_digest_finish(uuid, integer, integer, integer)",
    ]) {
      this.addSql(`revoke all on function ${signature} from public;`);
      this.addSql(`grant execute on function ${signature} to krajozbior_auth;`);
    }
  }

  override async down(): Promise<void> {
    this.addSql(`drop function auth_report_digest_finish(uuid, integer, integer, integer);`);
    this.addSql(`drop function auth_report_digest_recipients(uuid);`);
    this.addSql(`drop function auth_report_digest_claim(integer);`);
    this.addSql(`drop function report_digest_day(timestamptz);`);
    this.addSql(`drop function report_digest_now();`);
    // Tabele powiązane politykami: jedna instrukcja, bez CASCADE.
    this.addSql(`drop table report_digest_optouts, report_digests;`);
  }
}
