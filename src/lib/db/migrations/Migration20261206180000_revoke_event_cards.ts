import { Migration } from "@mikro-orm/migrations";

// E6-3c (spec E6, D-E6-9 points 1, 2 and 4; docs/data-isolation.md sections 2, 3 and 5): the way
// to take back legendary cards of one event in a window of time, for the operator.
//
// 1. Two functions of `krajozbior_owner` (`security definer`, empty search path, EXECUTE only for
//    `krajozbior_ops`):
//    - `ops_event_cards_summary(event, from, to)`: one row (the organization of the event and
//      the NUMBER of cards granted in `[from, to)`), nothing for an unknown event. No person, no
//      card id. It is a named, narrow exception to "the operator reads no PRIV data" (S-3, N-4):
//      the window may be as short as one card, which tells the moment a card was granted, not
//      who got it. The operator instruction limits the use to taking cards back.
//    - `revoke_event_cards(event, from, to)`: deletes the cards, but only when the SAME
//      transaction already holds an entry `revoke_event_cards` in `operations_audit` (applied,
//      `recorded_by = 'krajozbior_ops'`, no subject, the same event and window, and the number of
//      cards) and the number deleted equals the number in the entry. Otherwise `55000` and the
//      whole transaction, the entry included, is rolled back (the pattern of
//      `auth_users_require_role_audit`). The window must satisfy `from < to <= clock_timestamp()`.
// 2. Three narrow policies `to krajozbior_owner` (the pattern `news_posts_function_*`): under
//    FORCE row security `delete ... where`, `returning` and `count(*)` read columns, so the
//    functions need `select` on `legendary_cards` and on the event (also a cancelled one, which
//    the policy of E6-3a does not show). Each holds only while the session user is
//    `krajozbior_ops` and the transaction variable `krajozbior.cards_revoke` is on; the functions
//    turn it on at the start and off before every normal exit (an error rolls the transaction
//    back, the value with it). The variable is NOT a security boundary (the operator may set it);
//    the boundary is: no grant of `select` or `delete` on `legendary_cards` for the roles of the
//    application and of the operator, policies only for the owner with `session_user =
//    'krajozbior_ops'` (the session of the application has another one, so
//    `record_on_site_visit()` and `grant_event_cards()` never see or delete a card of somebody
//    else), and the entry in the audit that the deletion requires.
// 3. The audit lists: `revoke_event_cards` joins the operations and `event_not_found` the error
//    codes. Both lists are built from the last merged migration that changes them
//    (`Migration20261122020000_news_posts.ts`, checked again before this PR, audit S7); `down()`
//    restores the previous lists NOT VALID (entries stay, the log is append-only).
//
// No policy `insert` is added for the owner on `operations_audit` (K1): the two narrow ones that
// exist (`delete_account`, `grant_curator`/`revoke_curator`) do not allow `revoke_event_cards`.

const previousOperations = `'grant_curator', 'revoke_curator', 'set_organization_status', 'set_user_role', 'delete_account', 'catalog_import', 'catalog_remove', 'photos_fetch', 'news_import'`;
const operations = `${previousOperations}, 'revoke_event_cards'`;
const previousErrorCodes = `'user_not_found', 'organization_not_found', 'kind_mismatch', 'person_member_limit', 'organization_details_required', 'import_refused', 'import_failed', 'photos_fetch_failed', 'invalid_transition', 'stale_link', 'too_many_news', 'slug_taken'`;
const errorCodes = `${previousErrorCodes}, 'event_not_found'`;

const cardsOps = `session_user = 'krajozbior_ops' and current_setting('krajozbior.cards_revoke', true) = 'on'`;

const SUMMARY_SIGNATURE = "ops_event_cards_summary(uuid, timestamptz, timestamptz)";
const REVOKE_SIGNATURE = "revoke_event_cards(uuid, timestamptz, timestamptz)";

