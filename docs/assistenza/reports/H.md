# Report H — ultime correzioni (A, B, C, D, M9)

Esito: `tsc --noEmit` pulito; eslint 0 errori (3 warning preesistenti in core.ts); vitest 22 file, 458 test verdi.

- **A** `ackUnsafe(auth)` in `src/domain/mail/heuristics.ts` (solo intake): dmarc=fail, oppure spf fail/softfail con dkim non pass e dmarc non pass. `intake.ts` la usa per `skipAck`. `isAuthFailed` e Posta invariati.
- **B** `antibot.ts`: nuova `reserveAutoMailSlot` (ritorna null, "ora" o "giorno"); `takeAutoMailSlot` ne è il wrapper booleano. Il tetto globale vale solo per `conferma` e `recupero`; `ricevuta`, `risolta` e `altro` hanno ciascuno il proprio bucket (prima `risolta`/`recupero` condividevano «altro»). `emails.ts` aggiunge `retry` al risultato «limite»; `public.ts` risponde «riprovi più tardi» se è pieno un limite giornaliero, «tra un'ora» se solo orario.
- **C** `staff.ts`: `markSpam` tratta i web mai confermati come da_confermare (operatori: «Richiesta non trovata»). `assertConfirmed`, `assertWorkable` e `assertMergeable` ricevono l'utente: gli operatori ottengono «Richiesta non trovata», gli admin il messaggio esplicativo (sorgente di mergePreview incluso).
- **D** `ai.ts` `retryAutoDrafts`: claim atomico della riga con update condizionale su `json_extract(value,'$.retryAt')` (lease di 15 min su retryAt, attempts invariato). Chi perde salta la riga senza toccarla; solo chi ha il lease aggiorna o cancella.
- **M9** `staff.ts`: `Set` di id in unione; se sorgente o destinazione è bloccata, UserError «Unione già in corso su questa richiesta, riprova tra poco»; rilascio in `finally`.

## Test
Nuovi: intake (1: spf fail/softfail/pass), f1-hardening (2: tetto solo per conferma/recupero, messaggio giornaliero), staff (4: markSpam, percorsi operatore, due merge concorrenti, rilascio del lock su errore), ai (1: due passate interleaved). Adeguati: emails (campo `retry`), f1-hardening (test del tetto ora con conferma/recupero), staff (messaggi «Richiesta non trovata» per gli operatori). Totale +8 test (450 → 458 con i file richiesti).
