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
  conditions: { rd: string; re: string };
  templates: Record<Status, StatusTemplate>;
  quoteTemplate: { subject: string; body: string };
  staleDays: number;
  custodyDays: number;
  workCopyDays: number;
};

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Record<string, unknown> ? DeepPartial<T[K]> : T[K];
};

const BOZZA = "BOZZA — testo da far verificare a un legale";

const PRIVACY = `Trattamento dei dati personali. Ai sensi del Regolamento (UE) 2016/679 (GDPR), il titolare del trattamento è Dataflow di Carta Francesco. I dati del Cliente sono trattati solo per eseguire il servizio richiesto e gli adempimenti di legge; per compilare e verificare gli indirizzi il testo digitato è trasmesso a Google (Google Maps Platform). Per esercitare i propri diritti o chiedere informazioni il Cliente può scrivere a info@data-flow.pro.`;

const FORO = `Foro competente. Per ogni controversia, se il Cliente è un consumatore, è competente il giudice del luogo di residenza o domicilio del Cliente; se il Cliente è un professionista, è competente in via esclusiva il Foro di Ferrara.`;

const CONDITIONS_RD = `${BOZZA}

CONDIZIONI DI SERVIZIO — RECUPERO DATI

1. Esito dell'intervento. Il recupero dei dati dipende dallo stato del supporto e dal tipo di guasto: l'esito non può essere garantito prima dell'analisi del supporto.

2. Diagnosi e preventivo. Dopo la diagnosi Dataflow invia al Cliente un preventivo scritto. Nessun intervento a pagamento viene avviato senza la sua approvazione esplicita.

3. Rischio sul supporto. Il Cliente è informato che, per la natura stessa dell'intervento, il supporto può subire ulteriori danni durante le operazioni di recupero, fino alla perdita di dati residui. Dataflow opera con la massima cura e con procedure professionali.

4. Riservatezza. I dati contenuti nel supporto sono trattati con la massima riservatezza e utilizzati solo per eseguire il recupero. Non vengono visionati oltre quanto necessario né comunicati a terzi.

5. Consegna dei dati. I dati recuperati sono consegnati su un supporto indicato o fornito dal Cliente. Il supporto originale viene riconsegnato insieme ai dati.

6. Copia di lavoro. La copia di lavoro dei dati conservata presso Dataflow viene cancellata in modo sicuro dopo {{workCopyDays}} giorni dalla riconsegna.

7. Custodia e ritiro. Una volta comunicata la conclusione della pratica, il Cliente è tenuto a ritirare il materiale entro {{custodyDays}} giorni. Trascorso tale termine Dataflow può addebitare gli oneri di custodia e, dopo un ulteriore sollecito scritto, procedere allo smaltimento del materiale.

8. ${FORO}

9. ${PRIVACY}`;

const CONDITIONS_RE = `${BOZZA}

CONDIZIONI DI SERVIZIO — RIPARAZIONE ELETTRONICA

1. Esito dell'intervento. La riparazione dipende dal tipo di guasto: l'esito non può essere garantito prima della diagnosi.

2. Diagnosi e preventivo. Dopo la diagnosi Dataflow invia al Cliente un preventivo scritto. Nessuna riparazione a pagamento viene avviata senza la sua approvazione esplicita.

3. Rischio sul dispositivo. Il Cliente è informato che, durante le operazioni di diagnosi e riparazione, il dispositivo può subire ulteriori danni o non tornare a funzionare.

4. Dati presenti nel dispositivo. Dataflow non offre alcuna garanzia sui dati presenti nel dispositivo, che possono andare persi durante l'intervento. Il Cliente è tenuto a effettuare una copia di sicurezza prima della consegna, ove possibile. I dati sono trattati con riservatezza e solo per eseguire il servizio.

5. Ricambi. Salvo diverso accordo scritto, i ricambi sostituiti sono di qualità adeguata al dispositivo e il loro costo è indicato nel preventivo. I componenti sostituiti possono essere restituiti al Cliente su richiesta.

6. Garanzia sull'intervento. L'intervento eseguito è coperto da garanzia limitata alla lavorazione e ai ricambi installati, per la durata comunicata al momento della riconsegna. La garanzia non copre nuovi guasti non collegati all'intervento, danni da liquidi, urti o uso improprio.

7. Custodia e ritiro. Una volta comunicata la conclusione della pratica, il Cliente è tenuto a ritirare il dispositivo entro {{custodyDays}} giorni. Trascorso tale termine Dataflow può addebitare gli oneri di custodia e, dopo un ulteriore sollecito scritto, procedere allo smaltimento.

8. ${FORO}

9. ${PRIVACY}`;

const SIGN = "\n\nUn cordiale saluto,\n{{azienda}}";

function tpl(
  emailEnabled: boolean,
  subject: string,
  body: string,
  whatsapp: string,
): StatusTemplate {
  return { emailEnabled, subject, body: `Gentile {{cliente}},\n\n${body}${SIGN}`, whatsapp };
}

