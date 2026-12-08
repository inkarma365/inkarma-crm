/**
 * The life of one draft in the browser, without React: local edits, autosave, optimistic versions,
 * attachments, generation, approval and the wait for the send. Everything that changes the draft on
 * the server goes through one queue, so an upload never runs beside an autosave and nothing is
 * approved before the text on screen is saved. The only way to send is `approve` (or `retrySend`,
 * which restores an approval already given).
 */
import type { DraftKind, DraftStatus, DraftTone } from "@/domain/mail/types";
import type { DraftGenerateInput, DraftUpdateInput } from "@/domain/mail/validation";
import type { Locale } from "@/i18n/locales";
import mailCompose from "@/i18n/messages/mail-compose";
import { tFor } from "@/i18n/translate";
import { type DraftEvent, type GenerateOptions } from "./stream";
import type { DraftReply, DraftView, Failure, Fields } from "./types";

export const AUTOSAVE_MS = 3000;
/** The Italian text; the session says it in its own language (`options.locale`). */
export const OFFLINE = tFor(mailCompose, "it")("errors.offline");

type AttachmentReply = { ok: true; attachments: DraftView["attachments"]; version: number } | Failure;

export type DraftApi = {
  load(id: string): Promise<DraftReply>;
  save(id: string, version: number, patch: Omit<DraftUpdateInput, "version">): Promise<DraftReply>;
  approve(id: string, version: number, sendAt?: number): Promise<DraftReply>;
  cancel(id: string): Promise<DraftReply>;
  retry(id: string): Promise<DraftReply>;
  discard(id: string): Promise<{ ok: true } | Failure>;
  upload(id: string, file: File, locale?: Locale): Promise<AttachmentReply>;
  removeAttachment(id: string, attachmentId: string, locale?: Locale): Promise<AttachmentReply>;
  generate(input: DraftGenerateInput, options: GenerateOptions): Promise<void>;
};

/** The email to answer when there is no draft yet. */
export type GenerationTarget = { messageId: string; accountId: string };

export type GenerateParams = {
  kind: DraftKind;
  instructions: string;
  tone: DraftTone;
  model?: string;
  skillIds?: string[];
  /** Rewrite the current text following the instructions. */
  revise?: boolean;
};

export type SessionEvent = "created" | "generated" | "approved" | "cancelled" | "sent" | "failed" | "discarded" | "saved";

export type Generation = { steps: string[]; text: string };

export type SessionState = {
  draft: DraftView | null;
  fields: Fields | null;
  /** Text or recipients on screen that the server does not have yet. */
  dirty: boolean;
  /** The person changed the assistant's draft. */
  edited: boolean;
  saving: boolean;
  saveError: string | null;
  /** The draft changed elsewhere: nothing is saved until the person chooses. */
  conflict: boolean;
  busy: "approving" | "cancelling" | "retrying" | "discarding" | null;
  uploading: number;
  error: string | null;
  generation: Generation | null;
  generationError: string | null;
  checked: ReadonlySet<string>;
  /** What the assistant's last rewrite replaced, if it can still be taken back. */
  undo: { subject: string; body: string } | null;
  /** Server clock minus browser clock. */
  clockOffset: number;
  discarded: boolean;
};

/** Kept for the whole tab: a draft closed and reopened keeps its ticks and instructions. */
type Memory = { checked: Set<string>; undo: SessionState["undo"]; instructions?: string };
const memory = new Map<string, Memory>();
const flushes = new Map<string, Promise<unknown>>();

export function draftMemory(id: string): Memory {
  let entry = memory.get(id);
  if (!entry) memory.set(id, (entry = { checked: new Set(), undo: null }));
  return entry;
}

/**
 * The save still running for a draft that was just closed or handed over to a window: wait for it
 * before loading the draft. Without an id (a reply opened by its email), every running one.
 */
export const pendingFlush = (id?: string): Promise<unknown> =>
  id ? (flushes.get(id) ?? Promise.resolve()) : Promise.all([...flushes.values()]);

export const isEditable = (status: DraftStatus) => status === "bozza" || status === "da_approvare" || status === "errore";
const isPending = (status: DraftStatus) => status === "programmata" || status === "in_invio" || status === "generazione";

export const fieldsOf = (d: DraftView): Fields => ({
  accountId: d.accountId,
  to: d.to,
  cc: d.cc,
  bcc: d.bcc,
  subject: d.subject,
  body: d.body,
});

