// A guest who starts the sign-up with "Tak, zakładam konto" on a collection page carries the
// wish to save that collection through the sign-up, the terms screen and the welcome card, as
// `?zapisz=1` on the return path of the collection itself. It names no collection: the page
// that reads it is the collection, so only an existing published collection can be saved, and
// the save is the ordinary one (PUT of the signed-in explorer, same origin, idempotent).
export const SAVE_INTENT_PARAM = "zapisz";
export const SAVE_INTENT_VALUE = "1";

/** The path of the page with the wish to save; `path` is the pathname only. */
export function withSaveIntent(path: string, params: { get(name: string): string | null }): string {
  return params.get(SAVE_INTENT_PARAM) === SAVE_INTENT_VALUE &&
    /^\/collections\/[^/?#]+$/.test(path)
    ? `${path}?${SAVE_INTENT_PARAM}=${SAVE_INTENT_VALUE}`
    : path;
}
