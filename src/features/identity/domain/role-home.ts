import type { Role } from "./actor";

// Role names shown in the UI.
export const roleLabels: Record<Role, string> = {
  user: "Użytkownik",
  admin: "Administrator",
};

// Where a signed-in account lands right after signing in. A returnTo that already
// passed return-to.ts wins; otherwise a curator (an account with an approved
// organization) goes to the panel, an explorer goes to the start page (the collections and the
// next goal are there), and an administrator keeps the old rule: the start page while they have
// no visit and no saved collection, the account view otherwise. The panel still checks the
// membership itself, so this only chooses a page.
export function signInDestination({
  returnTo,
  isCurator,
  isAdmin = false,
  isNewExplorer = false,
}: Readonly<{
  returnTo: string | null;
  isCurator: boolean;
  isAdmin?: boolean;
  isNewExplorer?: boolean;
}>): string {
  if (returnTo !== null) {
    return returnTo;
  }

  if (isCurator) {
    return "/curator";
  }

  if (!isAdmin) {
    return "/";
  }

  return isNewExplorer ? "/" : "/my";
}

/**
 * An account with no visit, no saved collection and no own collection: the start page has
 * nothing of theirs yet. `ownCollections` is left out where only the first two are known (the
 * administrator's landing page), so a collection of their own does not change the choice there.
 */
export function isNewExplorerAccount(
  summary: Readonly<{ discoveredPlaces: number; savedCollections: number }>,
  ownCollections = 0,
): boolean {
  return summary.discoveredPlaces === 0 && summary.savedCollections === 0 && ownCollections === 0;
}