const FIELD_KEYS = ["accountId", "to", "cc", "bcc", "subject", "body"] as const;

export function patchBetween(saved: Fields, current: Fields): Omit<DraftUpdateInput, "version"> {
  return Object.fromEntries(
    FIELD_KEYS.filter((k) => JSON.stringify(saved[k]) !== JSON.stringify(current[k])).map((k) => [k, current[k]]),
  );
}

const differs = (a: Fields, b: Fields) => Object.keys(patchBetween(a, b)).length > 0;

export type SessionOptions = {
  api: DraftApi;
  draft: DraftView | null;
  /** Server time of that draft. */
  now?: number;
  target?: GenerationTarget;
  onEvent?: (event: SessionEvent, draft: DraftView | null) => void;
  /** The language of the messages the session writes (default Italian). */
  locale?: Locale;
};

export class DraftSession {
  private state: SessionState;
  private saved: Fields | null = null;
  private listeners = new Set<() => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private autosave: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setTimeout> | null = null;
  private polls = 0;
  private abort: AbortController | null = null;
  private attached = true;
  private invalid = new Map<string, string>();
  /** An upload failed since the last approval attempt: the person must look before approving. */
  private uploadFailed = false;

  private get t() {
    return tFor(mailCompose, this.options.locale ?? "it");
  }

  constructor(private options: SessionOptions) {
    this.state = {
      draft: null,
      fields: null,
      dirty: false,
      edited: false,
      saving: false,
      saveError: null,
      conflict: false,
      busy: null,
      uploading: 0,
      error: null,
      generation: null,
      generationError: null,
      checked: new Set(),
      undo: null,
      clockOffset: 0,
      discarded: false,
    };
    if (options.draft) this.adopt(options.draft, options.now ?? Date.now());
  }

  // ── Store ──────────────────────────────────────────────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SessionState => this.state;

  private set(patch: Partial<SessionState>): void {
    const next = { ...this.state, ...patch };
    next.dirty = !!(next.fields && this.saved && differs(this.saved, next.fields));
    const { draft } = next;
    next.edited =
      !!draft &&
      draft.origin === "ai" &&
      (draft.editedByUser || (!!next.fields && differs(fieldsOf(draft), next.fields)));
    this.state = next;
    this.listeners.forEach((l) => l());
  }

  private emit(event: SessionEvent): void {
    this.options.onEvent?.(event, this.state.draft);
  }

  /** Takes the server's draft. Local changes not yet saved are kept unless `replace`. */
  private adopt(draft: DraftView, now: number, { replace = false } = {}): void {
    const keep = !replace && this.state.dirty;
    const server = fieldsOf(draft);
    if (!keep) this.saved = server;
    const kept = draftMemory(draft.id);
    this.set({
      draft,
      fields: keep ? this.state.fields : server,
      clockOffset: now - Date.now(),
      checked: kept.checked,
      undo: kept.undo,
    });
  }

  /** One change of the server's draft at a time, in order. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.chain.then(job, job);
    this.chain = result.catch(() => {});
    return result;
  }

  private async call<T>(request: () => Promise<T>): Promise<T | Failure> {
    try {
      return await request();
    } catch {
      return { ok: false, error: this.t("errors.offline") };
    }
  }

  // ── Mounting ───────────────────────────────────────────────────────────────────────────────

  /** Whether a screen is showing this draft. */
  isAttached = (): boolean => this.attached;

  attach = (): void => {
    this.attached = true;
    if (this.state.dirty) this.scheduleAutosave();
    this.schedulePoll();
  };

  /** The screen is closing: what is not saved is saved now. A running generation goes on. */
  detach = (): void => {
    this.attached = false;
    this.clearTimers();
    void this.flush();
  };

  /** Saves now, and lets another screen opening this draft wait for it (`pendingFlush`). */
  flush = (): Promise<boolean> => {
    const id = this.state.draft?.id;
    if (!id || !this.state.dirty || this.state.discarded || this.state.conflict) return Promise.resolve(true);
    const flush = this.save().finally(() => {
      if (flushes.get(id) === flush) flushes.delete(id);
    });
    flushes.set(id, flush);
    return flush;
  };

  private clearTimers(): void {
    if (this.autosave) clearTimeout(this.autosave);
    if (this.poll) clearTimeout(this.poll);
    this.autosave = this.poll = null;
  }

  // ── Editing and saving ─────────────────────────────────────────────────────────────────────

