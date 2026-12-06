# Regole comuni a tutti i sottoagenti

Lavori nel repository `/home/t3code/Desktop/projects/inkarma-crm` (CRM Next.js di inKarma, web agency).
Altri agenti lavorano **in parallelo nella stessa cartella** su moduli diversi.

Prima di scrivere codice leggi, nell'ordine:
1. `AGENTS.md`;
2. `docs/domini-servizi/DESIGN.md` — è il contratto: §2 regole, §3 modello dati, §5 il tuo modulo, §6 i file che puoi toccare;
3. le prime 40 righe di `CHANGELOG.md`;
4. `src/db/schema.ts` (le tabelle in fondo, sezione «Domini, monitoraggio…»), `src/domain/billing-period.ts`,
   `src/domain/domain-name.ts`, `src/domain/domain-expiry.ts`, `src/server/renewals.ts` e gli stub del tuo modulo;
5. il codice esistente simile a ciò che scrivi (indicato nel tuo prompt) e, per ogni API di Next.js che usi,
   la guida in `node_modules/next/dist/docs/` (Next 16: non fidarti della memoria).

Ambiente: prima di ogni comando `export PATH=$HOME/.local/node22/bin:$PATH` (serve Node 22, il sistema ha Node 18).

Vincoli:
- tocca **solo i file del tuo modulo** (DESIGN §6). Se ti serve cambiare altro (schema, file di un altro modulo),
  non farlo: scrivilo nel resoconto. Mantieni le firme esportate degli stub (puoi aggiungere parametri opzionali);
- niente commit, niente `next build`, niente test e2e, niente nuove dipendenze npm;
- testo dell'interfaccia e messaggi d'errore in italiano semplice; commenti nel codice in inglese, concisi,
  nello stile esistente (spiegano il perché);
- niente rete nei test unitari (implementazioni finte iniettate);
- verifica prima di finire: `npx tsc --noEmit -p .` (errori solo in file altrui: segnalali),
  `npx eslint <i tuoi file>`, `npx vitest run <i tuoi test>` e, alla fine, `npx vitest run` completo.

Resoconto finale (in italiano), con queste sezioni:
1. File creati/modificati;
2. Decisioni prese e scostamenti dal DESIGN (con motivo);
3. Comandi di verifica eseguiti e risultato reale (incolla le righe di riepilogo);
4. Righe proposte per `CHANGELOG.md` (tecniche) e voci proposte per `src/domain/news.ts` (per utenti non tecnici);
5. Problemi aperti, rischi, modifiche necessarie in file non tuoi.
