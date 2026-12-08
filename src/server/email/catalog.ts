import { projectHref } from "@/domain/paths";
import type { Settings } from "@/domain/defaults";
import { STATUS_LABELS, STATUSES, type Status } from "@/domain/status";
import { formatEuro } from "@/lib/format";
import { exampleReminderVars } from "@/server/renewal-reminders";
import { brandFromSettings } from "./brand";
import {
  projectMessageEmail,
  receiptEmail,
  renewalEmail,
  shareEmail,
  signLinkEmail,
  statusButtonLabel,
  teamNotificationEmail,
  type EmailParts,
} from "./content";
import { composeEmail, type ComposedEmail } from "./send";

/**
 * The emails of the CRM, for the preview and the test send in Impostazioni › Messaggi and
 * Rinnovi. Each kind builds the same content the real sender builds, from sample data.
 */

export type EmailKindKey = Status | "quote" | "receipt" | "sign" | "share" | "team" | "renewal" | "overdue";

/** Unsaved text being edited by the admin: replaces the saved subject/body of an editable kind. */
export type EmailDraft = { subject?: string; body?: string };

export type EmailKind = {
  key: EmailKindKey;
  label: string;
  /** Who receives it. */
  audience: "cliente" | "team";
  /** True when the texts are edited in Impostazioni (status templates, proposal, renewals). */
  editable: boolean;
  description: string;
  build(settings: Settings, ctx: { baseUrl: string; draft?: EmailDraft }): ComposedEmail;
};

/** Sample project used by every preview. */
export const SAMPLE = {
  customer: "Mario Rossi",
  project: "Nuovo sito Rossi Arredamenti",
  code: "WEB-2026-0001",
  type: "Sito vetrina",
  line: "Siti ed e-commerce",
  amountCents: 240_000,
  quote: "Sito vetrina di 5 pagine con modulo contatti, SEO di base e formazione all'uso.",
  delivery: "24 gennaio 2027",
  colleague: "Giulia Bianchi",
} as const;

export function sampleVars(settings: Settings, baseUrl: string, status: Status): Record<string, string> {
  return {
    cliente: SAMPLE.customer,
    codice: SAMPLE.code,
    progetto: SAMPLE.project,
    tipo: SAMPLE.type,
    linea: SAMPLE.line,
    link: `${baseUrl.replace(/\/+$/, "")}/s/esempio`,
    azienda: settings.company.name,
    importo: formatEuro(SAMPLE.amountCents),
    preventivo: SAMPLE.quote,
    stato: STATUS_LABELS[status],
    consegna: SAMPLE.delivery,
  };
}

const compose = (settings: Settings, parts: EmailParts): ComposedEmail =>
  composeEmail(parts.subject, parts.content, brandFromSettings(settings));

const statusKind = (key: Status, label: string): EmailKind => ({
  key,
  label,
  audience: "cliente",
  editable: true,
  description: "Inviata al cliente quando il progetto passa a questo stato.",
  build(settings, { baseUrl, draft }) {
    const saved = settings.templates[key];
    const tpl = { subject: draft?.subject ?? saved.subject, body: draft?.body ?? saved.body };
    return compose(settings, projectMessageEmail(tpl, sampleVars(settings, baseUrl, key), statusButtonLabel(key)));
  },
});

