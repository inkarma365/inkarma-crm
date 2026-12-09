"use client";

import { ArrowRight, ChevronUp, ShieldAlert, TriangleAlert, ImageOff } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { alwaysShowImagesAction } from "@/app/(app)/posta/actions";
import { MailTime, Stamp } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import type { Address } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import { cn } from "@/lib/utils";
import type { MailThread, ThreadMessage } from "@/server/mail/queries";
import { Attachments } from "./attachments";
import { initials, isOutgoing, listedAttachments, personName, recipientsSummary } from "./format";
import { MessageFrame } from "./message-frame";
import { PlainText } from "./plain-text";

const addresses = (list: Address[]) =>
  list.map((a) => (a.name && a.name !== a.address ? `${a.name} <${a.address}>` : a.address)).join(", ");

const ALERT = "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm";

export function MessageView({
  message,
  account,
  expanded,
  foldable,
  now,
  onToggle,
  onNotSpam,
  onImagesAllowed,
}: {
  message: ThreadMessage;
  account: MailThread["account"];
  expanded: boolean;
  /** False when the conversation has one message only. */
  foldable: boolean;
  now: number;
  onToggle: () => void;
  onNotSpam: () => void;
  onImagesAllowed: () => void;
}) {
  const t = useT(mailClient);
  const locale = useLocale();
  const [details, setDetails] = useState(false);
  const [blocked, setBlocked] = useState(0);
  const [showImages, setShowImages] = useState(false);
  const name = personName(message.from, locale);
  const date = message.receivedAt || message.date;

  if (!expanded) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={onToggle}
        className="flex min-h-11 w-full items-center gap-3 border-b py-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {!message.seen && (
          <>
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-mail-unread" />
            <span className="sr-only">{t("row.unread")}</span>
          </>
        )}
        <span className={cn("max-w-[35%] shrink-0 truncate", !message.seen && "font-semibold")}>{name}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{message.snippet}</span>
        <MailTime date={date} now={new Date(now)} />
      </button>
    );
  }

  const phishing = !!message.triage?.isPhishing;
  const junk = message.folderUse === "junk";
  const incoming = !isOutgoing(message, account.email);
  // a suspicious message never loads anything from outside
  const images = phishing || junk ? false : showImages ? true : undefined;
  const alert = phishing ? "phishing" : junk ? "junk" : blocked > 0 && !showImages ? "images" : null;

  const always = async () => {
    setShowImages(true);
    const result = await alwaysShowImagesAction(message.id).catch(() => null);
    if (!result?.ok) toast.error(result?.error ?? t("message.prefNotSaved"));
    else {
      toast.success(t("message.alwaysDone"));
      onImagesAllowed();
    }
  };

  return (
    <article aria-label={t("message.article", { name })} className="space-y-4 border-b py-4 last:border-b-0">
      <header className="flex items-start gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold">
          {initials(message.from)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <span className="font-semibold">{name}</span>
            {message.from.name && <span className="text-xs break-all text-muted-foreground">&lt;{message.from.address}&gt;</span>}
            {incoming && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <ArrowRight aria-hidden className="size-3" />
                <span className="sr-only">{t("message.receivedBy")}</span>
                <Stamp color={account.color} monogram={account.monogram} name={account.name} size="sm" decorative />
                {account.name}
              </span>
            )}
          </p>
          <button
            type="button"
            aria-expanded={details}
            onClick={() => setDetails((d) => !d)}
            className="max-w-full truncate rounded py-0.5 text-xs text-muted-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {recipientsSummary(message.to, message.cc, account.email, locale)}
          </button>
          {details && (
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
              {(
                [
                  [t("message.from"), [message.from]],
                  [t("message.to"), message.to],
                  ["Cc", message.cc],
                  [t("message.replyTo"), message.replyTo],
                ] as const
              ).map(([label, list]) =>
                list.length ? (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="break-all">{addresses([...list])}</dd>
                  </div>
                ) : null,
              )}
            </dl>
          )}
        </div>
        <MailTime date={date} now={new Date(now)} className="mt-0.5 shrink-0" />
        {foldable && (
          <Button variant="ghost" size="icon-sm" onClick={onToggle} aria-expanded aria-label={t("message.collapse", { name })}>
            <ChevronUp aria-hidden />
          </Button>
        )}
      </header>

      {alert === "phishing" && (
        <div role="alert" className={cn(ALERT, "border-destructive/50 bg-destructive/10")}>
          <TriangleAlert aria-hidden className="size-4 shrink-0 text-destructive" />
          <p className="min-w-0 flex-1 font-medium">
            {t("message.phishing")}
          </p>
        </div>
      )}
      {alert === "junk" && (
        <div className={ALERT}>
          <ShieldAlert aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1">
            {message.triage?.isSpam && message.triageSource === "ai" ? t("message.spamByAssistant") : t("message.inSpam")}
          </p>
          <Button variant="outline" size="sm" onClick={onNotSpam}>
            {t("act.notSpam")}
          </Button>
        </div>
      )}
      {alert === "images" && (
        <div className={ALERT}>
          <ImageOff aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1">{t("message.imagesHidden")}</p>
          <span className="flex flex-wrap gap-1">
            <Button variant="outline" size="sm" onClick={() => setShowImages(true)}>
              {t("message.showImages")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void always()}>
              {t("message.always")}
            </Button>
          </span>
        </div>
      )}

      {message.hasHtml ? (
        <MessageFrame messageId={message.id} images={images} title={t("message.frameTitle", { name })} onBlocked={setBlocked} />
      ) : (
        <PlainText text={message.bodyText ?? ""} />
      )}
      {message.truncated && !message.hasHtml && (
        <p className="text-xs text-muted-foreground">
          {t("message.truncated")}
        </p>
      )}
      <Attachments messageId={message.id} items={listedAttachments(message.attachments, message.hasHtml)} />
    </article>
  );
}
