const COMMON = `1. Oggetto e fasi. Il progetto comprende le attività descritte nel brief e nella proposta approvata, articolate in analisi, realizzazione, revisione e consegna.

2. Proposta e approvazione. Le attività a pagamento iniziano dopo l'approvazione scritta della proposta.

3. Revisioni. Sono inclusi due giri di revisione; ulteriori modifiche sono oggetto di un nuovo preventivo.

4. Materiali e accessi. Il Cliente fornisce testi, immagini, loghi e accessi necessari e risponde della liceità dei contenuti e dei diritti di utilizzo.

5. Tempi. I tempi decorrono dalla ricezione dei materiali e degli accessi necessari e dipendono anche dalla puntualità delle risposte del Cliente.

6. Pagamenti. Salvo diverso accordo nella proposta, è previsto un acconto del 40% e il saldo alla messa online o consegna.

7. Proprietà intellettuale. Al saldo il Cliente acquisisce i diritti previsti dalla proposta e riceve gli eventuali sorgenti concordati. Componenti e licenze di terzi restano dei rispettivi titolari.

8. Hosting, domini e rinnovi. I rinnovi annuali sono comunicati con promemoria via email; il mancato rinnovo può causare la sospensione dei servizi.

9. Manutenzione e assistenza. Sono comprese solo se previste nella proposta.

10. Recesso. Le condizioni di recesso sono quelle previste dalla proposta e dalla legge applicabile.

11. Responsabilità. L'azienda risponde nei limiti previsti dalla legge e non dei ritardi causati da materiali mancanti o servizi di terzi.

12. Foro competente. Per il consumatore è competente il giudice della residenza o domicilio; negli altri casi il Foro di Ferrara.

13. Privacy. Ai sensi del GDPR, il titolare del trattamento è {{ragioneSociale}}. I dati sono trattati per il servizio e gli adempimenti di legge.`;
const DRAFT = "BOZZA — testo da far verificare a un legale";

/** The single default text (one for every project, whatever its categories). */
export const CONDITIONS_DEFAULT = `${DRAFT}\n\nCONDIZIONI DI SERVIZIO\n\n${COMMON}\n\n14. Campagne. Se il progetto comprende campagne pubblicitarie, il budget pubblicitario è a parte e non è garantito alcun risultato.`;

/**
 * Conditions were stored per work line (`{ web, mkt }`); they are now one text. The migration of a stored
 * value: the web text (the default when it was never edited), plus the marketing one under a "Marketing"
 * heading when it was edited, is non-empty and differs from the web text. Nothing stored → null (default).
 */
export function mergeLegacyConditions(web: unknown, mkt: unknown): string | null {
  const w = typeof web === "string" ? web : null;
  const m = typeof mkt === "string" && mkt.trim() !== "" ? mkt : null;
  if (w === null && m === null) return null;
  const base = w ?? CONDITIONS_DEFAULT;
  return m !== null && m.trim() !== base.trim() ? `${base.trimEnd()}\n\nMarketing\n\n${m.trim()}` : base;
}
