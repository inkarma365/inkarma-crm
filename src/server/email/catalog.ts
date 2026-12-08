import { projectHref } from "@/domain/paths";
import type { Locale } from "@/i18n/locales";
import emailTeam from "@/i18n/messages/email-team";
import labels from "@/i18n/messages/labels";
import notifyEmail from "@/i18n/messages/notify-email";
import { tFor } from "@/i18n/translate";
import type { Settings } from "@/domain/defaults";
import { STATUS_LABELS, STATUSES, type Status } from "@/domain/status";
import { formatQuoteAmount } from "@/domain/quote-totals";
import { exampleReminderVars } from "@/server/renewal-reminders";
import { brandFromSettings, type BrandLogoImage } from "./brand";
import {
  BUTTON_PROPOSAL_QUOTE,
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

/** The uploaded logo in a preview: shown from its public URL (a preview has no inline attachment). */
export type LogoPreview = { image: BrandLogoImage; url: string };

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
  /** `locale`: the language of the operator, used by the team email (the customer emails stay Italian). */
  build(settings: Settings, ctx: { baseUrl: string; draft?: EmailDraft; logo?: LogoPreview; locale?: Locale }): ComposedEmail;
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
    link_progetto: `${baseUrl.replace(/\/+$/, "")}/s/esempio`,
    azienda: settings.company.name,
    importo: formatQuoteAmount(SAMPLE.amountCents, "azienda", settings.quote.vatRate),
    preventivo: SAMPLE.quote,
    stato: STATUS_LABELS[status],
    consegna: SAMPLE.delivery,
  };
}

const compose = (settings: Settings, parts: EmailParts, logo?: LogoPreview): ComposedEmail =>
  composeEmail(parts.subject, parts.content, { ...brandFromSettings(settings), ...(logo ? { logo: logo.image } : {}) }, logo ? { logoSrc: logo.url } : undefined);

const statusKind = (key: Status, label: string): EmailKind => ({
  key,
  label,
  audience: "cliente",
  editable: true,
  description: notifyEmail.it.kind.statusDescription,
  build(settings, { baseUrl, draft, logo }) {
    const saved = settings.templates[key];
    const tpl = { subject: draft?.subject ?? saved.subject, body: draft?.body ?? saved.body };
    return compose(settings, projectMessageEmail(tpl, sampleVars(settings, baseUrl, key), statusButtonLabel(key)), logo);
  },
});

export const EMAIL_KINDS: readonly EmailKind[] = [
  ...STATUSES.map((s) => statusKind(s.key, s.label)),
  {
    key: "quote",
    label: notifyEmail.it.kind.quote.label,
    audience: "cliente",
    editable: true,
    description: notifyEmail.it.kind.quote.description,
    build(settings, { baseUrl, draft, logo }) {
      const saved = settings.quoteTemplate;
      const tpl = { subject: draft?.subject ?? saved.subject, body: draft?.body ?? saved.body };
      return compose(settings, projectMessageEmail(
          tpl,
          // the quote email links to the quote page (sendQuote), not to the project page
          { ...sampleVars(settings, baseUrl, "proposta_inviata"), link: `${baseUrl.replace(/\/+$/, "")}/preventivo-esempio` },
          BUTTON_PROPOSAL_QUOTE,
        ), logo);
    },
  },
  {
    key: "receipt",
    label: notifyEmail.it.kind.receipt.label,
    audience: "cliente",
    editable: false,
    description: notifyEmail.it.kind.receipt.description,
    build: (settings, { baseUrl, logo }) => compose(settings, receiptEmail(sampleVars(settings, baseUrl, "brief")), logo),
  },
  {
    key: "sign",
    label: notifyEmail.it.kind.sign.label,
    audience: "cliente",
    editable: false,
    description: notifyEmail.it.kind.sign.description,
    build: (settings, { baseUrl, logo }) =>
      compose(settings, signLinkEmail(sampleVars(settings, baseUrl, "brief"), `${baseUrl.replace(/\/+$/, "")}/firma/esempio`, "16/12/2026"), logo),
  },
  {
    key: "share",
    label: notifyEmail.it.kind.share.label,
    audience: "cliente",
    editable: false,
    description: notifyEmail.it.kind.share.description,
    build: (settings, { baseUrl, logo }) =>
      compose(
        settings,
        shareEmail({
          sender: SAMPLE.colleague,
          company: settings.company.name,
          // i18n: customer-facing (sample of the customer email)
          title: "Bozze del sito", // i18n: customer-facing (sample of the customer email)
          message: "Ecco le bozze di cui abbiamo parlato: aspettiamo i Suoi commenti.", // i18n: customer-facing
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
        logo,
      ),
  },
  {
    key: "team",
    label: notifyEmail.it.kind.team.label,
    audience: "team",
    editable: false,
    description: notifyEmail.it.kind.team.description,
    build: (settings, { baseUrl, logo, locale = "it" }) => {
      const root = baseUrl.replace(/\/+$/, "");
      return compose(
        settings,
        teamNotificationEmail(
          { title: tFor(notifyEmail, locale)("sampleTeamTitle", { code: SAMPLE.code }), body: `${SAMPLE.project} · ${SAMPLE.customer}` },
          `${root}${projectHref("esempio")}`,
          tFor(emailTeam, locale)("footerWithProfile", { url: `${root}/profilo` }),
          locale,
        ),
        logo,
      );
    },
  },
  {
    key: "renewal",
    label: notifyEmail.it.kind.renewal.label,
    audience: "cliente",
    editable: true,
    description: notifyEmail.it.kind.renewal.description,
    build(settings, { draft, logo }) {
      const tpl = { subject: draft?.subject ?? settings.renewals.subject, body: draft?.body ?? settings.renewals.body };
      const vars = exampleReminderVars(settings.company.name, { instructions: settings.payments.instructions });
      return compose(settings, renewalEmail(tpl, vars), logo);
    },
  },
  {
    key: "overdue",
    label: "Sollecito di pagamento",
    audience: "cliente",
    editable: true,
    description: "Servizi scaduti e non ancora rinnovati.",
    build(settings, { draft, logo }) {
      const { overdueSubject, overdueBody } = settings.renewals;
      const tpl = { subject: draft?.subject ?? overdueSubject, body: draft?.body ?? overdueBody };
      const vars = exampleReminderVars(settings.company.name, { overdue: true, instructions: settings.payments.instructions });
      return compose(settings, renewalEmail(tpl, vars, { overdue: true }), logo);
    },
  },
];

export const EMAIL_KIND_KEYS = EMAIL_KINDS.map((k) => k.key) as [EmailKindKey, ...EmailKindKey[]];

/**
 * The kinds with their names and descriptions in the operator's language (Impostazioni ›
 * Messaggi). The Italian result is `EMAIL_KINDS` unchanged; `build` is shared.
 */
export function emailKindsFor(locale: Locale = "it"): readonly EmailKind[] {
  if (locale === "it") return EMAIL_KINDS;
  const t = tFor(notifyEmail, locale);
  const tl = tFor(labels, locale);
  return EMAIL_KINDS.map((k): EmailKind => {
    if (k.key === "quote" || k.key === "receipt" || k.key === "sign" || k.key === "share" || k.key === "team" || k.key === "renewal") {
      return { ...k, label: t(`kind.${k.key}.label`), description: t(`kind.${k.key}.description`) };
    }
    if (k.key === "overdue") return k; // Italian until translated
    return { ...k, label: tl(`status.${k.key}`), description: t("kind.statusDescription") };
  });
}

export function findEmailKind(key: string): EmailKind | undefined {
  return EMAIL_KINDS.find((k) => k.key === key);
}
