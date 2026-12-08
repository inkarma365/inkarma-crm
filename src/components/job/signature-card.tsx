"use client";

import { CircleCheck, Clock, Copy, FileSignature, FileText, Link2, PenLine } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useFormat, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import jobsSignature from "@/i18n/messages/jobs-signature";
import type { Translator } from "@/i18n/translate";
import { useHydrated } from "@/hooks/use-hydrated";
import type { JobSignatureView, JobSignLink } from "@/server/job-page";
import { PaperSignatureDialog, ScreenSignatureDialog, SignLinkDialog } from "./signature-dialog";

type Action = "schermo" | "link" | "carta";
type SignT = Translator<typeof jobsSignature.it>;
const ACTION_KEY: Record<Action, "screen" | "link" | "paper"> = { schermo: "screen", link: "link", carta: "paper" };

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** "Firmata su schermo da Mario Rossi" (the e2e and the operators read exactly this). */
export function signatureHeadline(s: Pick<JobSignatureView, "mode" | "name">, t: SignT): string {
  const who = s.name ? t("card.headline.by", { name: s.name }) : "";
  if (s.mode === "carta") return t("card.headline.paper");
  return `${s.mode === "link" ? t("card.headline.online") : t("card.headline.screen")}${who}`;
}

/**
 * "Firma" card on the project page: the current signature (who, how, when, image or scan) and three
 * actions: "Firma su schermo", "Invia link per firmare", "Firmata su carta". When the project sheet is
 * already signed, each action first asks to confirm that the signature will be replaced.
 * On a closed job (`closed`: chiuso / annullato) the link action is disabled with the
 * reason; on-screen and paper signatures stay available.
 * `autoOpen` (`?firma=1`, intake "Crea e firma") opens the on-screen dialog; the parameter is
 * removed from the URL at once, so a reload does not open it again.
 */
export function SignatureCard({
  jobId,
  code,
  signature,
  signLink,
  customerName,
  customerEmail,
  closed,
  autoOpen,
  updatedAt,
}: {
  jobId: string;
  code: string;
  signature: JobSignatureView | null;
  signLink: JobSignLink | null;
  customerName: string;
  customerEmail: string | null;
  closed: boolean;
  autoOpen: boolean;
  /** job.updatedAt (epoch ms) the page shows: a link created meanwhile by someone else is not overwritten. */
  updatedAt?: number;
}) {
  const hydrated = useHydrated();
  const t = useT(jobsSignature);
  const tc = useT(common);
  const format = useFormat();
  const closedReasonId = useId();
  const signed = !!signature;
  const [open, setOpen] = useState<Action | null>(autoOpen && !signed ? "schermo" : null);
  const [ask, setAsk] = useState<Action | null>(autoOpen && signed ? "schermo" : null);
  const [replace, setReplace] = useState(false);

  useEffect(() => {
    if (!autoOpen) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("firma")) return;
    url.searchParams.delete("firma");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [autoOpen]);

  function start(a: Action) {
    if (signed) return setAsk(a);
    setReplace(false);
    setOpen(a);
  }

  const dialogProps = (a: Action) => ({
    open: open === a,
    onOpenChange: (o: boolean) => setOpen(o ? a : null),
    jobId,
    replace,
  });

  return (
    <section aria-label={t("card.aria")} className="space-y-4" data-hydrated={hydrated}>
      {signature ? <Signed s={signature} /> : <p className="text-sm text-muted-foreground">{t("card.notSigned")}</p>}

      {signLink && <PendingLink link={signLink} />}

      <div className="grid gap-2">
        {signed && <p className="text-xs font-medium text-muted-foreground">{t("card.replace")}</p>}
        {(["schermo", "link", "carta"] as const).map((a) => {
          const Icon = a === "schermo" ? PenLine : a === "link" ? Link2 : FileSignature;
          const blocked = a === "link" && closed;
          return (
            <div key={a} className="grid gap-1">
              <Button
                type="button"
                variant={a === "schermo" && !signed ? "default" : "outline"}
                className="h-11 w-full justify-start md:h-9"
                disabled={!hydrated || blocked}
                aria-describedby={blocked ? closedReasonId : undefined}
                onClick={() => start(a)}
              >
                <Icon aria-hidden />
                {t(`card.action.${ACTION_KEY[a]}`)}
              </Button>
              {blocked && (
                <p id={closedReasonId} className="text-xs text-muted-foreground">
                  {t("card.closedReason")}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <ScreenSignatureDialog {...dialogProps("schermo")} defaultName={customerName} customerEmail={customerEmail} code={code} />
      <SignLinkDialog {...dialogProps("link")} customerEmail={customerEmail} activeLink={signLink} updatedAt={updatedAt} />
      <PaperSignatureDialog {...dialogProps("carta")} />

      <AlertDialog open={ask !== null} onOpenChange={(o) => !o && setAsk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("replace.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {signature
                ? t("replace.descriptionAt", { state: lowerFirst(signatureHeadline(signature, t)), when: format.when(signature.signedAt) })
                : t("replace.descriptionPlain")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9">{tc("cancel")}</AlertDialogCancel>
            <Button
              type="button"
              className="h-11 md:h-9"
              onClick={() => {
                const a = ask;
                setAsk(null);
                setReplace(true);
                setOpen(a);
              }}
            >
              {t("replace.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function Signed({ s }: { s: JobSignatureView }) {
  const t = useT(jobsSignature);
  const format = useFormat();
  const details = [
    t("card.signed.at", { when: format.when(s.signedAt) }),
    s.ip && t("card.signed.ip", { ip: s.ip }),
    s.recordedBy && t("card.signed.recordedBy", { name: s.recordedBy }),
  ].filter(Boolean);
  return (
    <div className="space-y-3">
      <div className="flex gap-2.5">
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <div className="min-w-0 text-sm">
          <p className="font-medium break-words" data-testid="signature-status">
            {signatureHeadline(s, t)}
          </p>
          <p className="text-muted-foreground">{details.join(" · ")}</p>
        </div>
      </div>
      {s.imageId && (
        // eslint-disable-next-line @next/next/no-img-element -- private attachment behind the session (no optimizer)
        <img
          src={`/api/files/${s.imageId}`}
          alt={t("card.signed.imageAlt", { name: s.name ?? t("card.signed.customer") })}
          className="h-20 w-full rounded-md border bg-white object-contain p-1"
        />
      )}
      {s.scan && (
        <Button asChild variant="outline" className="h-11 w-full md:h-9">
          <a href={`/api/files/${s.scan.id}`} target="_blank" rel="noopener">
            <FileText aria-hidden />
            {t("card.signed.scan")}
          </a>
        </Button>
      )}
    </div>
  );
}

function PendingLink({ link }: { link: JobSignLink }) {
  const t = useT(jobsSignature);
  const format = useFormat();
  async function copy() {
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success(t("card.link.copied"));
    } catch {
      toast.error(t("card.link.copyFailed"));
    }
  }
  if (link.expired) {
    return (
      <p className="flex gap-2 text-sm text-muted-foreground">
        <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
        {link.closed ? t("card.link.closed") : t("card.link.expired", { date: format.date(link.expiresAt) })}
      </p>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
      <p className="flex gap-2">
        <Link2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span>{t("card.link.active", { date: format.date(link.expiresAt) })}</span>
      </p>
      <Button type="button" variant="outline" className="h-11 w-full md:h-9" onClick={copy}>
        <Copy aria-hidden />
        {t("card.link.copy")}
      </Button>
    </div>
  );
}
