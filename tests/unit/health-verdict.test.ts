import { describe, expect, it } from "vitest";
import type { PublicHealth, PublicTarget } from "@/server/health";
import { verdictOf } from "@/app/health/verdict";

const target = (over: Partial<PublicTarget> = {}): PublicTarget => ({
  id: "t", label: "Posta", host: null, state: "up", stale: false, lastCheckAt: null, checks: [], certDaysLeft: null,
  uptime24h: null, uptime7d: null, timeline: [], incidents: [], ...over,
});

function data(targets: PublicTarget[], lastCheckAt: string | null = null): PublicHealth {
  const counts = { up: 0, degraded: 0, down: 0, unknown: 0 };
  for (const t of targets) counts[t.state ?? "unknown"]++;
  return { generatedAt: "2026-12-06T09:00:00Z", overall: null, counts, lastCheckAt, targets };
}
const T = (state: PublicTarget["state"], stale = false) => target({ state, stale });

describe("verdictOf", () => {
  it("handles no servers, no data and stopped checks, without a status dot", () => {
    expect(verdictOf(data([]))).toMatchObject({ tone: null, sentence: "Nessun servizio monitorato" });
    expect(verdictOf(data([T(null)]))).toMatchObject({ tone: null, sentence: "In attesa dei primi controlli", sub: null });
    expect(verdictOf(data([T(null, true)], "2026-12-06T09:00:00Z"))).toMatchObject({
      tone: null, sentence: "Dati non aggiornati: i controlli sono fermi", sub: expect.stringMatching(/^Ultimo controllo alle \d\d:\d\d\.$/),
    });
  });

  it("down wins, then degraded", () => {
    expect(verdictOf(data([T("up"), T("down"), T("degraded"), T("down")]))).toEqual({
      tone: "down", sentence: "Disservizio in corso", sub: "2 server su 4 non raggiungibili, 1 con problemi.",
    });
    expect(verdictOf(data([T("up"), T("down")])).sub).toBe("1 server su 2 non raggiungibile.");
    expect(verdictOf(data([T("up"), T("degraded")]))).toEqual({ tone: "degraded", sentence: "Alcuni servizi hanno problemi", sub: "1 server su 2 con problemi." });
  });

  it("is not «all working» when a server has no recent data", () => {
    expect(verdictOf(data([T("up"), T(null, true)]))).toEqual({
      tone: "degraded", sentence: "Alcuni servizi non hanno dati recenti", sub: "1 server su 2 operativo, 1 senza dati recenti.",
    });
  });

  it("says everything works only when every server is up", () => {
    expect(verdictOf(data([T("up"), T("up")]))).toEqual({ tone: "up", sentence: "Tutti i servizi funzionano", sub: "2 server su 2 operativi." });
    expect(verdictOf(data([T("up")])).sub).toBe("1 server su 1 operativo.");
  });
});
