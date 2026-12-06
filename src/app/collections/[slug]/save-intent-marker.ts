// The wish to save a collection after signing up or in is confirmed by a marker that only our own
// page sets: a click on "Tak, zakładam konto" or "Mam konto" writes it to the `sessionStorage` of
// this tab. The address alone (`?zapisz=1`) never saves anything, so a link from another site
// cannot add a collection to the account of a signed-in explorer. The marker names the collection
// and expires after 15 minutes; it is read once (deleted before the save is sent).
const KEY = "krajozbior:save-intent";
export const SAVE_INTENT_TTL_MS = 15 * 60 * 1000;

type Marker = { collectionId: string; expiresAt: number };

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    // Storage blocked (private mode, settings): there is simply no automatic save.
    return null;
  }
}

/** Remembers, for this tab, that the person asked to save `collectionId`. */
export function rememberSaveIntent(collectionId: string, now: number = Date.now()): void {
  try {
    const marker: Marker = { collectionId, expiresAt: now + SAVE_INTENT_TTL_MS };

    storage()?.setItem(KEY, JSON.stringify(marker));
  } catch {
    // No storage: the person saves with the button after returning.
  }
}

/**
 * True once, when the marker names this collection and has not expired. The marker is deleted
 * in every case, before the caller sends anything.
 */
export function consumeSaveIntent(collectionId: string, now: number = Date.now()): boolean {
  try {
    const store = storage();
    const raw = store?.getItem(KEY) ?? null;

    if (store === null || raw === null) {
      return false;
    }

    store.removeItem(KEY);

    const marker = JSON.parse(raw) as Partial<Marker> | null;

    return (
      marker !== null &&
      typeof marker === "object" &&
      marker.collectionId === collectionId &&
      typeof marker.expiresAt === "number" &&
      marker.expiresAt > now
    );
  } catch {
    return false;
  }
}
