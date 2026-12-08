import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { AutoRefresh } from "@/components/tickets/staff/auto-refresh";
import { Composer } from "@/components/tickets/staff/composer";
import { Conversation, type ConvEvent, type ConvMessage } from "@/components/tickets/staff/conversation";
import { SidePanel, type SideData } from "@/components/tickets/staff/side-panel";
import { TicketHeader } from "@/components/tickets/staff/ticket-header";
import { slaText } from "@/components/tickets/staff/format";
import { getDb } from "@/db/client";
import type { TicketPriority } from "@/domain/tickets/types";
import { ticketPortalUrl } from "@/domain/tickets/code";
import { parseTicketCode } from "@/domain/tickets/code";
import { requireUser } from "@/lib/session";
import { publicBaseUrl } from "@/server/deps";
import { isAiConfigured } from "@/server/ai/openrouter";
import { getDraft } from "@/server/mail/drafts";
import { UserError } from "@/server/errors";
import { similarTickets } from "@/server/tickets/ai";
import { canUseTickets, ticketConfig } from "@/server/tickets/core";
import { findOpenReplyDraft, ticketReplyFooter } from "@/server/tickets/replies";
import { getTicketDetail, listCanned, PUBLIC_MAIL_DOMAINS } from "@/server/tickets/staff";
import { toReplyDraft } from "@/server/tickets/staff-reply";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  return { title: `${code.toUpperCase()} · Assistenza · inKarma CRM` };
}

const LOCKED = ["programmata", "in_invio", "errore"];

