import { UserError } from "@/server/errors";

const messages = {
  not_found: "Dominio non registrato: risulta libero",
  rate_limited: "Troppe richieste al registro: nuovo tentativo più tardi",
  timeout: "Il registro non risponde (timeout)",
  unsupported: "TLD non supportato per la ricerca automatica: inserisci la scadenza a mano",
  network: "Impossibile contattare il registro",
  parse: "Il registro ha restituito una risposta non riconosciuta",
  disabled: "Ricerca WHOIS disattivata",
  invalid: "Nome di dominio non valido",
} as const;

export class LookupError extends UserError {
  constructor(public readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "LookupError";
  }
}

export function asLookupError(error: unknown): LookupError {
  if (error instanceof LookupError) return error;
  if (error instanceof Error && (["TimeoutError", "AbortError"].includes(error.name) ||
    ("code" in error && error.code === "ETIMEDOUT"))) {
    return new LookupError("timeout");
  }
  return new LookupError("network");
}
