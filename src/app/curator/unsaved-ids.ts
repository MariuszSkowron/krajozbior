// Element ids shared by the page of the collection editor (a server component)
// and the client parts of the unsaved changes. Plain constants: a "use client"
// module would hand a server component a reference instead of the text.

/** Id of the "Zapisz zmiany" button of the collection data form. */
export const SAVE_BUTTON_ID = "collection-save";
/** Id of the form of the collection data (the button of the bar submits it). */
export const FORM_ID = "collection-form";
/** Id of the "Zapisz zmiany" button of the bar. */
export const BAR_SAVE_BUTTON_ID = "collection-bar-save";
/** Id of the heading of the section with the form (the focus goes there after a save). */
export const DETAILS_HEADING_ID = "details-heading";
/** Id of the first field of the form (the focus goes there after the changes are discarded). */
export const FIRST_FIELD_ID = "collection-title";
