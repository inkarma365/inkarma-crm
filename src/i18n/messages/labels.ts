/**
 * Namespace `labels`: the operator-facing names of the domain values (statuses, roles, mail
 * categories, ticket states, services, …). The Italian side imports the domain maps, so the
 * source of truth stays in src/domain (and the emails and customer pages keep using it). The
 * Croatian side is written here, and `defineMessages` checks that every key is covered.
 *
 * Customer-facing maps (PROJECT_PHASES, *_CUSTOMER) are NOT here: the customer pages stay Italian.
 */
import { defineMessages } from "../define.ts";
import { EVENT_KIND_LABELS } from "@/domain/calendar";
import { PERIOD_LABELS, SERVICE_KIND_LABELS } from "@/domain/billing-period";
import { CATEGORY_COLOR_LABELS } from "@/domain/categories";
import { COPIES_LABELS } from "@/domain/documents";
import { STATUS_LABELS } from "@/domain/status";
import { ROLE_LABELS } from "@/domain/users";
import { COMPANY_LABELS } from "@/domain/settings-validation";
import {
  AI_RUN_KIND_LABELS,
  AUTO_DRAFT_LABELS,
  CATEGORY_LABELS as MAIL_CATEGORY_LABELS,
  DRAFT_KIND_LABELS,
  DRAFT_STATUS_LABELS,
  DRAFT_TONE_LABELS,
  MAIL_SECURITY_LABELS,
  NOTIFY_LEVEL_LABELS,
  PRIORITY_LABELS as MAIL_PRIORITY_LABELS,
  SKILL_MODE_LABELS,
  SPAM_ACTION_LABELS,
  SPECIAL_USE_LABELS,
  SUBSCRIPTION_STATUS_LABELS,
  UNSUBSCRIBE_METHOD_LABELS,
  type SuggestedAction,
} from "@/domain/mail/types";
import {
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_SENTIMENT_LABELS,
  TICKET_STATUS_LABELS,
} from "@/domain/tickets/types";
import { SHARE_STATUS_LABELS } from "@/components/files/format";
import {
  CATEGORY_LABELS as DOCUMENT_CATEGORY_LABELS,
  STATUS_LABELS as DOCUMENT_STATUS_LABELS,
} from "@/components/customer/document-labels";
import { STORAGE_LABELS } from "@/server/files/types";

/**
 * SUGGESTED_ACTIONS is an array in the domain with no exported label map. The labels below are
 * the ones the triage view shows (ACTIONS in src/components/mail/settings/triage-rows.ts, not
 * exported): copied here until that map is exported from the domain.
 */
const SUGGESTED_ACTION_LABELS = {
  rispondi: "Rispondere",
  leggi: "Leggere",
  archivia: "Archiviare",
  disiscriviti: "Disiscriversi",
  segnala_spam: "Segnalare come spam",
  nessuna: "Nessuna",
} satisfies Record<SuggestedAction, string>;

