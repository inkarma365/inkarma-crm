"use client";

import { CalendarClock, Loader2, Mail, Send, Trash2, Ban } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { addRecipientsAction, deleteShareAction, extendShareAction, resendShareEmailAction, revokeShareAction } from "@/app/(app)/file/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n/client";
import filesDialogs from "@/i18n/messages/files-dialogs";
import filesShareForm from "@/i18n/messages/files-share-form";
import { CopyLinkButton } from "./copy-link-button";
import { DEFAULT_EXPIRY, resolveExpiry, type ExpiryChoice } from "./expiry";
import { ExpiryPicker } from "./expiry-picker";
import type { ShareStatus } from "./format";
import { addRecipients, isEmail } from "./share-draft";

const BTN = "h-11 md:h-9";

/** Actions of the detail page: copy link, change expiry, add recipients, revoke, delete. */
export function ShareActions({ shareId, title, status, kind, deletesFiles }: { shareId: string; title: string; status: ShareStatus; kind: "link" | "trasferimento"; deletesFiles: boolean }) {
  const t = useT(filesDialogs);
  const [dialog, setDialog] = useState<"expiry" | "recipients" | "revoke" | "delete" | null>(null);
  const live = status === "attivo";
  const filesGone = status === "file_eliminati";
  return (
    <div className="flex flex-wrap gap-2">
      <CopyLinkButton shareId={shareId} disabled={!live} />
      <Button type="button" variant="outline" className={BTN} disabled={filesGone} onClick={() => setDialog("expiry")}>
        <CalendarClock aria-hidden />
        {t("actions.expiry")}
      </Button>
      <Button type="button" variant="outline" className={BTN} disabled={!live} onClick={() => setDialog("recipients")}>
        <Mail aria-hidden />
        {t("actions.recipients")}
      </Button>
      <Button type="button" variant="outline" className={BTN} disabled={status === "revocato" || filesGone} onClick={() => setDialog("revoke")}>
        <Ban aria-hidden />
        {t("actions.revoke")}
      </Button>
      <Button type="button" variant="destructive" className={BTN} onClick={() => setDialog("delete")}>
        <Trash2 aria-hidden />
        {t("actions.remove")}
      </Button>

      <Dialog open={dialog === "expiry"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-md">{dialog === "expiry" && <ExpiryForm shareId={shareId} onClose={() => setDialog(null)} reopens={status !== "attivo"} />}</DialogContent>
      </Dialog>
      <Dialog open={dialog === "recipients"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-md">{dialog === "recipients" && <RecipientsForm shareId={shareId} onClose={() => setDialog(null)} />}</DialogContent>
      </Dialog>
      <ConfirmDialog
        open={dialog === "revoke"}
        onClose={() => setDialog(null)}
        title={t("revoke.title")}
        description={t("revoke.desc")}
        confirm={t("revoke.confirm")}
        run={() => revokeShareAction(shareId)}
        done={t("revoke.done")}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onClose={() => setDialog(null)}
        title={t("removeShare.title", { title })}
        description={kind === "trasferimento" && deletesFiles ? t("removeShare.descWithFiles") : t("removeShare.desc")}
        confirm={t("removeShare.confirm")}
        run={() => deleteShareAction(shareId)}
        done={t("removeShare.done")}
        goTo="/file/condivisioni"
      />
    </div>
  );
}

function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirm,
  run,
  done,
  goTo,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirm: string;
  run: () => Promise<{ ok: true } | { ok: false; error: string }>;
  done: string;
  goTo?: string;
}) {
  const t = useT(filesDialogs);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !pending) {
          setError(null);
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className={BTN} disabled={pending}>
            {t("cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className={BTN}
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              setError(null);
              start(async () => {
                const r = await run();
                if (!r.ok) return setError(r.error);
                toast.success(done);
                onClose();
                if (goTo) router.push(goTo);
              });
            }}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ExpiryForm({ shareId, onClose, reopens }: { shareId: string; onClose: () => void; reopens: boolean }) {
  const t = useT(filesDialogs);
  const tsf = useT(filesShareForm);
  const uid = useId();
  const [now] = useState(() => new Date());
  const [choice, setChoice] = useState<ExpiryChoice>({ preset: DEFAULT_EXPIRY });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = resolveExpiry(choice, new Date());
    if (!r.ok) return setError(r.error);
    setError(null);
    start(async () => {
      const res = await extendShareAction(shareId, choice);
      if (!res.ok) return setError(res.error);
      toast.success(t("expiry.saved"));
      onClose();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("expiry.title")}</DialogTitle>
        <DialogDescription>{reopens ? t("expiry.reopens") : t("expiry.extends")}</DialogDescription>
      </DialogHeader>
      <ExpiryPicker id={`${uid}-expiry`} value={choice} onChange={setChoice} now={now} error={error ?? undefined} disabled={pending} label={tsf("expiry.newLabel")} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className={BTN} disabled={pending}>
            {t("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className={BTN} disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}

function RecipientsForm({ shareId, onClose }: { shareId: string; onClose: () => void }) {
  const t = useT(filesDialogs);
  const uid = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const { list, invalid } = addRecipients([], text);
    if (invalid.length > 0) return setError(t("recipients.invalid", { address: invalid[0] }));
    if (list.length === 0) return setError(t("recipients.empty"));
    if (!list.every(isEmail)) return setError(t("recipients.check"));
    setError(null);
    start(async () => {
      const r = await addRecipientsAction(shareId, list.join(","));
      if (!r.ok) return setError(r.error);
      toast.success(list.length === 1 ? t("recipients.sentOne") : t.plural("recipients.sentMany", list.length));
      onClose();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("recipients.title")}</DialogTitle>
        <DialogDescription>{t("recipients.desc")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${uid}-emails`}>{t("recipients.label")}</Label>
        <Textarea
          id={`${uid}-emails`}
          rows={3}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          placeholder="nome@esempio.it, altro@esempio.it"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${uid}-err` : undefined}
          disabled={pending}
          autoFocus
        />
        <p className="text-xs text-muted-foreground">{t("recipients.hint")}</p>
        {error && (
          <p id={`${uid}-err`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className={BTN} disabled={pending}>
            {t("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className={BTN} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
          {t("recipients.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Reinvia" for one recipient. */
export function ResendButton({ shareId, recipientId, email, disabled }: { shareId: string; recipientId: string; email: string; disabled?: boolean }) {
  const t = useT(filesDialogs);
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-11 md:h-8"
      disabled={disabled || pending}
      aria-label={t("resend.label", { email })}
      onClick={() =>
        start(async () => {
          const r = await resendShareEmailAction(shareId, recipientId);
          if (r.ok) toast.success(t("resend.done"));
          else toast.error(r.error);
        })
      }
    >
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
      {t("resend.text")}
    </Button>
  );
}