  private writable(): boolean {
    const { draft, busy, generation, discarded } = this.state;
    return !!draft && isEditable(draft.status) && busy !== "approving" && busy !== "discarding" && !generation && !discarded;
  }

  edit = (patch: Partial<Fields>): void => {
    if (!this.writable() || !this.state.fields) return;
    this.set({ fields: { ...this.state.fields, ...patch }, error: null });
    this.scheduleAutosave();
  };

  /** Text left in a recipient field that is not an address (null clears it): approval waits for it. */
  setInvalid = (field: string, text: string | null): void => {
    if (text) this.invalid.set(field, text);
    else this.invalid.delete(field);
  };

  private scheduleAutosave(): void {
    if (this.autosave) clearTimeout(this.autosave);
    this.autosave = setTimeout(() => void this.save(), AUTOSAVE_MS);
  }

  save = (): Promise<boolean> => this.enqueue(() => this.doSave());

  private async doSave(): Promise<boolean> {
    const { draft, fields, conflict, discarded } = this.state;
    if (!draft || !fields || !this.saved || discarded) return true;
    if (!this.state.dirty) return true;
    if (conflict || !isEditable(draft.status)) return false;
    this.set({ saving: true });
    const sent = fields;
    const reply = await this.call(() => this.options.api.save(draft.id, draft.version, patchBetween(this.saved!, sent)));
    if (!reply.ok) {
      this.set({ saving: false, conflict: !!reply.stale, saveError: reply.stale ? null : reply.error });
      return false;
    }
    // the fields on screen stay as typed (the server trims): what was sent counts as saved
    this.saved = sent;
    this.set({ draft: reply.draft, saving: false, saveError: null, clockOffset: reply.now - Date.now() });
    this.emit("saved");
    return true;
  }

  /** After a conflict: take the other version. */
  reload = (): Promise<void> =>
    this.enqueue(async () => {
      const { draft } = this.state;
      if (!draft) return;
      const reply = await this.call(() => this.options.api.load(draft.id));
      if (!reply.ok) return this.set({ error: reply.error });
      this.set({ conflict: false, saveError: null, error: null });
      this.adopt(reply.draft, reply.now, { replace: true });
      this.schedulePoll();
    });

  /** After a conflict: write the text on screen over the other version. */
  keepMine = (): Promise<boolean> =>
    this.enqueue(async () => {
      const { draft } = this.state;
      if (!draft) return false;
      const reply = await this.call(() => this.options.api.load(draft.id));
      if (!reply.ok) {
        this.set({ error: reply.error });
        return false;
      }
      this.saved = fieldsOf(reply.draft);
      this.set({ draft: reply.draft, conflict: false, saveError: null, error: null });
      return this.doSave();
    });

  // ── Notes to verify ────────────────────────────────────────────────────────────────────────

  toggleNote = (note: string): void => {
    const { draft } = this.state;
    if (!draft) return;
    const checked = new Set(this.state.checked);
    if (!checked.delete(note)) checked.add(note);
    draftMemory(draft.id).checked = checked;
    this.set({ checked });
  };

  // ── Attachments ────────────────────────────────────────────────────────────────────────────

  private async changeAttachments(request: (id: string) => Promise<AttachmentReply>): Promise<boolean> {
    const { draft, discarded } = this.state;
    if (!draft || discarded) return false;
    const reply = await this.call(() => request(draft.id));
    if (!reply.ok) {
      this.set({ error: reply.error });
      return false;
    }
    // more than one step ahead: somebody else changed the draft meanwhile
    const conflict = reply.version > draft.version + 1;
    this.set({
      conflict: conflict || this.state.conflict,
      draft: {
        ...draft,
        attachments: reply.attachments,
        version: reply.version,
        status: draft.status === "errore" ? "bozza" : draft.status,
        error: null,
      },
    });
    return true;
  }

  upload = async (files: File[]): Promise<void> => {
    if (!this.writable() || !files.length) return;
    this.set({ uploading: this.state.uploading + files.length, error: null });
    await Promise.all(
      files.map((file) =>
        this.enqueue(async () => {
          if (!(await this.changeAttachments((id) => this.options.api.upload(id, file, this.options.locale)))) this.uploadFailed = true;
          this.set({ uploading: this.state.uploading - 1 });
        }),
      ),
    );
  };

  removeAttachment = (attachmentId: string): Promise<boolean> => {
    if (!this.writable()) return Promise.resolve(false);
    this.set({ error: null });
    return this.enqueue(() => this.changeAttachments((id) => this.options.api.removeAttachment(id, attachmentId, this.options.locale)));
  };

