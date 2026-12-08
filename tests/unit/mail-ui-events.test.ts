import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectMailEvents, POLL_MS, reconnectPause, type MailSignal } from "@/components/mail/client/use-mail-events";

class FakeSource {
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  closed = false;
  close() {
    this.closed = true;
  }
}

describe("collegamento in tempo reale", () => {
  const sources: FakeSource[] = [];
  const signals: MailSignal[] = [];
  const connect = () =>
    connectMailEvents({
      onSignal: (s) => signals.push(s),
      createSource: () => {
        const s = new FakeSource();
        sources.push(s);
        return s;
      },
    });

  beforeEach(() => {
    vi.useFakeTimers();
    sources.length = 0;
    signals.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("inoltra gli eventi e ignora i dati illeggibili", () => {
    const close = connect();
    sources[0].onopen?.({});
    sources[0].onmessage?.({ data: '{"type":"message:new","accountId":"a","ids":["1"]}' });
    sources[0].onmessage?.({ data: "non è json" });
    expect(signals).toEqual([{ type: "event", event: { type: "message:new", accountId: "a", ids: ["1"] } }]);
    close();
    expect(sources[0].closed).toBe(true);
  });

  it("si ricollega con pause crescenti e chiede un aggiornamento", () => {
    const close = connect();
    sources[0].onerror?.({});
    expect(sources[0].closed).toBe(true);
    vi.advanceTimersByTime(reconnectPause(0));
    expect(sources).toHaveLength(2);
    sources[1].onerror?.({});
    vi.advanceTimersByTime(reconnectPause(0));
    expect(sources).toHaveLength(2);
    vi.advanceTimersByTime(reconnectPause(1));
    expect(sources).toHaveLength(3);
    sources[2].onopen?.({});
    expect(signals.at(-1)).toEqual({ type: "refresh", reason: "reconnect" });
    expect(reconnectPause(20)).toBe(30_000);
    close();
  });

  it("senza collegamento controlla ogni minuto, e smette quando torna", () => {
    const close = connectMailEvents({
      onSignal: (s) => signals.push(s),
      createSource: () => {
        const s = new FakeSource();
        sources.push(s);
        // the server stays unreachable until the test opens a source
        return s;
      },
    });
    sources[0].onerror?.({});
    vi.advanceTimersByTime(POLL_MS);
    expect(signals.filter((s) => s.type === "refresh" && s.reason === "poll")).toHaveLength(1);
    sources.at(-1)!.onopen?.({});
    signals.length = 0;
    vi.advanceTimersByTime(POLL_MS * 3);
    expect(signals).toEqual([]);
    close();
  });

  it("dopo la chiusura non riapre nulla", () => {
    const close = connect();
    sources[0].onerror?.({});
    close();
    vi.advanceTimersByTime(POLL_MS * 2);
    expect(sources).toHaveLength(1);
    expect(signals).toEqual([]);
  });
});
