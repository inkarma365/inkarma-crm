/** Limits of the personal "Note" (shared by the server checks and the editor fields). */
export const NOTE_TITLE_MAX = 120;
export const NOTE_BODY_MAX = 50_000;
/** Per account: well above any real use, it only stops a runaway client from filling the database. */
export const NOTES_PER_USER_MAX = 2000;
