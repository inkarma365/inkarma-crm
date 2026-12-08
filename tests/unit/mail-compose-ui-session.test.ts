/** The browser life of a draft (autosave, versions, approval, send, generation), with a fake API. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTOSAVE_MS,
  draftMemory,
  DraftSession,
  OFFLINE,
  pendingFlush,
  type DraftApi,
  type SessionEvent,
} from "@/components/mail/compose/session";
import type { DraftEvent } from "@/components/mail/compose/stream";
import type { DraftReply, DraftView } from "@/components/mail/compose/types";

const NOW = Date.parse("2026-12-08T09:00:00Z");
let serial = 0;

function draftView(patch: Partial<DraftView> = {}): DraftView {
  return {
    // a fresh id per test: ticks and undo are remembered per draft
    id: `d${++serial}`,
    accountId: "a1",
    kind: "risposta",
    replyToMessageId: "m1",
    threadId: "t1",
    to: [{ name: "Mario Rossi", address: "mario@example.com" }],
    cc: [],
    bcc: [],
    subject: "Re: Preventivo",
    body: "Buongiorno",
    status: "da_approvare",
    origin: "ai",
    instructions: "",
    tone: "casella",
    aiNotes: ["Controlla il prezzo", "Controlla la data"],
    model: "google/example-model",
    skillsUsed: [],
    version: 1,
    createdById: null,
    approvedById: null,
    approvedAt: null,
    sendAt: null,
    sentAt: null,
    sentMessageId: null,
    attempts: 0,
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
    attachments: [],
    error: null,
    warning: null,
    editedByUser: false,
    retriedById: null,
    costUsd: 0.004,
    account: {
      id: "a1",
      name: "Info",
      email: "info@example.com",
      displayName: "Info",
      color: "indaco",
      monogram: "IN",
      signature: "",
    },
    original: null,
    quote: "",
    ...patch,
  } as DraftView;
}

/** A server holding one draft, with the real rules that matter here: versions go up by one. */
function fakeServer(initial: DraftView) {
  let draft = initial;
  const calls: string[] = [];
  const ok = (): DraftReply => ({ ok: true, draft, now: Date.now() });
  const server = {
    calls,
    get draft() {
      return draft;
    },
    set(patch: Partial<DraftView>) {
      draft = { ...draft, ...patch };
    },
  };
  const api = {
    load: vi.fn<DraftApi["load"]>(async () => {
      calls.push("load");
      return ok();
    }),
    save: vi.fn<DraftApi["save"]>(async (_id, version, patch) => {
      calls.push(`save@${version}`);
      if (version !== draft.version) return { ok: false, error: "La bozza è stata modificata altrove", stale: true };
      draft = { ...draft, ...patch, version: version + 1, editedByUser: true } as DraftView;
      return ok();
    }),
    approve: vi.fn<DraftApi["approve"]>(async (_id, version, sendAt) => {
      calls.push(`approve@${version}`);
      draft = {
        ...draft,
        status: "programmata",
        version: version + 1,
        approvedById: "u1",
        approvedAt: new Date(),
        sendAt: new Date(sendAt ?? Date.now() + 10_000),
      };
      return ok();
    }),
    cancel: vi.fn<DraftApi["cancel"]>(async () => {
      calls.push("cancel");
      draft = { ...draft, status: "bozza", sendAt: null, version: draft.version + 1 };
      return ok();
    }),
    retry: vi.fn<DraftApi["retry"]>(async () => ok()),
    discard: vi.fn<DraftApi["discard"]>(async () => ({ ok: true })),
    upload: vi.fn<DraftApi["upload"]>(async (_id, file) => {
      calls.push(`upload:${file.name}`);
      draft = {
        ...draft,
        version: draft.version + 1,
        attachments: [...draft.attachments, { id: file.name, filename: file.name, mime: "text/plain", size: 1, source: "upload" }],
      };
      return { ok: true, attachments: draft.attachments, version: draft.version };
    }),
    removeAttachment: vi.fn<DraftApi["removeAttachment"]>(async () => ({ ok: true, attachments: [], version: draft.version + 1 })),
    generate: vi.fn<DraftApi["generate"]>(async () => {}),
  };
  return { server, api };
}

