"use client";

import { BookText, Loader2, Send, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import {
  addNoteAction,
  discardReplyAction,
  generateReplyAction,
  openReplyAction,
  saveReplyAction,
  sendReplyAction,
} from "@/app/(app)/assistenza/actions";
import { Attachments } from "@/components/mail/compose/extras";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { fillCanned, type CannedVar } from "@/domain/tickets/text";
import type { ReplyDraftDto } from "@/server/tickets/staff-reply";

export type CannedItem = { id: string; title: string; body: string };
type After = "attesa" | "lavorazione" | "risolto";

const AFTER_LABELS: Record<After, string> = {
  attesa: "Poi: in attesa del cliente",
  lavorazione: "Poi: resta in lavorazione",
  risolto: "Poi: segna come risolta",
};
const MAX_TEXT = 20_000;
const AUTOSAVE_MS = 1500;

/**
 * Reply composer and internal notes. The draft is the Posta's own: it is created when the person
 * starts to write (never empty ones), saved as they type, and sent only through `sendReplyAction`
 * (approval, with the Posta's undo window). The portal footer is shown but not editable.
 * `draft` seeds the editor; later props are ignored unless the editor is still empty, so the 30 s
 * refresh never takes the text away.
 */
export function Composer({
  code,
  footer,
  draft: initial,
  locked,
  canned,
  vars,
  canReply,
  aiAvailable,
}: {
  code: string;
  footer: string;
  draft: ReplyDraftDto | null;
  /** A reply is scheduled, being sent or failed: it shows in the conversation, with Annulla/Riprova. */
  locked: boolean;
  canned: CannedItem[];
  vars: Partial<Record<CannedVar, string>>;
  canReply: boolean;
  aiAvailable: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"risposta" | "nota">("risposta");
  const [draft, setDraft] = useState<ReplyDraftDto | null>(initial);
  const [text, setText] = useState(initial?.text ?? "");
  const [after, setAfter] = useState<After>("attesa");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "send" | "ai" | "note">(null);
  const [saveState, setSaveState] = useState<"ok" | "saving" | "error">("ok");
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [askReplace, setAskReplace] = useState(false);
  const [instructions, setInstructions] = useState("");
  const textId = useId();
  const noteId = useId();

  // the latest values, for the serialised saves
  const latest = useRef({ draft, text });
  useEffect(() => {
    latest.current = { draft, text };
  });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const dirty = useRef(false);
  const timer = useRef<number | null>(null);

  const enqueue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(job, job);
    queue.current = next.catch(() => undefined);
    return next;
  }, []);

  // a draft that appears while nothing is written (the assistant's, or one opened elsewhere)
  useEffect(() => {
    if (initial && !latest.current.draft && !latest.current.text.trim()) {
      setDraft(initial);
      setText(initial.text);
    }
  }, [initial]);

  /** Makes sure the draft exists, then saves the text on screen. Returns the saved draft, or null. */
  const persist = useCallback(
    () =>
      enqueue(async () => {
        const { text: t } = latest.current;
        let d = latest.current.draft;
        if (!d) {
          if (!t.trim()) return null;
          const opened = await openReplyAction(code);
          if (!opened.ok) {
            setError(opened.error);
            setSaveState("error");
            return null;
          }
          d = opened.draft;
          setDraft(d);
          latest.current = { draft: d, text: t };
        }
        if (!dirty.current && d.text === t) return d;
        dirty.current = false;
        setSaveState("saving");
        const r = await saveReplyAction(code, d.id, d.version, t);
        if (!r.ok) {
          setSaveState("error");
          setError(r.error);
          if (r.stale) setStale(true);
          dirty.current = true;
          return null;
        }
        setError(null);
        setSaveState("ok");
        // keep what the person typed meanwhile; only the version and files come from the server
        const merged = { ...r.draft, text: latest.current.text };
        setDraft(merged);
        latest.current = { draft: merged, text: latest.current.text };
        return merged;
      }),
    [code, enqueue],
  );

  const edit = (value: string) => {
    setText(value.slice(0, MAX_TEXT));
    dirty.current = true;
    setAskReplace(false);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void persist(), AUTOSAVE_MS);
  };
  useEffect(() => () => void (timer.current && window.clearTimeout(timer.current)), []);

  const generate = async () => {
    setBusy("ai");
    setError(null);
    if (timer.current) window.clearTimeout(timer.current);
    const r = await generateReplyAction(code, { instructions: instructions.trim() || undefined });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    dirty.current = false;
    setDraft(r.draft);
    setText(r.draft.text);
    setAskReplace(false);
    toast.success("Bozza pronta: controllala prima di inviare");
  };
  const wantGenerate = () => {
    const edited = text.trim() && !(draft?.untouchedAi && draft.text === text);
    if (edited && !askReplace) return setAskReplace(true);
    void generate();
  };

  const send = async () => {
    if (!text.trim()) return setError("Scrivi il testo della risposta");
    setBusy("send");
    setError(null);
    if (timer.current) window.clearTimeout(timer.current);
    const saved = await persist();
    const d = saved ?? latest.current.draft;
    if (!d) return void setBusy(null);
    const r = await sendReplyAction({ ticket: code, draftId: d.id, version: d.version, text: latest.current.text, after });
    setBusy(null);
    if (!r.ok) {
      if (r.stale) setStale(true);
      return setError(r.error);
    }
    toast.success("Risposta in invio: puoi annullare per qualche secondo");
    dirty.current = false;
    setDraft(null);
    setText("");
    router.refresh();
  };

  const discard = async () => {
    if (!draft) return setText("");
    const r = await discardReplyAction(code, draft.id);
    if (!r.ok) return setError(r.error);
    dirty.current = false;
    setDraft(null);
    setText("");
    router.refresh();
  };

  const reload = async () => {
    const r = await openReplyAction(code);
    if (!r.ok) return setError(r.error);
    setStale(false);
    setError(null);
    dirty.current = false;
    setDraft(r.draft);
    setText(r.draft.text);
  };

  const upload = async (files: File[]) => {
    setError(null);
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const saved = await persist();
        const d = saved ?? latest.current.draft;
        if (!d) throw new Error("no draft");
        const form = new FormData();
        form.append("file", file);
        const res = await fetch(`/api/posta/bozze/${encodeURIComponent(d.id)}/allegati`, { method: "POST", body: form });
        const out = (await res.json().catch(() => null)) as { ok: boolean; error?: string; attachments?: ReplyDraftDto["attachments"]; version?: number } | null;
        if (!out?.ok) setError(out?.error ?? "Caricamento non riuscito: riprova");
        else {
          const next = { ...d, attachments: out.attachments ?? d.attachments, version: out.version ?? d.version };
          setDraft(next);
          latest.current = { draft: next, text: latest.current.text };
        }
      } catch {
        setError("Caricamento non riuscito: riprova");
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  const removeFile = async (id: string) => {
    const d = latest.current.draft;
    if (!d) return;
    try {
      const res = await fetch(`/api/posta/bozze/${encodeURIComponent(d.id)}/allegati/${encodeURIComponent(id)}`, { method: "DELETE" });
      const out = (await res.json().catch(() => null)) as { ok: boolean; error?: string; attachments?: ReplyDraftDto["attachments"]; version?: number } | null;
      if (!out?.ok) return setError(out?.error ?? "Non sono riuscito a togliere l'allegato");
      const next = { ...d, attachments: out.attachments ?? [], version: out.version ?? d.version };
      setDraft(next);
      latest.current = { draft: next, text: latest.current.text };
    } catch {
      setError("Non sono riuscito a togliere l'allegato");
    }
  };

  const addNote = async () => {
    setBusy("note");
    const r = await addNoteAction(code, note);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setNote("");
    setError(null);
    toast.success("Nota aggiunta");
    router.refresh();
  };

  // «Chiedi al cliente» in the side panel adds its questions to the reply
  const editRef = useRef(edit);
  useEffect(() => {
    editRef.current = edit;
  });
  useEffect(() => {
    const onInsert = (e: Event) => {
      const add = (e as CustomEvent<string>).detail;
      if (typeof add !== "string" || !add) return;
      setTab("risposta");
      const current = latest.current.text;
      editRef.current(current.trim() ? `${current.replace(/\s+$/, "")}\n\n${add}` : add);
    };
    window.addEventListener("assistenza:inserisci", onInsert);
    return () => window.removeEventListener("assistenza:inserisci", onInsert);
  }, []);

  const insertCanned = (c: CannedItem) => {
    const body = fillCanned(c.body, vars);
    edit(text.trim() ? `${text.replace(/\s+$/, "")}\n\n${body}` : body);
  };

  return (
    <section aria-label="Rispondi" className="mt-6 rounded-xl border bg-card p-3 sm:p-4">
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList>
          {/* aria-controls={undefined}: the panels are rendered below, outside <Tabs>, so Radix's default points nowhere */}
          <TabsTrigger value="risposta" aria-controls={undefined}>Rispondi al cliente</TabsTrigger>
          <TabsTrigger value="nota" aria-controls={undefined}>Nota interna</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "nota" ? (
        <div className="mt-3 space-y-2">
          <label htmlFor={noteId} className="text-xs text-muted-foreground">Visibile solo allo staff, mai al cliente.</label>
          <Textarea id={noteId} value={note} onChange={(e) => setNote(e.target.value)} rows={4} maxLength={5000} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button disabled={busy === "note" || !note.trim()} onClick={addNote}>Aggiungi nota</Button>
        </div>
      ) : !canReply ? (
        <p className="mt-3 text-sm text-muted-foreground">Non si può rispondere a questa richiesta (spam, unita o non ancora confermata).</p>
      ) : locked ? (
        <p className="mt-3 text-sm text-muted-foreground" role="status">
          C&apos;è una risposta in invio o con un errore: la trovi nella conversazione, con «Annulla» o «Riprova». Poi potrai scriverne un&apos;altra.
        </p>
      ) : (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {aiAvailable && (
              <>
                <Input
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Indicazioni per la bozza (facoltative)"
                  aria-label="Indicazioni per la bozza AI"
                  maxLength={500}
                  className="h-11 min-w-0 flex-1 basis-48 md:h-8"
                />
                <Button variant="outline" size="sm" className="h-11 md:h-8" disabled={busy !== null} onClick={wantGenerate}>
                  {busy === "ai" ? <Loader2 aria-hidden className="animate-spin" /> : <Sparkles aria-hidden />} Bozza AI
                </Button>
              </>
            )}
            {canned.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-11 md:h-8">
                    <BookText aria-hidden /> Risposte pronte
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
                  <DropdownMenuLabel>Inserisci nel testo</DropdownMenuLabel>
                  {canned.map((c) => (
                    <DropdownMenuItem key={c.id} onSelect={() => insertCanned(c)}>{c.title}</DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          {askReplace && (
            <p role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-mail-important/40 bg-mail-important/10 px-3 py-2 text-sm">
              Il testo che hai scritto verrà sostituito dalla bozza.
              <Button size="sm" onClick={() => void generate()}>Sostituisci</Button>
              <Button size="sm" variant="ghost" onClick={() => setAskReplace(false)}>Tieni il mio testo</Button>
            </p>
          )}
          {draft && draft.notes.length > 0 && draft.untouchedAi && (
            <ul className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              {draft.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <label htmlFor={textId} className="sr-only">Testo della risposta</label>
          <Textarea id={textId} value={text} onChange={(e) => edit(e.target.value)} rows={8} placeholder="Scrivi la risposta al cliente" disabled={busy === "ai"} />
          <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs break-words whitespace-pre-wrap text-muted-foreground">{footer}</p>
          <Attachments attachments={draft?.attachments ?? []} uploading={uploading} disabled={busy !== null} onAdd={(f) => void upload(f)} onRemove={(id) => void removeFile(id)} />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}{" "}
              {stale && (
                <Button variant="link" size="sm" className="h-auto p-0" onClick={() => void reload()}>
                  Ricarica la bozza
                </Button>
              )}
            </p>
          )}
          <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 -mx-3 flex flex-wrap items-center gap-2 bg-card/95 px-3 py-2 backdrop-blur sm:static sm:mx-0 sm:p-0 md:bottom-0">
            <Select value={after} onValueChange={(v) => setAfter(v as After)}>
              <SelectTrigger className="h-11 w-auto min-w-52 md:h-9" aria-label="Cosa succede dopo l'invio"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(AFTER_LABELS) as After[]).map((k) => (
                  <SelectItem key={k} value={k}>{AFTER_LABELS[k]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button className="h-11 md:h-9" disabled={busy !== null || uploading > 0 || !text.trim()} onClick={send}>
              {busy === "send" ? <Loader2 aria-hidden className="animate-spin" /> : <Send aria-hidden />} Invia
            </Button>
            <Button variant="ghost" className="h-11 md:h-9" disabled={busy !== null || (!draft && !text)} onClick={() => void discard()}>Scarta</Button>
            <span className="ml-auto text-xs text-muted-foreground" aria-live="polite">
              {saveState === "saving" ? "Salvo…" : saveState === "error" ? "Non salvata" : draft ? "Bozza salvata" : ""}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
