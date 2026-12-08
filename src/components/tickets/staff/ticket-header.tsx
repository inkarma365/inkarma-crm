"use client";

import { ArrowLeft, CheckCheck, ListTodo, MoreHorizontal, ShieldAlert, ShieldCheck, Merge } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { createTaskAction, mergeAction, mergePreviewAction, notSpamAction, spamAction, updateTicketAction, type TicketPatchInput } from "@/app/(app)/assistenza/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  type TicketCategory,
  type TicketPriority,
  type TicketStatus,
} from "@/domain/tickets/types";

export type HeaderData = {
  id: string;
  code: string;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  category: TicketCategory;
  assigneeId: string | null;
  tags: string[];
  merged: boolean;
  /** The domain of the sender can be blocked (not a public mail provider). */
  blockableDomain: string | null;
  requesterEmail: string;
  /** Never-confirmed web request seen by an administrator: only spam / not-spam. */
  restricted?: boolean;
  assignees: { id: string; name: string }[];
};

const STATUS_CHOICES: TicketStatus[] = ["nuovo", "in_lavorazione", "in_attesa_cliente", "risolto", "chiuso"];
const NONE = "__nessuno";

/** Title block of a ticket: editable subject and fields, and the menu of the less common actions. */
export function TicketHeader({ data }: { data: HeaderData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [subject, setSubject] = useState(data.subject);
  const [tags, setTags] = useState(data.tags.join(", "));
  const [dialog, setDialog] = useState<"unisci" | "spam" | null>(null);
  const subjectId = useId();
  const tagsId = useId();
  const locked = data.merged || data.status === "spam";

  const save = (patch: TicketPatchInput, done?: string) =>
    start(async () => {
      const r = await updateTicketAction(data.code, patch);
      if (!r.ok) {
        toast.error(r.error);
        setSubject(data.subject);
        setTags(data.tags.join(", "));
        return;
      }
      if (done) toast.success(done);
      router.refresh();
    });

  const saveSubject = () => {
    const v = subject.trim();
    if (v && v !== data.subject) save({ subject: v });
    else setSubject(data.subject);
  };
  const saveTags = () => {
    const list = tags.split(",").map((t) => t.trim()).filter(Boolean);
    if (list.join("\n") !== data.tags.join("\n")) save({ tags: list });
  };

  return (
    <header className="mb-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <Link href="/assistenza" className="inline-flex h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:h-8">
          <ArrowLeft aria-hidden className="size-4" /> Assistenza
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label="Altre azioni" className="size-11 md:size-8">
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!data.restricted && !locked && data.status !== "risolto" && data.status !== "chiuso" && (
              <DropdownMenuItem onSelect={() => save({ status: "risolto" }, "Richiesta risolta")}>
                <CheckCheck aria-hidden /> Segna come risolta
              </DropdownMenuItem>
            )}
            {!data.restricted && (
            <DropdownMenuItem
              onSelect={() =>
                start(async () => {
                  const r = await createTaskAction(data.code);
                  if (r.ok) toast.success("Attività creata");
                  else toast.error(r.error);
                })
              }
            >
              <ListTodo aria-hidden /> Crea attività
            </DropdownMenuItem>
            )}
            {!data.merged && !data.restricted && (
              <DropdownMenuItem onSelect={() => setDialog("unisci")}>
                <Merge aria-hidden /> Unisci a un&apos;altra richiesta
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {data.status === "spam" ? (
              <DropdownMenuItem
                onSelect={() =>
                  start(async () => {
                    const r = await notSpamAction(data.code);
                    if (r.ok) {
                      toast.success("Non è spam");
                      router.refresh();
                    } else toast.error(r.error);
                  })
                }
              >
                <ShieldCheck aria-hidden /> Non è spam
              </DropdownMenuItem>
            ) : (
              !data.merged && (
                <DropdownMenuItem onSelect={() => setDialog("spam")}>
                  <ShieldAlert aria-hidden /> Segna come spam
                </DropdownMenuItem>
              )
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <p className="font-mono text-xs text-muted-foreground">{data.code}</p>
      <Label htmlFor={subjectId} className="sr-only">Oggetto</Label>
      <Input
        id={subjectId}
        value={subject}
        disabled={locked || pending}
        maxLength={200}
        onChange={(e) => setSubject(e.target.value)}
        onBlur={saveSubject}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="h-auto border-transparent px-1 py-1 text-xl font-semibold tracking-tight shadow-none hover:border-input focus-visible:border-ring md:text-xl"
      />

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Field label="Stato">
          <Select value={data.status} disabled={locked || pending} onValueChange={(v) => save({ status: v as TicketStatus })}>
            <SelectTrigger aria-label="Stato" className="h-11 w-full md:h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              {STATUS_CHOICES.map((s) => (
                <SelectItem key={s} value={s}>{TICKET_STATUS_LABELS[s]}</SelectItem>
              ))}
              {!STATUS_CHOICES.includes(data.status) && <SelectItem value={data.status} disabled>{TICKET_STATUS_LABELS[data.status]}</SelectItem>}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Priorità">
          <Select value={String(data.priority)} disabled={locked || pending} onValueChange={(v) => save({ priority: Number(v) as TicketPriority })}>
            <SelectTrigger aria-label="Priorità" className="h-11 w-full md:h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[...TICKET_PRIORITIES].reverse().map((p) => (
                <SelectItem key={p} value={String(p)}>{TICKET_PRIORITY_LABELS[p]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Categoria">
          <Select value={data.category} disabled={locked || pending} onValueChange={(v) => save({ category: v as TicketCategory })}>
            <SelectTrigger aria-label="Categoria" className="h-11 w-full md:h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              {TICKET_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>{TICKET_CATEGORY_LABELS[c]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Assegnata a">
          <Select value={data.assigneeId ?? NONE} disabled={locked || pending} onValueChange={(v) => save({ assigneeId: v === NONE ? null : v })}>
            <SelectTrigger aria-label="Assegnata a" className="h-11 w-full md:h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Nessuno</SelectItem>
              {data.assignees.map((a) => (
                <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="mt-2">
        <Label htmlFor={tagsId} className="mb-1 block text-xs text-muted-foreground">Etichette (separate da virgola)</Label>
        <Input id={tagsId} value={tags} disabled={locked || pending} onChange={(e) => setTags(e.target.value)} onBlur={saveTags} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} className="h-11 md:h-8" />
      </div>

      <MergeDialog open={dialog === "unisci"} onClose={() => setDialog(null)} code={data.code} />
      <SpamDialog open={dialog === "spam"} onClose={() => setDialog(null)} data={data} />
    </header>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

type Preview = { code: string; subject: string; requesterName: string; requesterEmail: string; messageCount: number; sameRequester: boolean };

function MergeDialog({ open, onClose, code }: { open: boolean; onClose: () => void; code: string }) {
  const router = useRouter();
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = useId();
  const blocked = !!preview && !preview.sameRequester;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Unisci a un&apos;altra richiesta</DialogTitle>
          <DialogDescription>
            I messaggi e gli allegati di {code} passano alla richiesta che scegli; {code} si chiude e porta lì. Si uniscono solo richieste dello
            stesso cliente (stesso indirizzo email). L&apos;operazione non si annulla.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor={id}>Codice della richiesta di destinazione</Label>
        <div className="flex gap-2">
          <Input
            id={id}
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setPreview(null);
              setError(null);
            }}
            placeholder="T-1004"
            autoComplete="off"
            aria-invalid={!!error || blocked}
            className="h-11 md:h-9"
          />
          <Button
            variant="outline"
            disabled={pending || !target.trim()}
            onClick={() =>
              start(async () => {
                setError(null);
                setPreview(null);
                const r = await mergePreviewAction(code, target);
                if (!r.ok) return setError(r.error);
                setPreview(r.preview);
              })
            }
          >
            Verifica
          </Button>
        </div>
        {preview && (
          <div className="rounded-lg border p-3 text-sm" data-testid="merge-preview">
            <p className="font-medium">{preview.code} · {preview.subject}</p>
            <p className="text-muted-foreground">
              {preview.requesterName} &lt;{preview.requesterEmail}&gt; · {preview.messageCount} {preview.messageCount === 1 ? "messaggio" : "messaggi"}
            </p>
            {blocked && (
              <p role="alert" className="mt-2 text-destructive">
                Indirizzo diverso: si possono unire solo richieste dello stesso cliente (stesso indirizzo email).
              </p>
            )}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Annulla</Button>
          <Button
            disabled={pending || !target.trim() || !preview || blocked}
            onClick={() =>
              start(async () => {
                setError(null);
                const r = await mergeAction(code, target);
                if (!r.ok) return setError(r.error);
                toast.success(`Unita a ${r.code}`);
                onClose();
                router.push(`/assistenza/${r.code}`);
              })
            }
          >
            Unisci
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SpamDialog({ open, onClose, data }: { open: boolean; onClose: () => void; data: HeaderData }) {
  const router = useRouter();
  const [block, setBlock] = useState<"" | "email" | "dominio">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Segna come spam</DialogTitle>
          <DialogDescription>La richiesta esce dalle liste e il cliente non riceve più avvisi. Puoi sempre togliere lo spam dal menu.</DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 font-medium">Blocca anche</legend>
          <label className="flex min-h-11 items-center gap-2 md:min-h-8">
            <input type="radio" name="blocco" checked={block === ""} onChange={() => setBlock("")} /> Niente, solo questa richiesta
          </label>
          <label className="flex min-h-11 items-center gap-2 md:min-h-8">
            <input type="radio" name="blocco" checked={block === "email"} onChange={() => setBlock("email")} /> L&apos;indirizzo {data.requesterEmail}
          </label>
          {data.blockableDomain && (
            <label className="flex min-h-11 items-center gap-2 md:min-h-8">
              <input type="radio" name="blocco" checked={block === "dominio"} onChange={() => setBlock("dominio")} /> Tutto il dominio {data.blockableDomain}
            </label>
          )}
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Annulla</Button>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setError(null);
                const r = await spamAction(data.code, block || undefined);
                if (!r.ok) return setError(r.error);
                toast.success("Segnata come spam");
                onClose();
                router.refresh();
              })
            }
          >
            Segna come spam
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
