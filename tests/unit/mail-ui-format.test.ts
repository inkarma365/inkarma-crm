import { describe, expect, it } from "vitest";
import {
  canOpenInline,
  focusMessage,
  folderTree,
  formatBytes,
  initials,
  linkify,
  listedAttachments,
  recipientsSummary,
  romeInputToDate,
  snoozeOptions,
  splitQuoted,
} from "@/components/mail/client/format";
import type { SpecialUse } from "@/domain/mail/types";

const who = (address: string, name = "") => ({ name, address });

describe("persone e destinatari", () => {
  it("iniziali", () => {
    expect(initials(who("info@example.com", "Mario Rossi"))).toBe("MR");
    expect(initials(who("mario.rossi@example.com"))).toBe("MR");
    expect(initials(who("info@example.com"))).toBe("I");
    expect(initials(who("", "«»"))).toBe("?");
  });

  it("destinatari piegati", () => {
    const me = who("info@example.com");
    expect(recipientsSummary([me], [], "INFO@example.com")).toBe("a me");
    expect(recipientsSummary([me, who("a@example.com")], [who("b@example.com")], me.address)).toBe("a me e altri 2");
    expect(recipientsSummary([who("a@example.com", "Anna")], [who("b@example.com")], me.address)).toBe("a Anna e un altro");
    expect(recipientsSummary([], [], me.address)).toBe("a destinatari nascosti");
  });
});

describe("testo semplice", () => {
  it("piega le citazioni con la riga che le introduce", () => {
    const text = "Va bene.\r\n\r\nIl giorno 3 dic Mario ha scritto:\r\n> Ciao\r\n>\r\n\r\n> a presto";
    expect(splitQuoted(text)).toEqual([
      { quoted: false, text: "Va bene." },
      { quoted: true, text: "Il giorno 3 dic Mario ha scritto:\n> Ciao\n>\n\n> a presto" },
    ]);
  });

  it("dopo «Messaggio originale» è tutto citato", () => {
    const blocks = splitQuoted("Ok\n----- Messaggio originale -----\nDa: x\nCiao");
    expect(blocks.map((b) => b.quoted)).toEqual([false, true]);
  });

  it("trasforma in link solo indirizzi veri, senza la punteggiatura finale", () => {
    expect(linkify("Vedi https://example.com/a_(b)), poi www.example.com. Scrivi a info@example.com!").filter((p) => p.href)).toEqual([
      { text: "https://example.com/a_(b)", href: "https://example.com/a_(b)" },
      { text: "www.example.com", href: "https://www.example.com" },
      { text: "info@example.com", href: "mailto:info@example.com" },
    ]);
    expect(linkify("javascript:alert(1)").some((p) => p.href)).toBe(false);
    expect(linkify("a (https://example.com) b").map((p) => p.text).join("")).toBe("a (https://example.com) b");
  });
});

describe("rimanda", () => {
  const at = (iso: string) => snoozeOptions(new Date(iso)).map((o) => [o.id, o.at.toISOString()]);

  it("di mattina offre oggi, domani e lunedì (ora di Roma)", () => {
    expect(at("2026-12-08T08:00:00Z")).toEqual([
      ["oggi", "2026-12-08T17:00:00.000Z"],
      ["domani", "2026-12-09T08:00:00.000Z"],
      ["lunedi", "2026-12-14T08:00:00.000Z"],
    ]);
  });

  it("la sera niente «oggi»; di domenica «domani» è già lunedì", () => {
    expect(at("2026-12-08T18:00:00Z").map(([id]) => id)).toEqual(["domani", "lunedi"]);
    expect(at("2026-12-13T18:00:00Z").map(([id]) => id)).toEqual(["domani"]);
  });

  it("legge data e ora scelte come ora italiana", () => {
    expect(romeInputToDate("2026-07-01T09:30")?.toISOString()).toBe("2026-07-01T07:30:00.000Z");
    expect(romeInputToDate("")).toBeNull();
  });
});

describe("cartelle, allegati, conversazione", () => {
  const folder = (id: string, path: string, specialUse: SpecialUse = "altro") => ({ id, path, name: path, delimiter: "/", specialUse });

  it("prima le speciali in ordine, poi le altre annidate", () => {
    const tree = folderTree([
      folder("c", "Clienti/Rossi"),
      folder("t", "Trash", "trash"),
      folder("p", "Clienti"),
      folder("i", "INBOX", "inbox"),
      folder("s", "Sent", "sent"),
    ]);
    expect(tree.map((n) => [n.folder.id, n.depth])).toEqual([
      ["i", 0],
      ["s", 0],
      ["t", 0],
      ["p", 0],
      ["c", 1],
    ]);
  });

  it("allegati", () => {
    expect(formatBytes(900)).toBe("900 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1,5 MB");
    expect(canOpenInline("application/pdf")).toBe(true);
    expect(canOpenInline("image/svg+xml")).toBe(false);
    expect(canOpenInline("text/html")).toBe(false);
    const logo = { inline: true, cid: "logo", mime: "image/png" };
    const file = { inline: false, mime: "application/pdf" };
    expect(listedAttachments([logo, file], true)).toEqual([file]);
    expect(listedAttachments([logo, file], false)).toEqual([logo, file]);
  });

  it("le azioni riguardano l'ultima email ricevuta", () => {
    const message = (id: string, address: string, folderUse: SpecialUse = "inbox") => ({ id, folderUse, from: who(address) });
    const account = { email: "info@example.com" };
    const thread = {
      account,
      messages: [message("1", "a@example.com"), message("2", "b@example.com"), message("3", "info@example.com", "sent")],
    };
    expect(focusMessage(thread).id).toBe("2");
    expect(focusMessage({ account, messages: [message("9", "info@example.com", "sent")] }).id).toBe("9");
  });
});
