"use client";

import { ArrowLeft, CheckCheck, ListTodo, MoreHorizontal, ShieldAlert, ShieldCheck, Merge } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { createTaskAction, mergeAction, mergePreviewAction, notSpamAction, spamAction, updateTicketAction, type TicketPatchInput } from "@/app/(app)/assistenza/actions";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import ticketsHeader from "@/i18n/messages/tickets-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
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
  const t = useT(ticketsHeader);
  const tl = useT(labels);
  const locale = useLocale();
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
          <ArrowLeft aria-hidden className="size-4" /> {t("back")}
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label={t("more.aria")} className="size-11 md:size-8">
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!data.restricted && !locked && data.status !== "risolto" && data.status !== "chiuso" && (
              <DropdownMenuItem onSelect={() => save({ status: "risolto" }, t("more.resolved"))}>
                <CheckCheck aria-hidden /> {t("more.resolve")}
              </DropdownMenuItem>
            )}
            {!data.restricted && (
            <DropdownMenuItem
              onSelect={() =>
                start(async () => {
                  const r = await createTaskAction(data.code);
                  if (r.ok) toast.success(t("more.taskDone"));
                  else toast.error(r.error);
                })
              }
            >
              <ListTodo aria-hidden /> {t("more.task")}
            </DropdownMenuItem>
            )}
            {!data.merged && !data.restricted && (
              <DropdownMenuItem onSelect={() => setDialog("unisci")}>
                <Merge aria-hidden /> {t("more.merge")}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {data.status === "spam" ? (
              <DropdownMenuItem
                onSelect={() =>
                  start(async () => {
                    const r = await notSpamAction(data.code);
                    if (r.ok) {
                      toast.success(t("more.notSpam"));
                      router.refresh();
                    } else toast.error(r.error);
                  })
                }
              >
                <ShieldCheck aria-hidden /> {t("more.notSpam")}
              </DropdownMenuItem>
            ) : (
              !data.merged && (
                <DropdownMenuItem onSelect={() => setDialog("spam")}>
                  <ShieldAlert aria-hidden /> {t("more.spam")}
                </DropdownMenuItem>
              )
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <p className="font-mono text-xs text-muted-foreground">{data.code}</p>
      <Label htmlFor={subjectId} className="sr-only">{t("field.subject")}</Label>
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
        <Field label={t("field.status")}>
          <Select value={data.status} disabled={locked || pending} onValueChange={(v) => save({ status: v as TicketStatus })}>
            <SelectTrigger aria-label={t("field.status")} className="h-11 w-full md:h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              {STATUS_CHOICES.map((s) => (
                <SelectItem key={s} value={s}>{tl(`tickets.status.${s}`)}</SelectItem>
              ))}
              {!STATUS_CHOICES.includes(data.status) && <SelectItem value={data.status} disabled>{tl(`tickets.status.${data.status}`)}</SelectItem>}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("field.priority")}>
          <Select value={String(data.priority)} disabled={locked || pending} onValueChange={(v) => save({ priority: Number(v) as TicketPriority })}>
            <SelectTrigger aria-label={t("field.priority")} className="h-11 w-full md:h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[...TICKET_PRIORITIES].reverse().map((p) => (
                <SelectItem key={p} value={String(p)}>{labels[locale].tickets.priority[p]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("field.category")}>
          <Select value={data.category} disabled={locked || pending} onValueChange={(v) => save({ category: v as TicketCategory })}>
            <SelectTrigger aria-label={t("field.category")} className="h-11 w-full md:h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              {TICKET_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>{tl(`tickets.category.${c}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("field.assignee")}>
          <Select value={data.assigneeId ?? NONE} disabled={locked || pending} onValueChange={(v) => save({ assigneeId: v === NONE ? null : v })}>
            <SelectTrigger aria-label={t("field.assignee")} className="h-11 w-full md:h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("field.none")}</SelectItem>
              {data.assignees.map((a) => (
                <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="mt-2">
        <Label htmlFor={tagsId} className="mb-1 block text-xs text-muted-foreground">{t("field.tags")}</Label>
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
  const t = useT(ticketsHeader);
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
          <DialogTitle>{t("merge.title")}</DialogTitle>
          <DialogDescription>
            {t("merge.description", { code })}
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor={id}>{t("merge.target")}</Label>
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
            {t("merge.check")}
          </Button>
        </div>
        {preview && (
          <div className="rounded-lg border p-3 text-sm" data-testid="merge-preview">
            <p className="font-medium">{preview.code} · {preview.subject}</p>
            <p className="text-muted-foreground">
              {preview.requesterName} &lt;{preview.requesterEmail}&gt; · {t.plural("merge.messages", preview.messageCount)}
            </p>
            {blocked && (
              <p role="alert" className="mt-2 text-destructive">
                {t("merge.otherRequester")}
              </p>
            )}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button
            disabled={pending || !target.trim() || !preview || blocked}
            onClick={() =>
              start(async () => {
                setError(null);
                const r = await mergeAction(code, target);
                if (!r.ok) return setError(r.error);
                toast.success(t("merge.done", { code: r.code }));
                onClose();
                router.push(`/assistenza/${r.code}`);
              })
            }
          >
            {t("merge.action")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SpamDialog({ open, onClose, data }: { open: boolean; onClose: () => void; data: HeaderData }) {
  const t = useT(ticketsHeader);
  const router = useRouter();
  const [block, setBlock] = useState<"" | "email" | "dominio">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("spam.title")}</DialogTitle>
          <DialogDescription>{t("spam.description")}</DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 font-medium">{t("spam.legend")}</legend>
          <label className="flex min-h-11 items-center gap-2 md:min-h-8">
            <input type="radio" name="blocco" checked={block === ""} onChange={() => setBlock("")} /> {t("spam.onlyThis")}
          </label>
          <label className="flex min-h-11 items-center gap-2 md:min-h-8">
            <input type="radio" name="blocco" checked={block === "email"} onChange={() => setBlock("email")} /> {t("spam.address", { email: data.requesterEmail })}
          </label>
          {data.blockableDomain && (
            <label className="flex min-h-11 items-center gap-2 md:min-h-8">
              <input type="radio" name="blocco" checked={block === "dominio"} onChange={() => setBlock("dominio")} /> {t("spam.domain", { domain: data.blockableDomain })}
            </label>
          )}
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setError(null);
                const r = await spamAction(data.code, block || undefined);
                if (!r.ok) return setError(r.error);
                toast.success(t("spam.done"));
                onClose();
                router.refresh();
              })
            }
          >
            {t("more.spam")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
