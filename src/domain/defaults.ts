import { CONDITIONS_MKT, CONDITIONS_WEB } from "./default-conditions";
import { DEFAULT_QUOTE_TEMPLATE, DEFAULT_TEMPLATES, SIGN } from "./default-templates";
import type { PaymentMethod } from "./payment";
import type { Status } from "./status";

export type StatusTemplate = {
  emailEnabled: boolean;
  subject: string;
  body: string;
  whatsapp: string;
};

export type Settings = {
  company: {
    name: string;
    legalName: string;
    vat: string;
    rea: string;
    address: string;
    phone: string;
    email: string;
    pec: string;
    website: string;
  };
  /** Conditions per work line; `{{ragioneSociale}}` is filled in when they are shown or signed. */
  conditions: { web: string; mkt: string };
  templates: Record<Status, StatusTemplate>;
  quoteTemplate: { subject: string; body: string };
  staleDays: number;
  /** Renewal reminder emails to customers (server/renewal-reminders.ts). */
  renewals: RenewalSettings;
  /** «{{pagamento}}» of the renewal emails: how to pay, per payment method. */
  payments: { instructions: Partial<Record<PaymentMethod, string>> };
  /** Uptime monitor alerts to the team (server/uptime.ts). */
  monitoring: MonitoringSettings;
  /** Server health page and alerts (server/health.ts). */
  health: HealthSettings;
};

export type RenewalSettings = {
  enabled: boolean;
  /** Reminder stages, days before the due date (e.g. [30] or [30, 7]); one email per stage. */
  leadDays: number[];
  /** Stage used instead for services billed more often than quarterly (see effectiveLeadDays). */
  shortPeriodLeadDays: number;
  /** Rome hour (0–23) from which the day's reminders are sent. */
  sendHour: number;
  /** Also send a copy (Bcc) to the company email (`company.email`). */
  bccCompany: boolean;
  /** Placeholders: {{cliente}} {{azienda}} {{scadenza}} {{giorni}} {{elenco}} {{totale}} {{pagamento}}. */
  subject: string;
  body: string;
  /** Reminders («solleciti») for services past their due date and not renewed. */
  overdueEnabled: boolean;
  /**
   * Rome day the solleciti were last switched on (set by saveRenewalsForm): only services due from
   * that day get one, so switching them on never emails about old expiries. null = none.
   */
  overdueFrom: string | null;
  /** Days AFTER the due date at which a sollecito is sent. */
  overdueDays: number[];
  /** Same placeholders; here {{giorni}} counts the days since the due date. */
  overdueSubject: string;
  overdueBody: string;
};

export type MonitoringSettings = {
  /** Users alerted when a site goes down / comes back; empty = every administrator. */
  alertUserIds: string[];
  /** Consecutive failed checks (5 minutes apart) before the alert. */
  downAfterFailures: number;
  alertOnRecovery: boolean;
};

/** One check of a monitored server. `id` is stable (history is stored under it) and unique per target. */
export type HealthCheckConfig =
  | { id: string; kind: "https"; path: string; expectStatus?: number }
  | { id: string; kind: "tcp"; port: number; tls: boolean; label: string }
  | { id: string; kind: "dns" };

export type HealthTarget = {
  id: string;
  /** Shown publicly on /health, e.g. «Posta». */
  label: string;
  /** Hostname or IP literal, nothing else (no scheme, port or path). */
  host: string;
  checks: HealthCheckConfig[];
};

export type HealthSettings = {
  /** Servers to watch; configured at runtime by an administrator (never in the repository). */
  targets: HealthTarget[];
  /** Minutes between two rounds of checks. */
  checkEveryMinutes: number;
  /** Consecutive rounds with every check failing before a server counts as down (and alerts). */
  downAfterFailures: number;
  /** Users alerted; empty = every administrator. */
  alertUserIds: string[];
  alertOnRecovery: boolean;
};

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Record<string, unknown> ? DeepPartial<T[K]> : T[K];
};

export const DEFAULT_SETTINGS: Settings = {
  company: {
    name: "inKarma",
    legalName: "inKarma",
    vat: "02211980384",
    rea: "FE-263912",
    address: "Corso della Giovecca 47/4, 44121 Ferrara (FE)",
    phone: "+39 351 335 7923",
    email: "",
    pec: "francescocarta.fe@pec.it",
    website: "https://inkarma.it",
  },
  conditions: { web: CONDITIONS_WEB, mkt: CONDITIONS_MKT },
  templates: DEFAULT_TEMPLATES,
  quoteTemplate: DEFAULT_QUOTE_TEMPLATE,
  staleDays: 7,
  renewals: {
    enabled: true,
    leadDays: [30],
    shortPeriodLeadDays: 7,
    sendHour: 9,
    bccCompany: true,
    subject: "Rinnovo servizi in scadenza il {{scadenza}} — {{azienda}}",
    body:
      "Gentile {{cliente}},\n\nLe ricordiamo che il {{scadenza}} (tra {{giorni}} giorni) scadono i seguenti servizi:\n\n{{elenco}}\n\nTotale: {{totale}} + IVA\n\n{{pagamento}}\n\nPer evitare interruzioni La preghiamo di provvedere al rinnovo entro la scadenza. Per qualsiasi dubbio, o per modificare i servizi, risponda pure a questa email o ci chiami: siamo a disposizione.\n\nSe ha già provveduto, può ignorare questo messaggio." +
      SIGN,
    overdueEnabled: false,
    overdueFrom: null,
    overdueDays: [3, 15],
    overdueSubject: "Promemoria: servizi scaduti il {{scadenza}} — {{azienda}}",
    overdueBody:
      "Gentile {{cliente}},\n\nci risulta che il {{scadenza}} siano scaduti i seguenti servizi, per i quali non abbiamo ancora registrato il rinnovo:\n\n{{elenco}}\n\nTotale: {{totale}} + IVA\n\n{{pagamento}}\n\nPer evitare interruzioni La preghiamo di provvedere appena possibile. Se ha già pagato, o se preferisce non rinnovare, risponda a questa email: sistemiamo subito." +
      SIGN,
  },
  payments: { instructions: {} },
  monitoring: {
    alertUserIds: [],
    downAfterFailures: 2,
    alertOnRecovery: true,
  },
  health: {
    targets: [],
    checkEveryMinutes: 2,
    downAfterFailures: 2,
    alertUserIds: [],
    alertOnRecovery: true,
  },
};