export default async function TicketPage({ params }: { params: Promise<{ code: string }> }) {
  const me = await requireUser();
  const db = getDb();
  if (!canUseTickets(db, me)) forbidden();
  const { code } = await params;
  if (parseTicketCode(code) === null) notFound();

  let d;
  try {
    d = getTicketDetail(db, me, code);
  } catch (e) {
    if (e instanceof UserError) notFound();
    throw e;
  }
  const t = d.ticket;
  const config = ticketConfig(db);
  const now = new Date().getTime();
  const merged = !!t.mergedIntoId;
  const canReply = !merged && t.status !== "spam" && t.status !== "da_confermare";

  const open = canReply ? findOpenReplyDraft(db, t.id) : null;
  const view = open ? getDraft(db, me, open.id) : null;
  const locked = !!view && LOCKED.includes(view.status);
  const draft = view && !locked ? toReplyDraft(t, view) : null;
  const canned = listCanned(db, me).map((c) => ({ id: c.id, title: c.title, body: c.body }));
  const portalUrl = ticketPortalUrl(publicBaseUrl(), t.publicToken);

  const users = Object.fromEntries(d.assignees.map((a) => [a.id, a.name]));
  const messages: ConvMessage[] = d.messages.map((m) => ({
    id: m.id,
    kind: m.kind,
    source: m.source,
    authorName: m.authorName,
    body: m.body,
    createdAt: m.createdAt.getTime(),
    attachments: m.attachments,
    foreignSender: m.foreignSender,
    reply: m.reply
      ? { draftId: m.reply.draftId, status: m.reply.status, sendAt: m.reply.sendAt?.getTime() ?? null, sentAt: m.reply.sentAt?.getTime() ?? null, error: m.reply.error }
      : null,
  }));
  const events: ConvEvent[] = d.events.map((e) => ({
    id: e.id,
    type: e.type,
    actor: e.actor,
    userName: e.userName,
    data: e.data as ConvEvent["data"],
    createdAt: e.createdAt.getTime(),
  }));

  const domainOfSender = t.requesterEmail.split("@")[1]?.toLowerCase() ?? "";
  const similar = merged || t.status === "spam" ? [] : similarTickets(db, t.id, 3);
  const triage = t.aiTriage;
  const side: SideData = {
    code: d.code,
    requester: { name: t.requesterName, email: t.requesterEmail, phone: t.requesterPhone, company: t.requesterCompany },
    customer: d.customer ? { id: d.customer.id, name: d.customer.name } : null,
    customerMatch: d.customer ? t.customerMatch : null,
    job: d.job,
    customerJobs: d.customerJobs,
    domain: t.domain,
    sla: { state: d.sla.state, kind: d.sla.kind, remainingMs: d.sla.remainingMs },
    slaDue: d.sla.dueAt?.getTime() ?? null,
    ai: t.aiSummary || triage ? { summary: t.aiSummary, sentiment: t.sentiment, missingInfo: triage?.missingInfo ?? [], reason: triage?.reason ?? null, status: t.aiStatus, blocking: t.blocking } : null,
    others: d.others.map((o) => ({ code: o.code, subject: o.subject, status: o.status })),
    similar: similar.map((s) => ({ code: `T-${s.number}`, subject: s.subject, status: s.status })),
    csat: t.csatRating ? { rating: t.csatRating, comment: t.csatComment } : null,
    mailMessageId: d.mailMessageId,
    portalUrl,
    editable: !merged && t.status !== "spam",
  };

  return (
    <>
      <AutoRefresh />
      <TicketHeader
        data={{
          id: t.id,
          code: d.code,
          subject: t.subject,
          status: t.status,
          priority: t.priority as TicketPriority,
          category: t.category,
          assigneeId: t.assigneeId,
          tags: t.tags,
          merged,
          blockableDomain: me.role === "admin" && domainOfSender && !PUBLIC_MAIL_DOMAINS.has(domainOfSender) ? domainOfSender : null,
          requesterEmail: t.requesterEmail,
          assignees: d.assignees,
        }}
      />
      <div className="mb-4 space-y-2 empty:hidden">
        {merged && d.mergedInto && <Alert>Questa richiesta è stata unita a <Link className="underline" href={`/assistenza/${d.mergedInto.code}`}>{d.mergedInto.code}</Link>: lavora su quella.</Alert>}
        {t.status === "spam" && <Alert>Segnata come spam. Dal menu puoi dire che non lo è.</Alert>}
        {t.status === "da_confermare" && <Alert>Il cliente non ha ancora confermato l&apos;indirizzo email: la richiesta non è visibile nelle liste.</Alert>}
        {d.duplicateOf && <Alert>Possibile doppione di <Link className="underline" href={`/assistenza/${d.duplicateOf.code}`}>{d.duplicateOf.code} · {d.duplicateOf.subject}</Link>. Se è lo stesso problema, uniscile dal menu.</Alert>}
        {d.previous && <Alert>Il cliente ha riaperto un tema già chiuso: <Link className="underline" href={`/assistenza/${d.previous.code}`}>{d.previous.code}</Link>.</Alert>}
        {d.sla.state === "scaduto" && <Alert tone="danger">{slaText(d.sla)}</Alert>}
        {t.aiStatus === "errore" && <Alert>L&apos;assistente non è riuscito ad analizzare la richiesta. Puoi riprovare dal pannello a destra.</Alert>}
        {!config.ready && <Alert>L&apos;assistenza non è attiva o manca la casella di posta: le risposte non partono finché non la configuri.</Alert>}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          <Conversation ticketId={t.id} code={d.code} messages={messages} events={events} users={users} now={now} />
          <Composer
            code={d.code}
            footer={ticketReplyFooter(t)}
            draft={draft}
            locked={locked}
            canned={canned}
            vars={{ nome: t.requesterName, codice: d.code, oggetto: t.subject, link: portalUrl, operatore: me.name }}
            canReply={canReply}
            aiAvailable={canReply && isAiConfigured() && !!config.account?.aiEnabled}
          />
        </div>
        <SidePanel data={side} />
      </div>
    </>
  );
}

function Alert({ children, tone }: { children: React.ReactNode; tone?: "danger" }) {
  return (
    <p role="status" className={`rounded-xl border px-4 py-2.5 text-sm ${tone === "danger" ? "border-destructive/40 bg-destructive/10" : "border-mail-important/40 bg-mail-important/10"}`}>
      {children}
    </p>
  );
}
