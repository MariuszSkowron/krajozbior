import "server-only";

import { getActionRateLimiter } from "@/features/identity/infrastructure";
import { withUserContext } from "@/lib/db/user-context";

import type { DigestOptOutDeps, DigestOptOutRepository } from "../application/report-digest-optout";

// Raw SQL on the transaction of the use case (user context). The owner of a row is always the
// actor: `user_id` is filled by the database from the context, and the policies of the table
// let the actor see and remove only their own rows of an organization they belong to.
export const postgresDigestOptOutRepository: DigestOptOutRepository = {
  async isMember(tx, organizationId) {
    const rows = await tx.em.execute<{ member: boolean }[]>(
      `select app_org_permission(?::uuid) is not null as member`,
      [organizationId],
    );

    return rows[0]?.member === true;
  },

  async isEnabled(tx, organizationId) {
    const rows = await tx.em.execute<{ enabled: boolean }[]>(
      `select not exists (
         select from public.report_digest_optouts
          where organization_id = ?::uuid and user_id = app_current_user_id()
       ) as enabled`,
      [organizationId],
    );

    return rows[0]?.enabled !== false;
  },

  async setEnabled(tx, organizationId, enabled) {
    if (enabled) {
      await tx.em.execute(
        `delete from public.report_digest_optouts
          where organization_id = ?::uuid and user_id = app_current_user_id()`,
        [organizationId],
      );

      return;
    }

    await tx.em.execute(
      `insert into public.report_digest_optouts (organization_id) values (?::uuid)
       on conflict do nothing`,
      [organizationId],
    );
  },
};

export function getDigestOptOutDeps(): DigestOptOutDeps {
  return {
    limiter: getActionRateLimiter(),
    withUserContext,
    repository: postgresDigestOptOutRepository,
  };
}
