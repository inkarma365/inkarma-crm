import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache, type ReactNode } from "react";
import { CircleCheck, Clock } from "lucide-react";
import { PublicContacts, PublicFooter, PublicHeader, PublicShell } from "@/components/public/shell";
import { SignPanel } from "@/components/public/sign-panel";
import { WS_DOT } from "@/components/shell/nav-items";
import { getDb } from "@/db/client";
import type { Workspace } from "@/domain/catalog";
import { DECLARATION } from "@/domain/documents";
import { formatDate, formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadSignPage, type SignPage } from "@/server/signature";

type Props = { params: Promise<{ token: string }> };

// one DB read per request for both generateMetadata and the page
const load = cache((token: string) => loadSignPage(getDb(), token, new Date()));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = load((await params).token);
  return {
    title: p.state === "not_found" ? "Link non valido" : `Firma scheda progetto ${p.code} · ${p.company.name}`,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

const card = "rounded-xl border bg-card p-5 shadow-xs sm:p-6";

function Frame({ page, children }: { page: Exclude<SignPage, { state: "not_found" }>; children: ReactNode }) {
  return (
    <PublicShell>
      <PublicHeader company={page.company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 sm:py-10">
        {children}
        <PublicContacts company={page.company} code={page.code} />
      </main>
      <PublicFooter company={page.company} />
    </PublicShell>
  );
}

function WorkspaceLine({ page }: { page: { workspace: Workspace; workspaceLabel: string } }) {
  return (
    <p className="flex items-center gap-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
      <span className={cn("size-2 rounded-full", WS_DOT[page.workspace])} aria-hidden />
      {page.workspaceLabel}
    </p>
  );
}

/** Expired / already signed: a clear message, no form. */
function StateCard({ icon: Icon, title, children }: { icon: typeof Clock; title: string; children: ReactNode }) {
  return (
    <section className={cn(card, "text-center")}>
      <Icon className="mx-auto size-8 text-muted-foreground" aria-hidden />
      <h1 className="mt-3 text-lg font-semibold">{title}</h1>
      <div className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground text-pretty">{children}</div>
    </section>
  );
}

/**
 * Remote signature of the project sheet (public: no session; the unguessable token is the
 * access). Shows only what the global constraint allows on public pages: code, work line, project
 * title and type, dates and company data, plus the line's conditions, the declaration, the name and
 * the pad. Never: notes, the brief, customer contacts, operator names.
 * Not indexed; no referrer is sent (next.config headers + metadata).
 */
export default async function SignPageRoute({ params }: Props) {
  const { token } = await params;
  const page = load(token);
  if (page.state === "not_found") notFound();

  if (page.state === "used") {
    return (
      <Frame page={page}>
        <StateCard icon={CircleCheck} title="Scheda progetto già firmata">
          La scheda del progetto <span className="font-mono font-medium text-foreground">{page.code}</span> è stata firmata il{" "}
          {formatWhen(page.signedAt)}. Non serve fare altro.
        </StateCard>
      </Frame>
    );
  }
  if (page.state === "expired") {
    return (
      <Frame page={page}>
        <StateCard icon={Clock} title="Link scaduto">
          Il link per firmare la scheda del progetto <span className="font-mono font-medium text-foreground">{page.code}</span> è
          scaduto il {formatDate(page.expiredAt)}. Ci contatti per riceverne uno nuovo.
        </StateCard>
      </Frame>
    );
  }

  return (
    <Frame page={page}>
      <section aria-labelledby="sign-title" className={card}>
        <WorkspaceLine page={page} />
        <h1 id="sign-title" className="mt-3">
          <span className="block text-sm text-muted-foreground">Firma della scheda progetto</span>
          <span className="mt-0.5 block text-2xl font-semibold tracking-tight break-words sm:text-3xl">{page.title}</span>
          <span className="mt-1 block font-mono text-sm text-muted-foreground">{page.code}</span>
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-pretty">
          Legga le condizioni di servizio e firmi qui sotto. Il link è valido fino al {formatDate(page.expiresAt)}.
        </p>
        <dl className="mt-5 grid gap-4 border-t pt-4 text-sm sm:grid-cols-[1fr_auto]">
          <div className="min-w-0">
            <dt className="text-muted-foreground">Tipo di progetto</dt>
            <dd className="mt-1.5 font-medium break-words">{page.typeLabel || "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Aperto il</dt>
            <dd className="mt-1.5 font-medium tabular-nums">{formatDate(page.createdAt)}</dd>
          </div>
        </dl>
      </section>

      <div className={card}>
        <h2 id="conditions-title" className="text-base font-semibold">
          Condizioni di servizio
        </h2>
        {/* scrollable and focusable, so it can be read with the keyboard too */}
        <div
          role="region"
          aria-labelledby="conditions-title"
          tabIndex={0}
          className="mt-3 max-h-[22rem] overflow-y-auto overscroll-contain rounded-lg border bg-muted/30 p-4 text-sm leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:max-h-[28rem]"
        >
          {page.conditions}
        </div>
      </div>

      <SignPanel token={token} code={page.code} declaration={DECLARATION} conditionsHash={page.conditionsHash} />
    </Frame>
  );
}
