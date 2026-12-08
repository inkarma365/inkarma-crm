import { describe, expect, it } from "vitest";
import type { Note } from "@/server/notes";
import { toNoteDto } from "@/server/api/dto/jobs";

const note = (body: string) => ({ id: "n1", jobId: "j1", authorId: "u1", body, createdAt: new Date("2026-12-01T10:00:00Z") }) as Note;
const body = (text: string, customers = true) => toNoteDto(note(text), "Anna", { customers }).untrusted.body;

describe("note IP redaction", () => {
  it("leaves ordinary words after IP untouched", () => {
    expect(body("IP fisso richiesto")).toBe("IP fisso richiesto");
    expect(body("IP del server da cambiare")).toBe("IP del server da cambiare");
  });

  it("redacts an IPv4 address and keeps the sentence period and comma", () => {
    expect(body("Accesso da IP 1.2.3.4.")).toBe("Accesso da IP [ip hidden].");
    expect(body("via link, IP 203.0.113.9, il 01/12/2026")).toBe("via link, IP [ip hidden], il 01/12/2026");
  });

  it("redacts IPv6 and IPv4-mapped addresses", () => {
    expect(body("IP 2001:db8::1 ok")).toBe("IP [ip hidden] ok");
    expect(body("IP ::ffff:192.0.2.1 ok")).toBe("IP [ip hidden] ok");
  });

  it("does not redact invalid addresses or version strings", () => {
    expect(body("IP 999.1.1.1")).toBe("IP 999.1.1.1");
    expect(body("versione 1.2.3 e IP 1.2.3")).toBe("versione 1.2.3 e IP 1.2.3");
  });

  it("does not rewrite unrelated punctuation", () => {
    expect(body("uno , due ,tre")).toBe("uno , due ,tre");
  });
});
