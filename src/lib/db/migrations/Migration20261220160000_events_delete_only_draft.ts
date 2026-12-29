import { Migration } from "@mikro-orm/migrations";

// E6, fixes before the first event (P-3): only a draft is deleted. An announced or a cancelled
// event is only cancelled, so the notice of a cancellation always reaches the explorers and an
// event that was public never vanishes without a trace. The DELETE branch of
// collection_events_guard_time() now allows `old.status = 'draft'` and nothing else (23514,
// constraint `collection_events_not_draft`, one name for every other status, before the start or
// after it). This makes the sentence of Migration20261205210000_collection_events ("a draft or a
// not yet started event can be deleted") obsolete; the rule is this one. The delete of a
// collection that never was published still goes through: it holds drafts only. The UPDATE
// branch is as before. `create or replace` keeps the owner and the grants.
export class Migration20261220160000_events_delete_only_draft extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create or replace function collection_events_guard_time() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      declare
        v_now timestamptz := clock_timestamp();
      begin
        if tg_op = 'DELETE' then
          -- Only a draft is deleted: it is never public and never gave a card.
          if old.status = 'draft' then
            return old;
          end if;

          raise exception 'only a draft event is deleted'
            using errcode = '23514', constraint = 'collection_events_not_draft';
        end if;

        if v_now < old.starts_at then
          return new;
        end if;

        if v_now >= old.ends_at then
          raise exception 'an ended event is not changed'
            using errcode = '23514', constraint = 'collection_events_ended';
        end if;

        -- Running: only a later end and the cancellation of an announced event.
        if old.status = 'announced'
           and new.status in ('announced', 'cancelled')
           and new.ends_at >= old.ends_at
           and new.starts_at = old.starts_at
           and new.collection_id = old.collection_id
           and new.organization_id = old.organization_id
           and new.name = old.name
           and new.description is not distinct from old.description
           and new.scope = old.scope
           and new.card_category = old.card_category
           and new.expected_attendance is not distinct from old.expected_attendance
        then
          return new;
        end if;

        raise exception 'a running event only gets a later end or is cancelled'
          using errcode = '23514', constraint = 'collection_events_started';
      end
      $$;
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`
      create or replace function collection_events_guard_time() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      declare
        v_now timestamptz := clock_timestamp();
      begin
        if tg_op = 'DELETE' then
          -- A draft is never public and never gave a card; a not yet started event has no history.
          if old.status = 'draft' or v_now < old.starts_at then
            return old;
          end if;

          raise exception 'a started event is not deleted'
            using errcode = '23514', constraint = 'collection_events_started';
        end if;

        if v_now < old.starts_at then
          return new;
        end if;

        if v_now >= old.ends_at then
          raise exception 'an ended event is not changed'
            using errcode = '23514', constraint = 'collection_events_ended';
        end if;

        -- Running: only a later end and the cancellation of an announced event.
        if old.status = 'announced'
           and new.status in ('announced', 'cancelled')
           and new.ends_at >= old.ends_at
           and new.starts_at = old.starts_at
           and new.collection_id = old.collection_id
           and new.organization_id = old.organization_id
           and new.name = old.name
           and new.description is not distinct from old.description
           and new.scope = old.scope
           and new.card_category = old.card_category
           and new.expected_attendance is not distinct from old.expected_attendance
        then
          return new;
        end if;

        raise exception 'a running event only gets a later end or is cancelled'
          using errcode = '23514', constraint = 'collection_events_started';
      end
      $$;
    `);
  }
}