function setup(patch: Partial<DraftView> = {}) {
  const initial = draftView(patch);
  const { server, api } = fakeServer(initial);
  const events: SessionEvent[] = [];
  const session = new DraftSession({ api, draft: initial, now: Date.now(), onEvent: (e) => events.push(e) });
  return { server, api, session, events, state: () => session.getSnapshot() };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("autosave", () => {
  it("waits for a pause and sends only what changed, with the version", async () => {
    const { session, api, state } = setup();
    session.edit({ body: "Buongiorno," });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1);
    session.edit({ subject: "Re: Offerta" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1);
    expect(api.save).not.toHaveBeenCalled();
    expect(state().dirty).toBe(true);
    expect(state().edited).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0].slice(1)).toEqual([1, { subject: "Re: Offerta", body: "Buongiorno," }]);
    expect(state().dirty).toBe(false);
    expect(state().draft?.version).toBe(2);
  });

  it("keeps the text and says so when the connection drops", async () => {
    const { session, api, state } = setup();
    api.save.mockRejectedValueOnce(new Error("network"));
    session.edit({ body: "nuovo" });
    expect(await session.save()).toBe(false);
    expect(state().saveError).toBe(OFFLINE);
    expect(state().fields?.body).toBe("nuovo");
    expect(state().dirty).toBe(true);
  });

  it("saves on the way out and lets the next screen wait for it", async () => {
    const { session, server } = setup();
    session.edit({ body: "ultima parola" });
    session.detach();
    await pendingFlush(server.draft.id);
    expect(server.draft.body).toBe("ultima parola");
  });

  it("stops at a conflict until the person chooses", async () => {
    const { session, server, api, state } = setup();
    server.set({ version: 5, body: "scritto altrove" });
    session.edit({ body: "il mio testo" });
    expect(await session.save()).toBe(false);
    expect(state().conflict).toBe(true);
    expect(await session.approve()).toBe(false);
    expect(api.approve).not.toHaveBeenCalled();
    expect(await session.keepMine()).toBe(true);
    expect(server.draft.body).toBe("il mio testo");
    expect(state().conflict).toBe(false);
  });
});

describe("approval", () => {
  it("saves the text on screen before approving that version", async () => {
    const { session, server, events, state } = setup();
    session.edit({ body: "corretto" });
    expect(await session.approve()).toBe(true);
    expect(server.calls).toEqual(["save@1", "approve@2"]);
    expect(server.draft.body).toBe("corretto");
    expect(state().draft?.status).toBe("programmata");
    expect(events).toContain("approved");
  });

  it("approves nothing when the save fails", async () => {
    const { session, api, state } = setup();
    api.save.mockResolvedValueOnce({ ok: false, error: "Oggetto troppo lungo" });
    session.edit({ subject: "x" });
    expect(await session.approve()).toBe(false);
    expect(api.approve).not.toHaveBeenCalled();
    expect(state().error).toBe("Non ho approvato: le modifiche non sono salvate. Oggetto troppo lungo");
  });

  it("waits for an address that is still wrong", async () => {
    const { session, api, state } = setup();
    session.setInvalid("to", "mario@");
    expect(await session.approve()).toBe(false);
    expect(state().error).toBe("Indirizzo non valido: mario@");
    session.setInvalid("to", null);
    expect(await session.approve()).toBe(true);
    expect(api.approve).toHaveBeenCalledTimes(1);
  });

  it("ignores edits and a second approval once approved", async () => {
    const { session, api, state } = setup();
    const first = session.approve();
    const second = session.approve();
    await Promise.all([first, second]);
    session.edit({ body: "troppo tardi" });
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(state().fields?.body).toBe("Buongiorno");
  });

  it("follows the send after the scheduled time", async () => {
    const { session, server, api, events, state } = setup();
    await session.approve();
    expect(session.remainingMs()).toBe(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.load).not.toHaveBeenCalled();
    server.set({ status: "inviata", sentAt: new Date() });
    await vi.advanceTimersByTimeAsync(1000);
    expect(state().draft?.status).toBe("inviata");
    expect(events.filter((e) => e === "sent")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.load).toHaveBeenCalledTimes(1);
  });

  it("goes back to a draft on «Annulla»", async () => {
    const { session, events, state } = setup();
    await session.approve();
    expect(await session.cancelSend()).toBe(true);
    expect(state().draft?.status).toBe("bozza");
    expect(events).toContain("cancelled");
  });

  it("shows where the draft is when it is too late to cancel", async () => {
    const { session, server, api, state } = setup();
    await session.approve();
    api.cancel.mockResolvedValueOnce({ ok: false, error: "L'email è già partita" });
    server.set({ status: "in_invio" });
    expect(await session.cancelSend()).toBe(false);
    expect(state().draft?.status).toBe("in_invio");
    expect(state().error).toBe("L'email è già partita");
  });
});