  // ── Approval and send ──────────────────────────────────────────────────────────────────────

  /** «Approva e invia»; `sendAt` for «Invia più tardi». Saves first: a failed save approves nothing. */
  approve = (sendAt?: Date): Promise<boolean> => {
    if (!this.writable() || this.state.conflict) return Promise.resolve(false);
    // the button is disabled meanwhile; Ctrl+Enter must not approve a letter missing an attachment
    if (this.state.uploading > 0) {
      this.set({ error: this.t("errors.waitAttachments") });
      return Promise.resolve(false);
    }
    const wrong = this.invalid.values().next().value;
    if (wrong) {
      this.set({ error: this.t("errors.invalidAddress", { address: wrong }) });
      return Promise.resolve(false);
    }
    this.clearTimers();
    this.set({ busy: "approving", error: null });
    return this.enqueue(async () => {
      try {
        if (this.uploadFailed) {
          this.uploadFailed = false;
          this.set({ error: this.t("errors.attachmentFailed") });
          return false;
        }
        if (!(await this.doSave())) {
          this.set({
            error: this.state.saveError
              ? this.t("errors.notApprovedDetail", { detail: this.state.saveError })
              : this.t("errors.notApproved"),
          });
          return false;
        }
        const draft = this.state.draft!;
        const reply = await this.call(() => this.options.api.approve(draft.id, draft.version, sendAt?.getTime()));
        if (!reply.ok) {
          this.set({ error: reply.error, conflict: !!reply.stale });
          return false;
        }
        this.polls = 0;
        this.adopt(reply.draft, reply.now, { replace: true });
        this.emit("approved");
        this.schedulePoll();
        return true;
      } finally {
        this.set({ busy: null });
      }
    });
  };

  private action(
    busy: "cancelling" | "retrying",
    request: (id: string) => Promise<DraftReply>,
    event: SessionEvent,
  ): Promise<boolean> {
    const { draft } = this.state;
    if (!draft || this.state.busy) return Promise.resolve(false);
    this.set({ busy, error: null });
    return this.enqueue(async () => {
      try {
        const reply = await this.call(() => request(draft.id));
        if (!reply.ok) {
          this.set({ error: reply.error });
          // too late to cancel, or changed elsewhere: show where the draft really is
          const current = await this.call(() => this.options.api.load(draft.id));
          if (current.ok) this.adopt(current.draft, current.now);
          return false;
        }
        this.polls = 0;
        this.adopt(reply.draft, reply.now, { replace: true });
        this.emit(event);
        return true;
      } finally {
        this.set({ busy: null });
        this.schedulePoll();
      }
    });
  }

  cancelSend = (): Promise<boolean> => this.action("cancelling", (id) => this.options.api.cancel(id), "cancelled");
  retrySend = (): Promise<boolean> => this.action("retrying", (id) => this.options.api.retry(id), "approved");

  discard = (): Promise<boolean> => {
    const { draft } = this.state;
    if (!draft || this.state.busy) return Promise.resolve(false);
    this.clearTimers();
    this.set({ busy: "discarding", error: null });
    return this.enqueue(async () => {
      const reply = await this.call(() => this.options.api.discard(draft.id));
      if (!reply.ok) {
        this.set({ busy: null, error: reply.error });
        return false;
      }
      memory.delete(draft.id);
      this.set({ busy: null, discarded: true, fields: this.saved });
      this.emit("discarded");
      return true;
    });
  };

  // ── Waiting for the send (or for the assistant writing elsewhere) ──────────────────────────

  /** Milliseconds until the scheduled time, by the server's clock. */
  remainingMs(now: number = Date.now()): number {
    const { draft, clockOffset } = this.state;
    return draft?.sendAt ? draft.sendAt.getTime() - (now + clockOffset) : 0;
  }

  private schedulePoll(): void {
    if (this.poll) clearTimeout(this.poll);
    this.poll = null;
    const { draft, generation, discarded } = this.state;
    if (!this.attached || !draft || generation || discarded || !isPending(draft.status)) return;
    const remaining = draft.status === "programmata" ? this.remainingMs() : 0;
    // soon after the time passes; later less often (a stopped worker must not be hammered)
    const delay = remaining > 0 ? Math.min(remaining + 700, 60_000) : this.polls < 15 ? 2000 : 10_000;
    this.poll = setTimeout(() => void this.refresh(), delay);
  }

