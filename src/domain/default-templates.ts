import type { Status } from "./status";
import type { StatusTemplate } from "./defaults";

/**
 * Default customer messages, one per project status. Plain text with `{{placeholders}}`
 * (MESSAGE_VARS in settings-validation.ts); the email layout dresses them (server/email/).
 */

export const SIGN = "\n\nUn cordiale saluto,\nIl team di {{azienda}}";

/**
 * The email body never repeats `{{link}}`: the layout adds the call-to-action button («Segui il
 * progetto», «Vedi e approva la proposta») and the plain-text part adds its URL. WhatsApp texts
 * have no button, so they carry the link.
 */
function tpl(emailEnabled: boolean, subject: string, body: string, whatsapp: string): StatusTemplate {
  return { emailEnabled, subject, body: `Gentile {{cliente}},\n\n${body}${SIGN}`, whatsapp };
}

export const DEFAULT_TEMPLATES: Record<Status, StatusTemplate> = {
  brief: tpl(
    true,
    "Abbiamo ricevuto il brief — {{progetto}} ({{codice}})",
    "abbiamo ricevuto il brief del progetto «{{progetto}}» ({{codice}}) e lo stiamo leggendo con attenzione.\n\nNei prossimi giorni lo analizzeremo e Le faremo sapere come procedere. Dalla pagina del progetto può seguire ogni passaggio, senza dover scrivere a nessuno.",
    "Buongiorno {{cliente}}, abbiamo ricevuto il brief del progetto «{{progetto}}». Può seguirne l'avanzamento qui: {{link}} — {{azienda}}",
  ),
  analisi: tpl(
    false,
    "Stiamo analizzando il progetto — {{progetto}} ({{codice}})",
    "abbiamo preso in carico il progetto «{{progetto}}» ({{codice}}) e stiamo valutando le soluzioni migliori. A breve riceverà la nostra proposta con tempi e costi.",
    "Buongiorno {{cliente}}, stiamo analizzando il progetto «{{progetto}}»: a breve riceverà la nostra proposta. Stato: {{link}} — {{azienda}}",
  ),
  proposta_inviata: tpl(
    true,
    "Proposta per «{{progetto}}» — {{codice}}",
    "abbiamo preparato la proposta per il progetto «{{progetto}}» ({{codice}}): {{importo}}.\n\nCon un clic può leggerla per intero e approvarla o rifiutarla. Non avvieremo i lavori fino alla Sua risposta; per qualsiasi dubbio siamo a disposizione.",
    "Buongiorno {{cliente}}, la proposta per «{{progetto}}» è pronta ({{importo}}). Può leggerla e approvarla qui: {{link}} — {{azienda}}",
  ),
  approvato: tpl(
    false,
    "Proposta approvata — {{progetto}} ({{codice}})",
    "grazie per aver approvato la proposta ({{importo}}) per il progetto «{{progetto}}» ({{codice}}). Avviamo i lavori: Le scriveremo nei passaggi importanti e quando sarà pronto per la Sua revisione.",
    "Buongiorno {{cliente}}, grazie per aver approvato la proposta per «{{progetto}}»: avviamo i lavori. Stato: {{link}} — {{azienda}}",
  ),
  rifiutato: tpl(
    false,
    "Proposta non accettata — {{progetto}} ({{codice}})",
    "abbiamo registrato la Sua decisione sulla proposta per il progetto «{{progetto}}» ({{codice}}): non avvieremo alcuna lavorazione. Se desidera rivedere insieme la proposta o valutare un'alternativa, ci scriva pure: siamo a disposizione.",
    "Buongiorno {{cliente}}, abbiamo registrato la Sua decisione sulla proposta per «{{progetto}}». Se vuole rivederla insieme, ci scriva pure. — {{azienda}}",
  ),
  in_sviluppo: tpl(
    true,
    "Abbiamo avviato lo sviluppo — {{progetto}} ({{codice}})",
    "abbiamo avviato lo sviluppo del progetto «{{progetto}}» ({{codice}}). Le scriveremo non appena sarà pronto per la Sua revisione; nel frattempo può seguirne l'avanzamento dalla pagina del progetto.",
    "Buongiorno {{cliente}}, abbiamo avviato lo sviluppo del progetto «{{progetto}}». Stato: {{link}} — {{azienda}}",
  ),
  in_revisione: tpl(
    true,
    "È pronto per la Sua revisione — {{progetto}} ({{codice}})",
    "il progetto «{{progetto}}» ({{codice}}) è pronto per la Sua revisione.\n\nLa invitiamo a guardarlo con calma e a farci sapere osservazioni e modifiche: le recepiremo il prima possibile. Se è tutto in ordine, ci basta una Sua conferma per procedere con la messa online.",
    "Buongiorno {{cliente}}, «{{progetto}}» è pronto per la Sua revisione: ci faccia sapere osservazioni e modifiche. Stato: {{link}} — {{azienda}}",
  ),
  online: tpl(
    true,
    "{{progetto}} è online! ({{codice}})",
    "«{{progetto}}» ({{codice}}) è online!\n\nGrazie per la collaborazione e per la fiducia. Se nota qualcosa che non La convince o desidera un aggiornamento, ci scriva pure: siamo a disposizione.",
    "Buongiorno {{cliente}}, «{{progetto}}» è online! Grazie per la fiducia. Riepilogo: {{link}} — {{azienda}}",
  ),
  chiuso: tpl(
    true,
    "Progetto concluso, grazie! — {{progetto}} ({{codice}})",
    "il progetto «{{progetto}}» ({{codice}}) è concluso: grazie per aver scelto {{azienda}}.\n\nRicordiamo che di rinnovi (domini, hosting e altri servizi) e di manutenzione ci occupiamo noi: La avviseremo per tempo prima di ogni scadenza, senza che debba pensarci. Per qualsiasi necessità siamo a disposizione.",
    "Buongiorno {{cliente}}, il progetto «{{progetto}}» è concluso. Grazie per la fiducia! Rinnovi e manutenzione restano a nostro carico. — {{azienda}}",
  ),
  annullato: tpl(
    true,
    "Progetto annullato — {{progetto}} ({{codice}})",
    "il progetto «{{progetto}}» ({{codice}}) è stato annullato. Se desidera chiarimenti o ritiene si tratti di un errore, ci scriva pure: siamo a disposizione.",
    "Buongiorno {{cliente}}, il progetto «{{progetto}}» è stato annullato. Per chiarimenti ci scriva pure. — {{azienda}}",
  ),
};

export const DEFAULT_QUOTE_TEMPLATE: { subject: string; body: string } = {
  subject: "Proposta per «{{progetto}}» — {{codice}}",
  body:
    "Gentile {{cliente}},\n\nabbiamo preparato la proposta per il progetto «{{progetto}}» ({{codice}}).\n\nImporto: {{importo}}\n\nDettaglio:\n{{preventivo}}\n\nCon un clic può leggerla per intero e approvarla o rifiutarla. Non avvieremo i lavori fino alla Sua risposta; per qualsiasi dubbio siamo a disposizione." +
    SIGN,
};
