import { z } from "zod";

// Italian default messages for every zod schema (user-facing validation).
// Imported for its side effect by the server schema modules. Croatian is produced afterwards
// from the issues (localizeZodIssue), so schemas keep a single, Italian, source of truth.
z.config(z.locales.it());

export { z };
export { vmsg } from "@/i18n/zod";
