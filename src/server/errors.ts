import { ZodError } from "zod";

/** A business error whose (Italian) message can be shown to the user as-is. */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}

/** A business-rule failure tied to one input field (`null` = whole form). Message in Italian. */
export class IntakeFieldError extends Error {
  field: string | null;
  constructor(field: string | null, message: string) {
    super(message);
    this.name = "IntakeFieldError";
    this.field = field;
  }
}

const GENERIC = "Operazione non riuscita. Riprova tra poco.";

/** Message for the UI: user errors verbatim, validation issues by first message, anything else generic (and logged). */
export function userMessage(e: unknown, context: string): string {
  if (e instanceof UserError) return e.message;
  if (e instanceof ZodError) return e.issues[0]?.message ?? GENERIC;
  console.error(`[${context}]`, e);
  return GENERIC;
}
