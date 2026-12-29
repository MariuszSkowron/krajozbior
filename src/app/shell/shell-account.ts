import { unstable_rethrow } from "next/navigation";

import { logReadFailure } from "@/app/request-actor";
import { getMyOrganizations } from "@/app/request-organizations";
import { approvedOrganizations } from "@/features/organizations/application/list-my-organizations";
import type { Role } from "@/features/identity/domain/actor";

import { shellRole } from "./shell-role";

export type ShellAccount = Readonly<{
  role: Role | null;
  /** Names of the approved organizations, in the order of the panel (alphabetical). */
  curatorOrganizations: readonly string[];
  /**
   * The account is not one that a refusal of the terms would delete: an administrator, or an
   * account with any membership of an organization (whatever its status). When the lookup fails
   * it is true: the wording "wyloguj" promises nothing that the server would not keep.
   */
  staff: boolean;
}>;

/**
 * What the shell header says about the account: the role and the approved organizations (a
 * curator is an account with one, not a role, paczka N). Only a choice of labels and links,
 * never access control. A failed lookup of the organizations draws the header without the
 * curator label and logs the error class, so the page still renders. The profile is not read
 * here: the header no longer shows the name (UX-06, "Profil" is in the menu).
 */
export async function shellAccount(): Promise<ShellAccount> {
  const role = await shellRole();

  if (role === null) {
    return { role: null, curatorOrganizations: [], staff: false };
  }

  let curatorOrganizations: readonly string[] = [];
  let staff = role !== "user";

  try {
    const memberships = await getMyOrganizations();

    curatorOrganizations = approvedOrganizations(memberships).map(
      (organization) => organization.name,
    );
    staff = staff || memberships.length > 0;
  } catch (error) {
    unstable_rethrow(error);
    logReadFailure("Curator link lookup", error);
    staff = true;
  }

  return { role, curatorOrganizations, staff };
}
