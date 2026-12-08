"use client";

import { ImagePlus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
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
import { useFormat, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import messages from "@/i18n/messages/settings-messages";
import { SettingsCard } from "./section";

export type LogoInfo = { width: number; height: number; originalName: string; updatedAt: string; url: string };

/** Display box of the PDF letterhead (pt) and the email header (px). */
const PDF_BOX = { w: 180, h: 40 };

function Sample({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</figcaption>
      <div className={`flex items-center overflow-hidden rounded-lg border bg-white p-4 ${className ?? ""}`}>{children}</div>
    </figure>
  );
}

export function LogoForm({ initial, companyName, conditionsText }: { initial: LogoInfo | null; companyName: string; conditionsText: string }) {
  const t = useT(messages);
  const tc = useT(common);
  const { when } = useFormat();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [logo, setLogo] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function upload(file: File) {
    setError(null);
    setBusy(true);
    try {
      const body = new FormData();
      body.set("file", file);
      const res = await fetch("/api/settings/logo", { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; logo?: LogoInfo };
      if (!res.ok || !data.logo) {
        setError(data.error ?? t("logo.uploadFailed"));
        return;
      }
      // the URL is relative: the page lives on the same host
      setLogo({ ...data.logo, url: new URL(data.logo.url).pathname });
      toast.success(t("logo.updatedToast"));
      router.refresh();
    } catch {
      setError(t("logo.uploadFailed"));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const res = await fetch("/api/settings/logo", { method: "DELETE" });
      if (!res.ok) throw new Error();
      setLogo(null);
      setError(null);
      toast.success(t("logo.removedToast"));
      router.refresh();
    } catch {
      toast.error(tc("error"));
    } finally {
      setBusy(false);
      setConfirmRemove(false);
    }
  }

  const ratio = logo ? logo.width / logo.height : 1;
  const emailH = 40;
  const pdfScale = logo ? Math.min(PDF_BOX.w / logo.width, PDF_BOX.h / logo.height) : 1;

  return (
    <SettingsCard
      id="logo-title"
      title={t("logo.title")}
      description={t("logo.description")}
    >
      <div className="grid gap-5">
        {logo ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Sample title={t("logo.onWhite")}>
                {/* eslint-disable-next-line @next/next/no-img-element -- public logo, user upload */}
                <img src={logo.url} alt={t("logo.alt", { company: companyName })} className="max-h-24 w-auto max-w-full object-contain" />
              </Sample>
              <Sample title={t("logo.emailHeader")}>
                {/* eslint-disable-next-line @next/next/no-img-element -- public logo, user upload */}
                <img src={logo.url} alt="" height={emailH} width={Math.round(emailH * ratio)} style={{ height: emailH, width: "auto", maxWidth: "100%" }} />
              </Sample>
              <Sample title={t("logo.pdfHeader")} className="sm:col-span-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- public logo, user upload */}
                <img src={logo.url} alt="" style={{ width: logo.width * pdfScale, height: logo.height * pdfScale }} />
              </Sample>
            </div>
            <dl className="grid gap-1 text-sm">
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{t("logo.file")}</dt>
                <dd className="min-w-0 break-all font-medium">{logo.originalName}</dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{t("logo.size")}</dt>
                <dd>
                  {logo.width} × {logo.height} px
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{t("logo.updated")}</dt>
                <dd>{when(logo.updatedAt)}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("logo.none")}</p>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg"
            className="sr-only"
            tabIndex={-1}
            aria-label={t("logo.fileAria")}
            data-testid="logo-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <Button type="button" className="h-11 md:h-9" disabled={busy} onClick={() => input.current?.click()}>
            <ImagePlus aria-hidden />
            {t("logo.uploadNew")}
          </Button>
          {logo && (
            <Button type="button" variant="outline" className="h-11 text-destructive md:h-9" disabled={busy} onClick={() => setConfirmRemove(true)}>
              <Trash2 aria-hidden />
              {t("logo.remove")}
            </Button>
          )}
          {/* the preview route takes a POST: the current conditions text, like the conditions editor */}
          <form method="post" action="/impostazioni/condizioni/anteprima" target="_blank">
            <input type="hidden" name="text" value={conditionsText} />
            <Button type="submit" variant="outline" className="h-11 md:h-9">
              {t("logo.previewPdf")}
            </Button>
          </form>
        </div>
      </div>

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("logo.removeTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("logo.removeText")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void remove();
              }}
              disabled={busy}
            >
              {t("logo.removeConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}
