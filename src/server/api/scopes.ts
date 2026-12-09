/** Scopes of an API key (docs/api/DESIGN.md §4). The effective permission is scopes ∩ what the service account may do. */

export type ApiScopeDef = { scope: string; description: string; highRisk: boolean };

const def = (scope: string, description: string, highRisk = false): ApiScopeDef => ({ scope, description, highRisk });

export const API_SCOPES = [
  def("catalog:read", "Categorie, servizi di catalogo e utenti assegnabili (solo id e nome)"),
  def("customers:read", "Clienti: elenco e dettaglio, con i campi di contatto"),
  def("customers:write", "Crea e modifica i clienti, esclusi i campi di contatto e privacy"),
  def("customers:contact", "Modifica email, telefono, PEC, indirizzo e consensi privacy (cambia i destinatari)", true),
  def("customers:documents", "Elenco e download dei documenti del cliente"),
  def("services:read", "Servizi del cliente e scadenze: lettura"),
  def("services:write", "Servizi del cliente: rinnovo, annullo, riattivazione"),
  def("jobs:read", "Progetti: elenco e dettaglio"),
  def("jobs:write", "Progetti: crea, modifica, note, stato non terminale, assegnatari, foto"),
  def("jobs:close", "Stati terminali dei progetti (chiude il progetto ed elimina gli eventi collegati)", true),
  def("jobs:notify", "Propone l'invio di preventivo, ricevuta o notifica di stato (serve l'approvazione di una persona)", true),
  def("tasks:read", "Attività: lettura"),
  def("tasks:write", "Attività: crea, modifica, completa, riapri"),
  def("calendar:read", "Calendario: lettura degli eventi"),
  def("calendar:write", "Calendario: crea e modifica eventi"),
  def("domains:read", "Domini: lettura"),
  def("domains:write", "Domini: modifica, aggiornamento WHOIS, verifica uptime"),
  def("files:read", "Archivio file: elenco e download"),
  def("files:write", "Archivio file: upload, cartelle, rinomina, sposta (niente sovrascrittura)"),
  def("files:share", "Propone una condivisione pubblica (serve l'approvazione di una persona)", true),
  def("mail:read", "Posta: caselle accessibili, messaggi, corpi, allegati e contesto cliente", true),
  def("mail:triage", "Posta: letto/non letto, stella, archivia, sposta, spam, posticipa, smistamento"),
  def("mail:draft", "Posta: crea, modifica e scarta le proprie bozze"),
  def("mail:ai", "Posta: generazione AI di una bozza (costosa, con tetto giornaliero di token)", true),
] as const satisfies readonly ApiScopeDef[];

export type ApiScope = (typeof API_SCOPES)[number]["scope"];

const SCOPE_SET: ReadonlySet<string> = new Set(API_SCOPES.map((s) => s.scope));

export function isApiScope(s: unknown): s is ApiScope {
  return typeof s === "string" && SCOPE_SET.has(s);
}

/** All of the listed scopes, or (`anyOf`) at least one of them. */
export type ScopeRequirement = readonly ApiScope[] | { anyOf: readonly ApiScope[] };

const READ_ONLY: ApiScope[] = API_SCOPES.map((s) => s.scope).filter((s) => s.endsWith(":read") && s !== "mail:read");

/** Immutable presets of the admin UI (not scopes themselves). "Personalizzato" is any other selection. */
export const PRESETS = {
  // i18n: data (preset names: translated in the apiSettings catalog)
  readOnly: { label: "Sola lettura", scopes: READ_ONLY as readonly ApiScope[] },
  operational: {
    // i18n: data (preset names: translated in the apiSettings catalog)
    label: "Operativo",
    scopes: [
      ...READ_ONLY,
      "customers:write",
      "services:write",
      "jobs:write",
      "tasks:write",
      "calendar:write",
      "domains:write",
    ] as readonly ApiScope[],
  },
} as const;

/** Scopes of `required` that `granted` lacks. For `anyOf`: empty when one is granted, else the whole list. */
export function missingScopes(granted: readonly string[], required: ScopeRequirement): ApiScope[] {
  const have = new Set(granted);
  if ("anyOf" in required) {
    return required.anyOf.length === 0 || required.anyOf.some((s) => have.has(s)) ? [] : [...required.anyOf];
  }
  return required.filter((s) => !have.has(s));
}

export function hasScopes(granted: readonly string[], required: ScopeRequirement): boolean {
  return missingScopes(granted, required).length === 0;
}

/** Prompt-injection risk: a key that reads mail and can also reach third parties or change contacts. */
export function needsSeparationWarning(scopes: readonly string[]): boolean {
  return scopes.includes("mail:read") && ["jobs:notify", "files:share", "customers:contact"].some((s) => scopes.includes(s));
}
