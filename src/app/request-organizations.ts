import { cache } from "react";

import { getRequestActor } from "@/app/request-actor";
import {
  approvedOrganizations,
  listMyOrganizations,
  type MyOrganization,
} from "@/features/organizations/application/list-my-organizations";
import { listMyOrganizationsDeps } from "@/features/organizations/infrastructure/postgres-organization-reader";

// Every membership of the account, whatever the status of the organization, once per request
// (the same rule as `auth_account_is_abandoned` in the database: any membership makes the
// account not abandoned).
export const getMyOrganizations = cache(async (): Promise<readonly MyOrganization[]> => {
  const actor = await getRequestActor();
  const result = await listMyOrganizations(actor, listMyOrganizationsDeps);

  return result.status === "ok" ? result.organizations : [];
});

// Organizations of the signed-in account, once per request, shared by the shell
// (link "Panel kuratora") and the panel pages. Only an `approved` organization
// counts: a suspended one gives no panel. This chooses links and screens; the
// database still decides what a member may read or write (app_org_permission).
export const getApprovedOrganizations = cache(async (): Promise<readonly MyOrganization[]> =>
  approvedOrganizations(await getMyOrganizations()),
);