export class Migration20261206180000_revoke_event_cards extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create policy legendary_cards_ops_select on legendary_cards
        for select to krajozbior_owner
        using (${cardsOps} and event_id is not null);
    `);
    this.addSql(`
      create policy legendary_cards_ops_delete on legendary_cards
        for delete to krajozbior_owner
        using (${cardsOps} and event_id is not null);
    `);
    // A draft never gave a card; an announced or cancelled event may have.
    this.addSql(`
      create policy collection_events_ops_select on collection_events
        for select to krajozbior_owner
        using (${cardsOps} and status <> 'draft');
    `);

    this.addSql(`
      create function ops_event_cards_summary(
        p_event_id uuid,
        p_from timestamptz,
        p_to timestamptz
      ) returns table (organization_id uuid, card_count integer)
      language plpgsql volatile security definer
      set search_path = ''
      as $$
      declare
        v_event record;
      begin
        if p_event_id is null or p_from is null or p_to is null
           or p_from >= p_to or p_to > clock_timestamp() then
          raise exception 'invalid window' using errcode = '22023';
        end if;

        -- Not a security boundary (see the migration header); an error rolls it back.
        perform set_config('krajozbior.cards_revoke', 'on', true);

        for v_event in
          select e.organization_id as event_organization_id
            from public.collection_events e
           where e.id = p_event_id
        loop
          organization_id := v_event.event_organization_id;
          card_count := (
            select count(*)::integer
              from public.legendary_cards c
             where c.event_id = p_event_id
               and c.granted_at >= p_from
               and c.granted_at < p_to
          );
          return next;
        end loop;

        perform set_config('krajozbior.cards_revoke', 'off', true);
      end
      $$;
    `);

    this.addSql(`
      create function revoke_event_cards(
        p_event_id uuid,
        p_from timestamptz,
        p_to timestamptz
      ) returns integer
      language plpgsql volatile security definer
      set search_path = ''
      as $$
      declare
        v_entry record;
        v_matched boolean := false;
        v_expected integer;
        v_deleted integer;
      begin
        if p_event_id is null or p_from is null or p_to is null
           or p_from >= p_to or p_to > clock_timestamp() then
          raise exception 'invalid window' using errcode = '22023';
        end if;

        perform set_config('krajozbior.cards_revoke', 'on', true);

        -- The entry of this transaction: the same event and window, and the number of cards.
        -- The values of other entries are cast inside the block, so a malformed one is skipped.
        for v_entry in
          select a.after_state
            from public.operations_audit a
           where a.operation = 'revoke_event_cards'
             and a.outcome = 'applied'
             and a.recorded_by = 'krajozbior_ops'
             and a.transaction_id = pg_current_xact_id()
             and a.subject_user_id is null
             and a.after_state is not null
        loop
          begin
            if not v_matched
               and (v_entry.after_state ->> 'event_id')::uuid = p_event_id
               and (v_entry.after_state ->> 'from')::timestamptz = p_from
               and (v_entry.after_state ->> 'to')::timestamptz = p_to then
              v_expected := (v_entry.after_state ->> 'revoked_count')::integer;
              v_matched := v_expected is not null;
            end if;
          exception when others then
            null;
          end;
        end loop;

        if not v_matched then
          raise exception 'revoking event cards needs a revoke_event_cards entry in operations_audit'
            using errcode = '55000';
        end if;

        delete from public.legendary_cards c
         where c.event_id = p_event_id
           and c.granted_at >= p_from
           and c.granted_at < p_to;
        get diagnostics v_deleted = row_count;

        -- A card granted or taken back by someone else since the summary: the whole transaction,
        -- the entry included, is undone and the operator runs the command again.
        if v_deleted <> v_expected then
          raise exception 'the number of cards differs from the audit entry' using errcode = '55000';
        end if;

        perform set_config('krajozbior.cards_revoke', 'off', true);

        return v_deleted;
      end
      $$;
    `);

    for (const signature of [SUMMARY_SIGNATURE, REVOKE_SIGNATURE]) {
      this.addSql(
        `revoke all on function ${signature} from public, krajozbior_app, krajozbior_auth;`,
      );
      this.addSql(`grant execute on function ${signature} to krajozbior_ops;`);
    }

    this.addSql(`alter table operations_audit drop constraint operations_audit_operation_check;`);
    this.addSql(`
      alter table operations_audit add constraint operations_audit_operation_check
        check (operation in (${operations}));
    `);
    this.addSql(`alter table operations_audit drop constraint operations_audit_error_code_check;`);
    this.addSql(`
      alter table operations_audit add constraint operations_audit_error_code_check
        check (error_code in (${errorCodes}));
    `);
  }

  override async down(): Promise<void> {
    // The append-only trigger blocks DELETE, so `revoke_event_cards` entries stay and the previous
    // CHECKs are restored NOT VALID, as in Migration20261122020000_news_posts.
    this.addSql(`alter table operations_audit drop constraint operations_audit_error_code_check;`);
    this.addSql(`
      alter table operations_audit add constraint operations_audit_error_code_check
        check (error_code in (${previousErrorCodes})) not valid;
    `);
    this.addSql(`alter table operations_audit drop constraint operations_audit_operation_check;`);
    this.addSql(`
      alter table operations_audit add constraint operations_audit_operation_check
        check (operation in (${previousOperations})) not valid;
    `);

    this.addSql(`drop function ${REVOKE_SIGNATURE};`);
    this.addSql(`drop function ${SUMMARY_SIGNATURE};`);
    this.addSql(`drop policy collection_events_ops_select on collection_events;`);
    this.addSql(`drop policy legendary_cards_ops_delete on legendary_cards;`);
    this.addSql(`drop policy legendary_cards_ops_select on legendary_cards;`);
  }
}
