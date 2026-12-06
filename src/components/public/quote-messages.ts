/**
 * Body of the "La proposta è stata aggiornata" banner on the public page. `amount` is the
 * formatted new amount, or "" when the project no longer has one: the sentence is then left out.
 */
export function staleQuoteBody(amount: string, canRespond: boolean): string {
  const lead = amount.trim() ? `Il nuovo importo è ${amount}. ` : "";
  return canRespond
    ? `${lead}Legga la proposta aggiornata qui sopra prima di rispondere.`
    : `${lead}Non è più in attesa di una sua risposta: lo stato aggiornato del progetto è indicato in alto.`;
}