  /** Reads the draft again and reports a send that happened. */
  refresh = (): Promise<void> =>
    this.enqueue(async () => {
      const { draft, discarded } = this.state;
      if (!draft || discarded) return;
      const reply = await this.call(() => this.options.api.load(draft.id));
      if (this.remainingMs() <= 0) this.polls++;
      if (reply.ok) {
        const before = draft.status;
        this.adopt(reply.draft, reply.now, { replace: !isEditable(reply.draft.status) });
        if (reply.draft.status !== before) {
          if (reply.draft.status === "inviata") this.emit("sent");
          if (reply.draft.status === "errore") this.emit("failed");
        }
      }
      this.schedulePoll();
    });

  // ── The assistant ──────────────────────────────────────────────────────────────────────────

  generate = async (params: GenerateParams): Promise<boolean> => {
    const { draft, generation, busy } = this.state;
    const { target } = this.options;
    if (generation || busy || (draft ? !isEditable(draft.status) : !target)) return false;
    this.clearTimers();
    const before = draft && this.state.fields?.body.trim() ? { subject: this.state.fields.subject, body: this.state.fields.body } : null;
    this.abort = new AbortController();
    const { signal } = this.abort;
    // from here on the form is read-only and a second request is refused
    this.set({ generation: { steps: [], text: "" }, generationError: null, error: null });

    return this.enqueue(async () => {
      if (draft && !(await this.doSave())) {
        this.abort = null;
        this.set({ generation: null, generationError: this.t("errors.saveFirst") });
        return false;
      }
      const current = this.state.draft;
      let done: Extract<DraftEvent, { type: "done" }> | null = null;
      let failure: string | null = null;
      const onEvent = (event: DraftEvent) => {
        const running = this.state.generation;
        if (!running) return;
        if (event.type === "step") {
          if (running.steps.at(-1) !== event.step) this.set({ generation: { ...running, steps: [...running.steps, event.step] } });
        } else if (event.type === "delta") this.set({ generation: { ...running, text: running.text + event.text } });
        else if (event.type === "done") done = event;
        else failure = event.message;
      };
      const input: DraftGenerateInput = {
        ...params,
        revise: !!params.revise && !!draft,
        ...(draft ? { draftId: draft.id } : { messageId: target!.messageId }),
      };
      try {
        await this.options.api.generate(input, { onEvent, signal, locale: this.options.locale });
        if (!done && !failure && !signal.aborted) failure = this.t("errors.connectionLost");
      } catch {
        if (!signal.aborted) failure = this.t("errors.generationFailed");
      }
      this.abort = null;
      const result = done as Extract<DraftEvent, { type: "done" }> | null;

      if (result) {
        if (draft) {
          const entry = draftMemory(draft.id);
          entry.checked = new Set();
          entry.undo = before;
        }
        let reply = await this.call(() => this.options.api.load(result.draftId));
        if (!reply.ok && current) {
          // the text arrived: show it even if the refresh did not
          const { type: _type, draftId: _id, notes, ...written } = result;
          void _type;
          void _id;
          const next = { ...current, ...written, aiNotes: notes, origin: "ai" as const, status: "da_approvare" as const, editedByUser: false };
          reply = { ok: true, draft: next, now: Date.now() + this.state.clockOffset };
        }
        if (reply.ok) this.adopt(reply.draft, reply.now, { replace: true });
        else failure = reply.error;
        this.set({ generation: null, generationError: failure });
        if (reply.ok) this.emit(draft ? "generated" : "created");
        return reply.ok;
      }

      // nothing written: the previous text stays (the server restores the row)
      if (draft) {
        let reply = await this.call(() => this.options.api.load(draft.id));
        for (let i = 0; i < 5 && reply.ok && reply.draft.status === "generazione"; i++) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          reply = await this.call(() => this.options.api.load(draft.id));
        }
        if (reply.ok) this.adopt(reply.draft, reply.now);
      }
      this.set({ generation: null, generationError: failure });
      this.schedulePoll();
      return false;
    });
  };

  /** «Interrompi» */
  stopGeneration = (): void => this.abort?.abort();

  /** «Annulla l'ultima modifica dell'assistente» */
  undoAssistant = (): void => {
    const { undo, draft } = this.state;
    if (!undo || !draft || !this.writable()) return;
    draftMemory(draft.id).undo = null;
    this.set({ undo: null });
    this.edit(undo);
  };
}
