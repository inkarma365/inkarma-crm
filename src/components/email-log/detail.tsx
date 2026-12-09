import { Paperclip } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { projectHref } from "@/domain/paths";
import { EMAIL_LOG_BODY_RETENTION_DAYS } from "@/domain/email-log";
import type { Locale } from "@/i18n/locales";
import messages from "@/i18n/messages/email-log";
import { tFor } from "@/i18n/translate";
import { formatDateTime } from "@/lib/format";
import type { EmailDetail } from "@/server/email-log";
import { formatShareBytes } from "@/server/files/shares-access";
import { localizeStoredError } from "@/server/stored-errors";
import { OutcomeBadge } from "./outcome-badge";
import { ResendEmailButton } from "./resend-button";

const link = "underline underline-offset-4";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Where to act when «Reinvia» is not offered. */
function Blocked({ email, locale }: { email: EmailDetail; locale: Locale }) {
  const t = tFor(messages, locale);
  const block = email.resendBlock!;
  if (block === "stato") return null;
  const href =
    block === "promemoria" && email.customerId
      ? `/clienti/${email.customerId}`
      : block === "allegati" && email.jobId
        ? projectHref(email.jobId)
        : null;
  return (
    <p className="rounded-lg border bg-muted/40 p-3 text-sm">
      {t(`block.${block}`)}.{" "}
      {href && (
        <Link href={href} className={link}>
          {block === "promemoria" ? t("detail.openCustomer") : t("detail.openProject")}
        </Link>
      )}
    </p>
  );
}

export function EmailDetailBody({ email, locale = "it" }: { email: EmailDetail; locale?: Locale }) {
  const t = tFor(messages, locale);
  return (
    <div className="grid min-w-0 gap-4 text-sm">
      <dl className="grid gap-2">
        <Row label={t("detail.outcome")}>
          <OutcomeBadge status={email.status} transport={email.transport} locale={locale} />
        </Row>
        {email.error && (
          <Row label={t("detail.error")}>
            <span className="text-destructive">{localizeStoredError(email.error, locale)}</span>
          </Row>
        )}
        <Row label={t("detail.kind")}>{t(`kind.${email.kind}`)}</Row>
        <Row label={t("detail.to")}>{email.to}</Row>
        {email.bcc && <Row label={t("detail.bcc")}>{email.bcc}</Row>}
        <Row label={t("detail.createdAt")}>{formatDateTime(email.createdAt, locale)}</Row>
        {email.sentAt && <Row label={t("detail.sentAt")}>{formatDateTime(email.sentAt, locale)}</Row>}
        <Row label={t("detail.sentBy")}>{email.byUserId ? (email.byUserName ?? t("detail.removedUser")) : t("detail.automatic")}</Row>
        {email.customerId && (
          <Row label={t("detail.customer")}>
            {email.customerLabel ? (
              <Link href={`/clienti/${email.customerId}`} className={link}>
                {email.customerLabel}
              </Link>
            ) : (
              t("detail.deleted")
            )}
          </Row>
        )}
        {email.jobId && (
          <Row label={t("detail.project")}>
            {email.jobCode ? (
              <Link href={projectHref(email.jobId)} className={link}>
                {email.jobCode}
              </Link>
            ) : (
              t("detail.deleted")
            )}
          </Row>
        )}
        {email.serviceId && (
          <Row label={t("detail.service")}>
            {email.serviceDescription && email.customerId ? (
              <Link href={`/clienti/${email.customerId}`} className={link}>
                {email.serviceDescription}
              </Link>
            ) : (
              (email.serviceDescription ?? t("detail.deleted"))
            )}
          </Row>
        )}
        {email.messageId && <Row label="Message-ID">{email.messageId}</Row>}
        {!!email.accepted?.length && <Row label={t("detail.accepted")}>{email.accepted.join(", ")}</Row>}
        {!!email.rejected?.length && <Row label={t("detail.rejected")}>{email.rejected.join(", ")}</Row>}
        {!!email.attachments?.length && (
          <Row label={t("detail.attachments")}>
            <ul>
              {email.attachments.map((a, i) => (
                <li key={i} className="flex items-center gap-1.5">
                  <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  {a.filename} <span className="text-muted-foreground">({formatShareBytes(a.size)})</span>
                </li>
              ))}
            </ul>
          </Row>
        )}
      </dl>

      {email.resendBlock === null ? <ResendEmailButton id={email.id} /> : <Blocked email={email} locale={locale} />}
      {(email.resendOfId || email.resentAt) && (
        <p className="text-muted-foreground">{t("detail.resendNote")}</p>
      )}

      {email.truncated && email.text !== null && <p className="text-muted-foreground">{t("detail.truncated")}</p>}
      {email.text === null ? (
        <p className="rounded-lg border bg-muted/40 p-3 text-muted-foreground">
          {t("detail.expired", { days: EMAIL_LOG_BODY_RETENTION_DAYS })}
        </p>
      ) : email.html ? (
        // empty sandbox: no scripts, no navigation, no access to the CRM
        <iframe title={t("detail.preview")} sandbox="" srcDoc={email.html} className="h-96 w-full rounded-lg border bg-white" />
      ) : (
        <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/40 p-3 font-sans whitespace-pre-wrap">{email.text}</pre>
      )}
    </div>
  );
}