const TEMPLATES: Record<Status, StatusTemplate> = {
  preso_in_carico: tpl(
    true,
    "Abbiamo preso in carico il suo {{dispositivo}} — pratica {{codice}}",
    "abbiamo preso in carico il suo {{dispositivo}} (pratica {{codice}}). Ora procederemo con l'analisi tecnica e la terremo aggiornata a ogni passaggio.\n\nPuò seguire lo stato della pratica in qualsiasi momento qui: {{link}}",
    "Buongiorno {{cliente}}, abbiamo preso in carico il suo {{dispositivo}} (pratica {{codice}}). Può seguire lo stato qui: {{link}} — {{azienda}}",
  ),
  in_diagnosi: tpl(
    true,
    "Il suo {{dispositivo}} è in diagnosi — pratica {{codice}}",
    "il suo {{dispositivo}} (pratica {{codice}}) è ora in diagnosi. Al termine riceverà un preventivo scritto: non procederemo con alcun intervento senza la sua approvazione.\n\nStato della pratica: {{link}}",
    "Buongiorno {{cliente}}, il suo {{dispositivo}} (pratica {{codice}}) è in diagnosi. A breve riceverà un preventivo scritto. Stato: {{link}} — {{azienda}}",
  ),
  preventivo_inviato: tpl(
    true,
    "Preventivo per il suo {{dispositivo}} — pratica {{codice}}",
    "abbiamo completato la diagnosi del suo {{dispositivo}} (pratica {{codice}}) e preparato il preventivo: {{importo}}.\n\nPuò consultare il dettaglio e approvare o rifiutare direttamente da qui: {{link}}\n\nNon procederemo con l'intervento fino alla sua risposta. Per qualsiasi dubbio siamo a disposizione.",
    "Buongiorno {{cliente}}, il preventivo per il suo {{dispositivo}} (pratica {{codice}}) è di {{importo}}. Può approvarlo o rifiutarlo qui: {{link}} — {{azienda}}",
  ),
  approvato: tpl(
    false,
    "Preventivo approvato — pratica {{codice}}",
    "abbiamo registrato l'approvazione del preventivo ({{importo}}) per il suo {{dispositivo}} (pratica {{codice}}). Avvieremo l'intervento a breve.\n\nStato della pratica: {{link}}",
    "Buongiorno {{cliente}}, abbiamo registrato l'approvazione del preventivo per il suo {{dispositivo}} (pratica {{codice}}). Avviamo l'intervento. Stato: {{link}} — {{azienda}}",
  ),
  rifiutato: tpl(
    false,
    "Preventivo rifiutato — pratica {{codice}}",
    "abbiamo registrato il rifiuto del preventivo per il suo {{dispositivo}} (pratica {{codice}}). Non eseguiremo alcun intervento e prepareremo la restituzione.\n\nStato della pratica: {{link}}",
    "Buongiorno {{cliente}}, abbiamo registrato il rifiuto del preventivo per il suo {{dispositivo}} (pratica {{codice}}). Prepariamo la restituzione. Stato: {{link}} — {{azienda}}",
  ),
  in_lavorazione: tpl(
    true,
    "Intervento in corso sul suo {{dispositivo}} — pratica {{codice}}",
    "il suo {{dispositivo}} (pratica {{codice}}) è ora in lavorazione. La avviseremo non appena l'intervento sarà concluso.\n\nStato della pratica: {{link}}",
    "Buongiorno {{cliente}}, il suo {{dispositivo}} (pratica {{codice}}) è in lavorazione. La avvisiamo appena pronto. Stato: {{link}} — {{azienda}}",
  ),
  pronto: tpl(
    true,
    "Il suo {{dispositivo}} è pronto — pratica {{codice}}",
    "il suo {{dispositivo}} (pratica {{codice}}) è pronto. Può ritirarlo presso la nostra sede oppure concordare con noi la spedizione.\n\nStato della pratica: {{link}}",
    "Buongiorno {{cliente}}, il suo {{dispositivo}} (pratica {{codice}}) è pronto per il ritiro o la spedizione. Ci contatti per accordarci. Stato: {{link}} — {{azienda}}",
  ),
  riconsegnato: tpl(
    true,
    "Riconsegna completata — pratica {{codice}}",
    "confermiamo la riconsegna del suo {{dispositivo}} (pratica {{codice}}). La ringraziamo per la fiducia: per qualsiasi necessità siamo a sua disposizione.\n\nRiepilogo della pratica: {{link}}",
    "Buongiorno {{cliente}}, confermiamo la riconsegna del suo {{dispositivo}} (pratica {{codice}}). Grazie per la fiducia! — {{azienda}}",
  ),
  annullato: tpl(
    true,
    "Pratica annullata — {{codice}}",
    "la pratica {{codice}} relativa al suo {{dispositivo}} è stata annullata. Se desidera chiarimenti o ritiene si tratti di un errore, ci contatti pure.\n\nStato della pratica: {{link}}",
    "Buongiorno {{cliente}}, la pratica {{codice}} per il suo {{dispositivo}} è stata annullata. Per chiarimenti ci contatti pure. — {{azienda}}",
  ),
};

export const DEFAULT_SETTINGS: Settings = {
  company: {
    name: "Dataflow",
    legalName: "Dataflow di Carta Francesco",
    vat: "02211980384",
    rea: "FE-263912",
    address: "Corso della Giovecca 47/4, 44121 Ferrara (FE)",
    phone: "+39 351 335 7923",
    email: "info@data-flow.pro",
    pec: "francescocarta.fe@pec.it",
    website: "https://data-flow.pro",
  },
  conditions: { rd: CONDITIONS_RD, re: CONDITIONS_RE },
  templates: TEMPLATES,
  quoteTemplate: {
    subject: "Preventivo pratica {{codice}} — {{azienda}}",
    body: "Gentile {{cliente}},\n\nil preventivo per il suo {{dispositivo}} (pratica {{codice}}) è di {{importo}}.\n\nDettaglio dell'intervento:\n{{preventivo}}\n\nPuò approvarlo o rifiutarlo da questo link: {{link}}\n\nNon procederemo con l'intervento senza la sua approvazione. Per qualsiasi chiarimento siamo a disposizione." + SIGN,
  },
  staleDays: 7,
  custodyDays: 90,
  workCopyDays: 30,
};