const it = {
  status: { ...STATUS_LABELS },
  role: { ...ROLE_LABELS },
  mail: {
    category: { ...MAIL_CATEGORY_LABELS },
    priority: { ...MAIL_PRIORITY_LABELS },
    draftKind: { ...DRAFT_KIND_LABELS },
    draftStatus: { ...DRAFT_STATUS_LABELS },
    draftTone: { ...DRAFT_TONE_LABELS },
    specialUse: { ...SPECIAL_USE_LABELS },
    security: { ...MAIL_SECURITY_LABELS },
    subscription: { ...SUBSCRIPTION_STATUS_LABELS },
    unsubscribe: { ...UNSUBSCRIBE_METHOD_LABELS },
    spamAction: { ...SPAM_ACTION_LABELS },
    skillMode: { ...SKILL_MODE_LABELS },
    autoDraft: { ...AUTO_DRAFT_LABELS },
    aiRunKind: { ...AI_RUN_KIND_LABELS },
    notifyLevel: { ...NOTIFY_LEVEL_LABELS },
    suggestedAction: { ...SUGGESTED_ACTION_LABELS },
  },
  color: { ...CATEGORY_COLOR_LABELS },
  tickets: {
    status: { ...TICKET_STATUS_LABELS },
    category: { ...TICKET_CATEGORY_LABELS },
    priority: { ...TICKET_PRIORITY_LABELS },
    sentiment: { ...TICKET_SENTIMENT_LABELS },
  },
  services: {
    kind: { ...SERVICE_KIND_LABELS },
    period: { ...PERIOD_LABELS },
  },
  events: { kind: { ...EVENT_KIND_LABELS } },
  shares: { status: { ...SHARE_STATUS_LABELS } },
  storage: { ...STORAGE_LABELS },
  company: { ...COMPANY_LABELS },
  copies: { ...COPIES_LABELS },
  documents: {
    category: { ...DOCUMENT_CATEGORY_LABELS },
    status: { ...DOCUMENT_STATUS_LABELS },
  },
} as const;

