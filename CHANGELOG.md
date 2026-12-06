# Changelog tecnico

Per chi sviluppa il CRM, persone e agenti: cosa è cambiato, dove, con quali migrazioni e con quali
trappole. Le novità per chi **usa** il CRM, in parole semplici, stanno in
[src/domain/news.ts](src/domain/news.ts) (finestra «Novità» e pagina `/novita`).

Regole:

- ogni modifica va in cima, sotto «Non ancora pubblicato», con lo SHA quando c'è;
- al deploy la sezione prende la data di pubblicazione;
- se la modifica si vede usando il CRM, aggiungi anche la novità in `src/domain/news.ts`;
- il repository è pubblico: niente indirizzi, utenti o segreti del server.

## Non ancora pubblicato

### Nascita del progetto (copia di dataflow-crm `7fb3fc4`, senza Paccofacile)

- Progetto `inkarma-crm`, copiato da `dataflow-crm` al commit `7fb3fc4` (storia git inclusa, senza remote).
- **Tolto il modulo Paccofacile:** client e simulato, servizio spedizioni, worker delle etichette, tabella `shipment`,
  Impostazioni › Spedizioni (credenziali cifrate, colli, fatturazione), pagina e voce di menu «Spedizioni»,
  scheda «Spedizioni» e foglio di acquisto nella pratica, blocco «Ritiro dal cliente» e «Salva e richiedi ritiro»
  nella presa in carico, riquadro «Spedizione» nella pagina pubblica, email e variabili di spedizione
  (`{{corriere}}`, `{{tracking}}`…), la riga «di cui spedizione» del preventivo (`quoteShippingCents`/`quoteShippingLines`),
  le faccende di spedizione nella lista «Da fare», le variabili `PACCOFACILE_*` e `SHIPPING_WORKER`.
- **Restano:** indirizzo strutturato del cliente e autocompletamento Google Places, Ingresso = Corriere con tracking scritto a mano.
- **Database:** una sola migrazione iniziale (`drizzle/…_init`), rigenerata dallo schema senza spedizioni. Non è compatibile
  con i database di `dataflow-crm`: serve un `DATA_DIR` nuovo.
- Bozze della presa in carico: tornano a `v: 1` (niente blocco `pickup`).
- Notizie in `src/domain/news.ts`: la prima uscita non parla più di spedizioni.
- Nome del processo pm2 e dello script di deploy: `inkarma-crm`.
- Da fare: i dati dell'azienda, le condizioni e i testi delle email in `src/domain/defaults.ts` e `src/domain/news.ts` sono ancora quelli di Dataflow.
- `src/domain/address.ts` conserva funzioni scritte per Paccofacile (`validateForShipping`, `shipmentPartySchema`, `shippingPhone`): ora non le usa nessuno.
- I documenti in `docs/superpowers` sono storia di `dataflow-crm`; quelli sulle spedizioni non descrivono più il codice.