export const EMAIL_KINDS: readonly EmailKind[] = [
  ...STATUSES.map((s) => statusKind(s.key, s.label)),
  {
    key: "quote",
    label: "Proposta",
    audience: "cliente",
    editable: true,
    description: "Inviata con «Invia preventivo»: importo, dettaglio e pulsante per approvare.",
    build(settings, { baseUrl, draft }) {
      const saved = settings.quoteTemplate;
      const tpl = { subject: draft?.subject ?? saved.subject, body: draft?.body ?? saved.body };
      return compose(settings, projectMessageEmail(tpl, sampleVars(settings, baseUrl, "proposta_inviata"), statusButtonLabel("proposta_inviata")));
    },
  },
  {
    key: "receipt",
    label: "Scheda progetto",
    audience: "cliente",
    editable: false,
    description: "La scheda del progetto in PDF (allegata) con il link per seguirlo.",
    build: (settings, { baseUrl }) => compose(settings, receiptEmail(sampleVars(settings, baseUrl, "brief"))),
  },
  {
    key: "sign",
    label: "Link per la firma",
    audience: "cliente",
    editable: false,
    description: "Invita il cliente a firmare la scheda progetto online (scheda allegata).",
    build: (settings, { baseUrl }) =>
      compose(settings, signLinkEmail(sampleVars(settings, baseUrl, "brief"), `${baseUrl.replace(/\/+$/, "")}/firma/esempio`, "16/12/2026")),
  },
  {
    key: "share",
    label: "File condivisi",
    audience: "cliente",
    editable: false,
    description: "Inviata a chi riceve un link con dei file dalla sezione File.",
    build: (settings, { baseUrl }) =>
      compose(
        settings,
        shareEmail({
          sender: SAMPLE.colleague,
          company: settings.company.name,
          title: "Bozze del sito",
          message: "Ecco le bozze di cui abbiamo parlato: aspettiamo i Suoi commenti.",
          summary: {
            files: [
              { name: "Home-bozza.pdf", size: 1_843_200 },
              { name: "Logo-vettoriale.svg", size: 24_576 },
            ],
            count: 2,
            totalBytes: 1_867_776,
            truncated: false,
          },
          expiresAt: new Date("2026-12-31T11:00:00Z"),
          hasPassword: true,
          url: `${baseUrl.replace(/\/+$/, "")}/t/esempio`,
        }),
      ),
  },
  {
    key: "team",
    label: "Notifica al team",
    audience: "team",
    editable: false,
    description: "Email di avviso ai colleghi (nuovo progetto assegnato, scadenze…), se l'hanno attivata nel profilo.",
    build: (settings, { baseUrl }) => {
      const root = baseUrl.replace(/\/+$/, "");
      return compose(
        settings,
        teamNotificationEmail(
          { title: `Nuovo progetto ${SAMPLE.code}`, body: `${SAMPLE.project} · ${SAMPLE.customer}` },
          `${root}${projectHref("esempio")}`,
          `Notifica automatica del CRM inKarma. Puoi disattivare le email dal tuo profilo: ${root}/profilo`,
        ),
      );
    },
  },
  {
    key: "renewal",
    label: "Promemoria di rinnovo",
    audience: "cliente",
    editable: true,
    description: "Servizi e domini in scadenza, con totale e IVA.",
    build(settings, { draft }) {
      const tpl = { subject: draft?.subject ?? settings.renewals.subject, body: draft?.body ?? settings.renewals.body };
      const vars = exampleReminderVars(settings.company.name, { instructions: settings.payments.instructions });
      return compose(settings, renewalEmail(tpl, vars));
    },
  },
  {
    key: "overdue",
    label: "Sollecito di pagamento",
    audience: "cliente",
    editable: true,
    description: "Servizi scaduti e non ancora rinnovati.",
    build(settings, { draft }) {
      const { overdueSubject, overdueBody } = settings.renewals;
      const tpl = { subject: draft?.subject ?? overdueSubject, body: draft?.body ?? overdueBody };
      const vars = exampleReminderVars(settings.company.name, { overdue: true, instructions: settings.payments.instructions });
      return compose(settings, renewalEmail(tpl, vars, { overdue: true }));
    },
  },
];

export const EMAIL_KIND_KEYS = EMAIL_KINDS.map((k) => k.key) as [EmailKindKey, ...EmailKindKey[]];

export function findEmailKind(key: string): EmailKind | undefined {
  return EMAIL_KINDS.find((k) => k.key === key);
}
