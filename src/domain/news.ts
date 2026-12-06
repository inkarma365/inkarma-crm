/**
 * "Novità": what changed, told to the people who use the CRM. The technical changelog is
 * CHANGELOG.md. For every change a user can notice, add a release at the top with the next `n`
 * (never renumber or reuse one: it is what each account remembers as "already read").
 *
 * Write for someone who is not a developer: what they can do now, where, in everyday words.
 */

export type NewsRole = "admin" | "user";

export type NewsItem = {
  title: string;
  text: string;
  /** Settings and other things only an administrator can act on. */
  adminOnly?: boolean;
};

export type NewsRelease = {
  /** Strictly increasing release number. */
  n: number;
  /** `YYYY-MM-DD`. */
  date: string;
  title: string;
  items: NewsItem[];
};

/** Newest first. */
export const NEWS: readonly NewsRelease[] = [
  {
    n: 2,
    date: "2026-12-05",
    title: "Email ai clienti e novità in evidenza",
    items: [
      {
        title: "Le email ai clienti ora partono",
        text: "Gli avvisi via email partono dall'indirizzo info@data-flow.pro. Nella pratica vedi se il messaggio è stato inviato; se compare «errore», avvisa il cliente in un altro modo.",
      },
      {
        title: "Le novità, spiegate qui",
        text: "Quando cambia qualcosa, si apre questa finestra. Puoi rileggere tutto quando vuoi dal menu del tuo profilo (sul telefono è il cerchio con le tue iniziali, in alto a destra), alla voce «Novità».",
      },
    ],
  },
  {
    n: 1,
    date: "2026-12-04",
    title: "Lista «Da fare» e indirizzi",
    items: [
      {
        title: "Metti in ordine le cose da fare",
        text: "Nella pagina «Oggi» trascina le schede di «Da fare» nell'ordine che preferisci. L'ordine vale solo per te; con «Ordine automatico» torni a quello proposto dal CRM.",
      },
      {
        title: "Testi delle email",
        text: "In Impostazioni › Messaggi puoi cambiare i testi delle email e dei messaggi WhatsApp che partono verso i clienti.",
        adminOnly: true,
      },
      {
        title: "Indirizzi più ordinati",
        text: "L'indirizzo del cliente ha caselle separate per via, civico, CAP, città e provincia. Quelli scritti prima restano come sono.",
      },
    ],
  },
];

export const LATEST_NEWS = NEWS[0].n;

/** What this role can read, newest first. */
export function newsFor(role: NewsRole, releases: readonly NewsRelease[] = NEWS): NewsRelease[] {
  return releases
    .map((r) => ({ ...r, items: r.items.filter((i) => role === "admin" || !i.adminOnly) }))
    .filter((r) => r.items.length > 0);
}

/** Releases newer than the last one the account has read (0: none yet). */
export function unseenNews(lastSeen: number, role: NewsRole, releases: readonly NewsRelease[] = NEWS): NewsRelease[] {
  return newsFor(role, releases).filter((r) => r.n > lastSeen);
}
