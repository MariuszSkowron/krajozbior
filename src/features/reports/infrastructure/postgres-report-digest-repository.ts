import "server-only";

import type { Pool } from "pg";

import type {
  DigestAddressDirectory,
  DigestClaim,
  ReportDigestRepository,
} from "../application/report-digest";

// The digest runs as krajozbior_auth (DATABASE_AUTH_URL) and reaches the product tables only
// through the three functions of the migration. Each call is its own transaction, so the marker
// the function sets for its policies never outlives it. No function returns an address or a name:
// the addresses come from `auth.users`, which this role may read.

type ClaimRow = {
  digest_id: string | null;
  organization_id: string | null;
  organization_name: string | null;
  new_count: number | null;
  open_count: number | null;
  skipped: number | null;
  max_org_recipients: number | null;
};

export function postgresReportDigestRepository(pool: Pool): ReportDigestRepository {
  return {
    async claim(dailyMax) {
      const { rows } = await pool.query<ClaimRow>(
        `select digest_id, organization_id, organization_name, new_count, open_count, skipped,
                max_org_recipients
           from public.auth_report_digest_claim($1::integer)`,
        [dailyMax],
      );
      const claims: DigestClaim[] = [];
      let skipped = 0;
      let maxOrgRecipients = 0;

      for (const row of rows) {
        if (row.digest_id === null) {
          // The summary row of the organizations that did not fit in the daily limit.
          skipped += row.skipped ?? 0;
          maxOrgRecipients = Math.max(maxOrgRecipients, row.max_org_recipients ?? 0);
          continue;
        }

        claims.push({
          digestId: row.digest_id,
          organizationId: row.organization_id as string,
          organizationName: row.organization_name as string,
          newCount: row.new_count as number,
          openCount: row.open_count as number,
        });
      }

      return { claims, skipped, maxOrgRecipients };
    },

    async recipientIds(digestId) {
      const { rows } = await pool.query<{ user_id: string }>(
        `select user_id from public.auth_report_digest_recipients($1::uuid)`,
        [digestId],
      );

      return rows.map((row) => row.user_id);
    },

    async finish(digestId, counts) {
      const { rows } = await pool.query<{ done: boolean }>(
        `select public.auth_report_digest_finish($1::uuid, $2::integer, $3::integer, $4::integer) as done`,
        [digestId, counts.recipients, counts.delivered, counts.failed],
      );

      return rows[0]?.done === true;
    },
  };
}

// Only accounts that exist and have a confirmed address; nothing but the address is read.
export function postgresDigestAddresses(pool: Pool): DigestAddressDirectory {
  return {
    async addressesOf(userIds) {
      if (userIds.length === 0) {
        return [];
      }

      const { rows } = await pool.query<{ email: string }>(
        `select u.email
           from auth.users u
          where u.id = any($1::uuid[]) and u.email_verified
          order by u.id`,
        [[...userIds]],
      );

      return rows.map((row) => row.email);
    },
  };
}
