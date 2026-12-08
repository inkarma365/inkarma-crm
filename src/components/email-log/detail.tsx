import { Paperclip } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { projectHref } from "@/domain/paths";
import { EMAIL_LOG_BODY_RETENTION_DAYS, EMAIL_LOG_KIND_LABELS } from "@/domain/email-log";
import { formatDateTime } from "@/lib/format";
import { RESEND_BLOCK_MESSAGES, type EmailDetail } from "@/server/email-log";
import { formatShareBytes } from "@/server/files/shares-access";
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
function Blocked({ email }: { email: EmailDetail }) {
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
      {RESEND_BLOCK_MESSAGES[block]}.{" "}
      {href && (
        <Link href={href} className={link}>
          {block === "promemoria" ? "Apri la scheda del cliente" : "Apri il progetto"}
        </Link>
      )}
    </p>
  );
}

export function EmailDetailBody({ email }: { email: EmailDetail }) {
  return (
    <div className="grid min-w-0 gap-4 text-sm">
      <dl className="grid gap-2">
        <Row label="Esito">
          <OutcomeBadge status={email.status} transport={email.transport} />
        </Row>
        {email.error && (
          <Row label="Errore">
            <span className="text-destructive">{email.error}</span>
          </Row>
        )}
        <Row label="Tipo">{EMAIL_LOG_KIND_LABELS[email.kind]}</Row>
        <Row label="Destinatario">{email.to}</Row>
        {email.bcc && <Row label="Copia nascosta">{email.bcc}</Row>}
        <Row label="Creata il">{formatDateTime(email.createdAt)}</Row>
        {email.sentAt && <Row label="Inviata il">{formatDateTime(email.sentAt)}</Row>}
        <Row label="Inviata da">{email.byUserId ? (email.byUserName ?? "utente rimosso") : "Automatica"}</Row>
        {email.customerId && (
          <Row label="Cliente">
            {email.customerLabel ? (
              <Link href={`/clienti/${email.customerId}`} className={link}>
                {email.customerLabel}
              </Link>
            ) : (
              "eliminato"
            )}
          </Row>
        )}
        {email.jobId && (
          <Row label="Progetto">
            {email.jobCode ? (
              <Link href={projectHref(email.jobId)} className={link}>
                {email.jobCode}
              </Link>
            ) : (
              "eliminato"
            )}
          </Row>
        )}
        {email.serviceId && (
          <Row label="Servizio">
            {email.serviceDescription && email.customerId ? (
              <Link href={`/clienti/${email.customerId}`} className={link}>
                {email.serviceDescription}
              </Link>
            ) : (
              (email.serviceDescription ?? "eliminato")
            )}
          </Row>
        )}
        {email.messageId && <Row label="Message-ID">{email.messageId}</Row>}
        {!!email.accepted?.length && <Row label="Accettati">{email.accepted.join(", ")}</Row>}
        {!!email.rejected?.length && <Row label="Rifiutati">{email.rejected.join(", ")}</Row>}
        {!!email.attachments?.length && (
          <Row label="Allegati">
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

      {email.resendBlock === null ? <ResendEmailButton id={email.id} /> : <Blocked email={email} />}
      {(email.resendOfId || email.resentAt) && (
        <p className="text-muted-foreground">Il reinvio non aggiorna l&apos;esito mostrato sul progetto.</p>
      )}

      {email.truncated && email.text !== null && <p className="text-muted-foreground">Il testo salvato è stato accorciato.</p>}
      {email.text === null ? (
        <p className="rounded-lg border bg-muted/40 p-3 text-muted-foreground">
          Contenuto non più conservato (oltre {EMAIL_LOG_BODY_RETENTION_DAYS} giorni)
        </p>
      ) : email.html ? (
        // empty sandbox: no scripts, no navigation, no access to the CRM
        <iframe title="Anteprima dell'email" sandbox="" srcDoc={email.html} className="h-96 w-full rounded-lg border bg-white" />
      ) : (
        <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/40 p-3 font-sans whitespace-pre-wrap">{email.text}</pre>
      )}
    </div>
  );
}
