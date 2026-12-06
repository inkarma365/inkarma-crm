import { Clock, Download, FileText, Folder, FolderDown, Lock, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { PublicContacts, PublicFooter, PublicHeader, PublicShell } from "@/components/public/shell";
import { buttonVariants } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatShareBytes } from "@/server/files/shares-access";
import { loadPublicShare, publicCompany, type PublicItem } from "@/server/files/shares-public";
import { PasswordForm } from "./password-form";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const company = publicCompany(getDb()).name;
  return {
    title: `File condivisi · ${company}`,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

const card = "rounded-xl border bg-card p-5 shadow-xs sm:p-6";

const CLOSED_TEXT = {
  scaduto: { title: "Questo link è scaduto", body: "I file non sono più disponibili. Chiedi a chi te li ha inviati di mandarteli di nuovo." },
  revocato: { title: "Questo link non è più attivo", body: "Chi lo ha creato lo ha disattivato. Se ti serve ancora, chiedi un nuovo link." },
  file_eliminati: { title: "I file non sono più disponibili", body: "Sono stati eliminati. Chiedi a chi te li ha inviati di mandarteli di nuovo." },
} as const;

/**
 * Public page of a share (no session; the unguessable token is the access). Shows only what the
 * share contains: title, message, sender, expiry and its files. Not indexed; no referrer is sent.
 */
export default async function SharePage({ params }: Props) {
  const { token } = await params;
  const jar = await cookies();
  const view = await loadPublicShare(getDb(), token, (name) => jar.get(name)?.value, new Date());
  if (view.kind === "not_found") notFound();
  const { company } = view;

  let body: ReactNode;
  if (view.kind === "closed") {
    const t = CLOSED_TEXT[view.reason];
    body = (
      <section className={cn(card, "text-center")}>
        <Clock className="mx-auto size-8 text-muted-foreground" aria-hidden />
        <h1 className="mt-3 text-lg font-semibold">{t.title}</h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground text-pretty">{t.body}</p>
      </section>
    );
  } else if (view.kind === "unavailable") {
    body = (
      <section className={cn(card, "text-center")}>
        <TriangleAlert className="mx-auto size-8 text-muted-foreground" aria-hidden />
        <h1 className="mt-3 text-lg font-semibold">Non riusciamo a leggere i file</h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground text-pretty">
          Si tratta di un problema temporaneo. Riprova tra qualche minuto.
        </p>
      </section>
    );
  } else if (view.kind === "password") {
    body = (
      <section className={cn(card, "text-center")} aria-labelledby="share-title">
        <Lock className="mx-auto size-8 text-muted-foreground" aria-hidden />
        <h1 id="share-title" className="mt-3 text-lg font-semibold">
          Questi file sono protetti da password
        </h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground text-pretty">
          Inserisci la password che ti ha comunicato chi ti ha mandato il link.
        </p>
        <PasswordForm token={token} />
      </section>
    );
  } else {
    const dl = (path: string) => `/api/t/${token}/file?path=${encodeURIComponent(path)}`;
    const zip = (path?: string) => `/api/t/${token}/zip${path ? `?path=${encodeURIComponent(path)}` : ""}`;
    body = (
      <section aria-labelledby="share-title" className={card}>
        <h1 id="share-title" className="text-xl font-semibold tracking-tight text-balance sm:text-2xl">
          {view.title}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {view.sender ? `Da ${view.sender} · ` : ""}
          {view.fileCount} file
          {view.truncated ? " (elenco parziale)" : ""} · {formatShareBytes(view.totalBytes)}
        </p>
        {view.message && <p className="mt-4 rounded-lg bg-muted/60 p-3 text-sm leading-relaxed whitespace-pre-wrap break-words">{view.message}</p>}
        <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="size-4 shrink-0" aria-hidden />
          {view.expiresAt ? `Disponibile fino al ${formatWhen(view.expiresAt)}` : "Il link non ha scadenza"}
        </p>

        <a href={zip()} className={cn(buttonVariants({ size: "lg" }), "mt-5 min-h-11 w-full sm:w-auto")}>
          <FolderDown className="size-4" aria-hidden />
          Scarica tutto (ZIP)
        </a>

        <ul className="mt-5 divide-y rounded-lg border">
          {view.items.map((item) => (
            <ItemRows key={item.path} item={item} dl={dl} zip={zip} />
          ))}
        </ul>
        {view.truncated && (
          <p className="mt-2 text-xs text-muted-foreground">
            L&apos;elenco mostra i primi {view.fileCount} file: gli altri sono inclusi in «Scarica tutto».
          </p>
        )}
      </section>
    );
  }

  return (
    <PublicShell>
      <PublicHeader company={company} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 sm:py-10">
        {body}
        <PublicContacts company={company} />
      </main>
      <PublicFooter company={company} />
    </PublicShell>
  );
}

const rowLink =
  "flex min-h-11 items-center gap-3 px-3 py-2 text-sm underline-offset-4 hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none";

function ItemRows({ item, dl, zip }: { item: PublicItem; dl: (p: string) => string; zip: (p?: string) => string }) {
  if (item.type === "file") {
    return (
      <li>
        <a href={dl(item.path)} className={rowLink}>
          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 break-words">{item.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatShareBytes(item.size)}</span>
          <Download className="size-4 shrink-0" aria-hidden />
          <span className="sr-only">Scarica</span>
        </a>
      </li>
    );
  }
  return (
    <li>
      <a href={zip(item.path)} className={cn(rowLink, "bg-muted/30 font-medium")}>
        <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 break-words">{item.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">Cartella (ZIP)</span>
        <FolderDown className="size-4 shrink-0" aria-hidden />
        <span className="sr-only">Scarica la cartella come ZIP</span>
      </a>
      {item.files.length === 0 ? (
        <p className="px-3 py-2 pl-10 text-xs text-muted-foreground">La cartella è vuota.</p>
      ) : (
        <ul className="divide-y border-t">
          {item.files.map((f) => (
            <li key={f.path}>
              <a href={dl(f.path)} className={cn(rowLink, "pl-8")}>
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 break-words">{f.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatShareBytes(f.size)}</span>
                <Download className="size-4 shrink-0" aria-hidden />
                <span className="sr-only">Scarica</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