export default defineMessages("labels", it, {
  status: {
    brief: "Brief zaprimljen",
    analisi: "U analizi",
    proposta_inviata: "Prijedlog poslan",
    approvato: "Odobreno",
    rifiutato: "Odbijeno",
    in_sviluppo: "U izradi",
    in_revisione: "Na pregledu",
    online: "Online / isporučeno",
    chiuso: "Zatvoreno",
    annullato: "Otkazano",
  },
  role: {
    admin: "Administrator",
    user: "Operater",
  },
  mail: {
    category: {
      cliente: "Klijent",
      commerciale: "Komercijalno",
      amministrazione: "Administracija",
      fornitore: "Dobavljač",
      supporto: "Podrška",
      notifica: "Obavijest",
      newsletter: "Bilten",
      promozione: "Promocija",
      personale: "Osobno",
      spam: "Neželjena pošta",
      phishing: "Phishing",
      altro: "Ostalo",
    },
    priority: {
      0: "Nisko",
      1: "Uobičajeno",
      2: "Važno",
      3: "Hitno",
    },
    draftKind: {
      nuova: "Nova poruka",
      risposta: "Odgovor",
      risposta_tutti: "Odgovor svima",
      inoltro: "Prosljeđivanje",
    },
    draftStatus: {
      generazione: "Piše se",
      da_approvare: "Za odobrenje",
      bozza: "Skica",
      programmata: "Zakazano",
      in_invio: "Slanje u tijeku",
      inviata: "Poslano",
      errore: "Slanje nije uspjelo",
      scartata: "Odbačeno",
    },
    draftTone: {
      casella: "Kao u pretincu",
      formale: "Formalno",
      cordiale: "Srdačno",
      sintetico: "Sažeto",
    },
    specialUse: {
      inbox: "Pristigla pošta",
      sent: "Poslano",
      drafts: "Skice",
      junk: "Neželjena pošta",
      trash: "Smeće",
      archive: "Arhiva",
      altro: "Druga mapa",
    },
    security: {
      tls: "SSL/TLS",
      starttls: "STARTTLS",
    },
    subscription: {
      attiva: "Aktivna",
      in_corso: "Odjava poslana",
      disiscritta: "Odjavljena",
      da_confermare: "Za potvrdu",
      bloccata: "Blokirana",
      tenuta: "Zadržana",
      errore: "Nije uspjela",
    },
    unsubscribe: {
      one_click: "Jedan klik",
      mailto: "E-mailom",
      link: "Na web stranici",
    },
    spamAction: {
      etichetta: "Samo označi",
      sposta: "Premjesti u neželjenu poštu",
    },
    skillMode: {
      sempre: "Uvijek",
      su_richiesta: "Prema potrebi",
    },
    autoDraft: {
      mai: "Nikad",
      importanti: "Samo za važne e-mailove",
      da_rispondere: "Za sve koje traže odgovor",
    },
    aiRunKind: {
      smistamento: "Razvrstavanje",
      bozza: "Skica",
      revisione: "Pregled",
      prova: "Test",
    },
    notifyLevel: {
      nessuna: "Bez obavijesti",
      urgenti: "Samo hitne",
      importanti: "Važne i hitne",
      tutte: "Svi e-mailovi",
    },
    suggestedAction: {
      rispondi: "Odgovoriti",
      leggi: "Pročitati",
      archivia: "Arhivirati",
      disiscriviti: "Odjaviti pretplatu",
      segnala_spam: "Prijaviti kao neželjenu poštu",
      nessuna: "Nijedna",
    },
  },
  color: {
    blu: "Plava",
    viola: "Ljubičasta",
    verde: "Zelena",
    arancio: "Narančasta",
    rosa: "Ružičasta",
    ciano: "Tirkizna",
    ambra: "Jantarna",
    grigio: "Siva",
  },
  tickets: {
    status: {
      da_confermare: "Za potvrdu",
      nuovo: "Novo",
      in_lavorazione: "U obradi",
      in_attesa_cliente: "Čeka klijenta",
      risolto: "Riješeno",
      chiuso: "Zatvoreno",
      spam: "Neželjena pošta",
    },
    category: {
      sito: "Web stranica",
      email: "E-mail",
      dominio_hosting: "Domena i hosting",
      modifiche: "Izmjene",
      amministrazione: "Administracija",
      commerciale: "Komercijalno",
      altro: "Ostalo",
    },
    priority: {
      0: "Nisko",
      1: "Uobičajeno",
      2: "Visoko",
      3: "Hitno",
    },
    sentiment: {
      positivo: "Pozitivno",
      neutro: "Neutralno",
      negativo: "Negativno",
      arrabbiato: "Ljutito",
    },
  },
  services: {
    kind: {
      hosting: "Web hosting",
      email: "E-mail pretinci",
      spazio_aggiuntivo: "Dodatni prostor",
      ssl: "SSL certifikat",
      backup: "Sigurnosna kopija",
      manutenzione: "Održavanje",
      seo: "SEO",
      marketing: "Marketing",
      licenza: "Licenca softvera",
      altro: "Ostalo",
    },
    period: {
      mensile: "Mjesečno",
      bimestrale: "Dvomjesečno",
      trimestrale: "Tromjesečno",
      semestrale: "Polugodišnje",
      annuale: "Godišnje",
      biennale: "Dvogodišnje",
      triennale: "Trogodišnje",
    },
  },
  events: {
    kind: {
      consegna: "Isporuka",
      appuntamento: "Termin",
      scadenza: "Rok",
      promemoria: "Podsjetnik",
    },
  },
  shares: {
    status: {
      attivo: "Aktivno",
      scaduto: "Isteklo",
      revocato: "Opozvano",
      file_eliminati: "Datoteke izbrisane",
    },
  },
  storage: {
    locale: "Disk poslužitelja",
    hetzner: "Hetzner Storage Box",
  },
  company: {
    name: "Trgovački naziv",
    legalName: "Naziv tvrtke",
    vat: "PDV broj (P. IVA)",
    rea: "REA",
    address: "Sjedište",
    phone: "Telefon",
    email: "E-mail",
    pec: "PEC",
    website: "Web stranica",
    privacyUrl: "Pravilnik o privatnosti (poveznica)",
  },
  copies: {
    entrambe: "Obje",
    cliente: "Klijent",
    laboratorio: "Tvrtka",
  },
  documents: {
    category: {
      preventivo: "Ponuda",
      contratto: "Ugovor",
      offerta: "Ponuda",
      fattura: "Račun",
      altro: "Ostalo",
    },
    status: {
      bozza: "Skica",
      inviato: "Poslano",
      accettato: "Prihvaćeno",
      rifiutato: "Odbijeno",
    },
  },
});
