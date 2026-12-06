# Modulo A — Lookup WHOIS / RDAP / DNS (modello: gpt-6.2-sol, reasoning high)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è DESIGN §5.A; i tuoi file DESIGN §6 riga A.

## Obiettivo
Per ogni dominio di un cliente il CRM deve sapere: registrar (dove è registrato), data di registrazione,
data di scadenza, stati EPP, nameserver, chi gestisce il DNS, record A/AAAA/MX. Sostituisci lo stub
`src/server/domain-lookup/index.ts` mantenendo le firme esportate.

## Struttura suggerita
- `rdap.ts`: bootstrap IANA `https://data.iana.org/rdap/dns.json` (cache in memoria 24 h, con dedup delle
  richieste concorrenti), scelta dell'URL https per il TLD (match del suffisso più lungo), GET
  `<base>domain/<nome>` con `Accept: application/rdap+json`, timeout 10 s (`AbortSignal.timeout`).
  Parsing: `events` (`registration`, `expiration`), entità con ruolo `registrar` (anche annidate;
  `vcardArray` → `fn`), `nameservers[].ldhName`, `status`. Se mancano registrar o scadenza e c'è un link
  `rel: "related"` di tipo RDAP, seguine **uno** (registri «thin»). 404 → dominio non registrato; 429 → limite.
- `whois.ts`: client porta 43 con `node:net` (query `<nome>\r\n`, fine a chiusura / 64 KB / 10 s),
  server del TLD da referral `whois.iana.org` (riga `whois:`), cache; override noti (`it` → `whois.nic.it`;
  `de` → query `-T dn,ace <nome>`; `jp` → `<nome>/e`). Segui **una** volta «Registrar WHOIS Server:».
- `whois-parse.ts`: parser puro e testabile. Chiavi case-insensitive per scadenza («Registry Expiry Date»,
  «Expiry Date», «Expiration Date», «Expire Date», «paid-till», «Expires On», «Renewal date»), creazione
  («Creation Date», «Created», «Registered on», «created»), registrar («Registrar:», blocco `.it`
  «Registrar / Organization:», «Sponsoring Registrar», `.uk` blocco «Registrar:»), nameserver («Name Server:»,
  «nserver:», blocco `.it` «Nameservers» indentato, `.eu` «Name servers:»), stati («Domain Status:», «Status:»).
  Date: ISO con/senza ora e Z, `2027-05-10 00:00:00`, `10-May-2027`, `10.05.2027`, `2027/05/10`, `2027.05.10`;
  interpretale come UTC. Riconosci «non registrato»: «No match for», «NOT FOUND», «No Data Found»,
  «Domain not found», `.it` «Status: AVAILABLE», `.de` «Status: free», «No entries found».
- `dns.ts`: `new Resolver({ timeout: 5000, tries: 2 })` di `node:dns/promises`; `resolveNs`, `resolve4`,
  `resolve6`, `resolveMx` in parallelo, ogni errore → campo assente (ENOTFOUND/ENODATA non sono eccezioni
  per il chiamante). Nameserver minuscoli, senza punto finale, ordinati, unici.
- `dns-providers.ts`: `guessDnsProvider(ns: string[]): string | null` con la tabella di DESIGN §5.A
  (aggiungine altre comuni in Italia) e ripiego sul dominio registrabile del primo NS.
- `index.ts`: `lookupDomain(name, deps?)` (deps opzionale: `fetch`, `whoisQuery`, `resolver`, per i test),
  `refreshDomainWhois`, `refreshDueWhois` come da DESIGN, classe `LookupError` con messaggio italiano e
  `code` (`not_found`, `rate_limited`, `timeout`, `unsupported`, `network`, `parse`).

## Regole di aggiornamento (refreshDomainWhois)
- Successo: scrive tutte le colonne WHOIS/DNS, `whoisSource`, `whoisCheckedAt = now`, `whoisError = null`.
  I nameserver da DNS vincono su quelli del registro se il DNS ha risposto; altrimenti quelli del registro.
- Fallimento: **non** cancella i dati buoni precedenti; scrive solo `whoisCheckedAt` e `whoisError`
  (es. «Dominio non registrato: risulta libero», «Il registro non risponde (timeout)», «Troppe richieste al
  registro: nuovo tentativo più tardi», «TLD non supportato per la ricerca automatica: inserisci la scadenza
  a mano»). Il DNS live va comunque salvato se ha risposto.
- Scadenza spostata in avanti rispetto al valore precedente non nullo (confronto su giorno Roma) →
  riga in `renewal_log` (DESIGN §5.A). Dominio cancellato nel frattempo → ritorna `null`.
- `DOMAIN_LOOKUP=off` → nessuna rete, `whoisError = "Ricerca WHOIS disattivata"`.
- `refreshDueWhois`: policy DESIGN §5.A, query che seleziona i candidati in SQL o in JS (pochi domini),
  ordinati per `whoisCheckedAt` più vecchio, pausa 1,5 s iniettabile (nei test 0).

## Test (vitest, niente rete)
Fixture testuali realistiche in `tests/fixtures/whois/` (gTLD .com thin/thick, .it, .eu, .de, .uk, .org,
risposta «non trovato» per ciascuno) e JSON RDAP (Verisign con link related, un registro con registrar annidato).
Puoi usare la rete **solo durante lo sviluppo** per vedere formati reali di domini pubblici famosi
(mai domini di clienti), poi salva fixture anonimizzate. Copri: parsing date/registrar/NS/stati, scelta
del server, fallback RDAP→WHOIS, errori e timeout, `guessDnsProvider`, `refreshDomainWhois` su DB in
memoria (successo, fallimento che conserva i dati, renewal_log), policy di `refreshDueWhois` con `now` finto.