describe("attachments", () => {
  const file = (name: string) => new File(["x"], name);

  it("never uploads beside a save, and adopts the new version", async () => {
    const { session, server, state } = setup();
    session.edit({ body: "con allegati" });
    const saving = session.save();
    const uploading = session.upload([file("a.txt"), file("b.txt")]);
    await Promise.all([saving, uploading]);
    expect(server.calls).toEqual(["save@1", "upload:a.txt", "upload:b.txt"]);
    expect(state().draft?.version).toBe(4);
    expect(state().draft?.attachments).toHaveLength(2);
    expect(state().uploading).toBe(0);
    expect(state().conflict).toBe(false);
  });

  it("does not approve while an attachment uploads, nor right after one failed", async () => {
    const { session, api, server, state } = setup();
    const uploading = session.upload([file("a.txt")]);
    expect(await session.approve()).toBe(false);
    expect(state().error).toMatch(/allegati siano caricati/);
    await uploading;

    api.upload.mockImplementationOnce(async () => ({ ok: false, error: "File troppo grande" }));
    await session.upload([file("grande.pdf")]);
    expect(await session.approve()).toBe(false);
    expect(state().error).toMatch(/non è stato caricato/);
    expect(server.calls.filter((c) => c.startsWith("approve"))).toEqual([]);
    // the person looked: the second press approves
    expect(await session.approve()).toBe(true);
  });

  it("notices that somebody else changed the draft meanwhile", async () => {
    const { session, server, state } = setup();
    server.set({ version: 3 });
    await session.upload([file("a.txt")]);
    expect(state().conflict).toBe(true);
  });
});

describe("the assistant", () => {
  const done = (draftId: string): DraftEvent => ({
    type: "done",
    draftId,
    version: 2,
    subject: "Re: Preventivo",
    body: "Testo nuovo",
    notes: [],
    model: "google/example-model",
    costUsd: 0.004,
  });

  it("streams, then shows the written draft and can take the rewrite back", async () => {
    const { session, server, api, events, state } = setup();
    session.toggleNote("Controlla il prezzo");
    const seen: string[] = [];
    api.generate.mockImplementation(async (input, { onEvent }) => {
      expect(input).toMatchObject({ draftId: server.draft.id, revise: true });
      onEvent({ type: "step", step: "Leggo l'email", draftId: server.draft.id });
      onEvent({ type: "delta", text: "Testo " });
      onEvent({ type: "delta", text: "nuovo" });
      seen.push(`${state().generation?.steps.join()}|${state().generation?.text}`);
      server.set({ body: "Testo nuovo", version: 2, aiNotes: [] });
      onEvent(done(server.draft.id));
    });
    expect(await session.generate({ kind: "risposta", tone: "casella", instructions: "breve", revise: true })).toBe(true);
    expect(seen).toEqual(["Leggo l'email|Testo nuovo"]);
    expect(state().fields?.body).toBe("Testo nuovo");
    expect(state().generation).toBeNull();
    expect(state().checked.size).toBe(0);
    expect(events).toContain("generated");
    session.undoAssistant();
    expect(state().fields?.body).toBe("Buongiorno");
    expect(state().undo).toBeNull();
  });

  it("keeps the previous text when it fails and says why", async () => {
    const { session, api, state } = setup();
    api.generate.mockImplementation(async (_input, { onEvent }) => {
      onEvent({ type: "delta", text: "a metà" });
      onEvent({ type: "error", message: "Credito esaurito: ricarica OpenRouter" });
    });
    expect(await session.generate({ kind: "risposta", tone: "casella", instructions: "" })).toBe(false);
    expect(state().generationError).toBe("Credito esaurito: ricarica OpenRouter");
    expect(state().fields?.body).toBe("Buongiorno");
    expect(state().generation).toBeNull();
  });

  it("stops without an error, and refuses a second request meanwhile", async () => {
    const { session, api, state } = setup();
    api.generate.mockImplementation(
      (_input, { signal }) => new Promise<void>((_resolve, reject) => signal!.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    const running = session.generate({ kind: "risposta", tone: "casella", instructions: "" });
    expect(await session.generate({ kind: "risposta", tone: "casella", instructions: "" })).toBe(false);
    session.edit({ body: "mentre scrive" });
    expect(state().fields?.body).toBe("Buongiorno");
    await vi.advanceTimersByTimeAsync(0);
    session.stopGeneration();
    expect(await running).toBe(false);
    expect(state().generationError).toBeNull();
    expect(api.generate).toHaveBeenCalledTimes(1);
  });

  it("writes a first draft from the email", async () => {
    const written = draftView({ body: "Prima bozza" });
    const { api } = fakeServer(written);
    api.generate.mockImplementation(async (input, { onEvent }) => {
      expect(input).toMatchObject({ messageId: "m1", revise: false });
      onEvent(done(written.id));
    });
    const events: SessionEvent[] = [];
    const session = new DraftSession({ api, draft: null, target: { messageId: "m1", accountId: "a1" }, onEvent: (e) => events.push(e) });
    expect(await session.generate({ kind: "risposta", tone: "casella", instructions: "" })).toBe(true);
    expect(session.getSnapshot().draft?.body).toBe("Prima bozza");
    expect(events).toEqual(["created"]);
  });
});

it("remembers the ticks of a draft closed and opened again", () => {
  const { session, server, api } = setup();
  session.toggleNote("Controlla la data");
  const again = new DraftSession({ api, draft: server.draft });
  expect([...again.getSnapshot().checked]).toEqual(["Controlla la data"]);
  expect([...draftMemory(server.draft.id).checked]).toEqual(["Controlla la data"]);
});
