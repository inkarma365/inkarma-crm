import { ArrowLeft, FolderOpen, Lock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { describeUserAgent, formatCount, shareStatus } from "@/components/files/format";
import { baseName, browserHref, parentPath } from "@/components/files/paths";
import { ResendButton, ShareActions } from "@/components/files/share-actions";
import { ShareKindBadge, ShareStatusBadge } from "@/components/files/share-badges";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { formatDate, formatDateTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { STORAGE_LABELS } from "@/server/files/types";
import { getShareDetail } from "@/server/files/shares";

export const metadata: Metadata = { title: "Condivisione · inKarma CRM" };

const EMAIL_STATUS = {
  in_invio: { label: "In invio", variant: "secondary" },
  inviata: { label: "Inviata", variant: "secondary" },
  errore: { label: "Non inviata", variant: "destructive" },
} as const;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children}</dd>
    </div>
  );
}

function Section({ title, children, count }: { title: string; children: React.ReactNode; count?: string }) {
  return (
    <section className="mt-8" aria-labelledby={`s-${title}`}>
      <h2 id={`s-${title}`} className="mb-2 flex items-baseline gap-2 text-base font-semibold">
        {title}
        {count && <span className="text-sm font-normal text-muted-foreground">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

/** One share: what is shared, who got it, who downloaded and when. */
export default async function ShareDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const now = new Date();
  const d = getShareDetail(getDb(), id.slice(0, 100), now);
  if (!d) notFound();
  const { share, recipients, downloads } = d;
  const status = shareStatus(share, now);
  const usable = status === "attivo";

  return (
    <>
      <PageHeader
        title={share.title}
        description={`${share.kind === "link" ? "Link" : "Trasferimento"} creato il ${formatDateTime(share.createdAt)}${d.createdByName ? ` da ${d.createdByName}` : ""}`}
        actions={
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href="/file/condivisioni">
              <ArrowLeft aria-hidden />
              <span className="max-sm:sr-only">Tutte le condivisioni</span>
            </Link>
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ShareStatusBadge status={status} />
        <ShareKindBadge kind={share.kind} />
        {share.proposedByActionId && (
          <Badge variant="outline" className="font-normal">
            Proposta dall&apos;agente
          </Badge>
        )}
        {share.passwordHash && (
          <Badge variant="outline" className="font-normal">
            <Lock aria-hidden /> Con password
          </Badge>
        )}
      </div>

      <ShareActions shareId={share.id} title={share.title} status={status} kind={share.kind} deletesFiles={share.deleteFilesOnExpiry} />

      <dl className="mt-6 grid gap-4 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Scadenza">{share.expiresAt ? formatDateTime(share.expiresAt) : "Nessuna"}</Fact>
        <Fact label="Download">
          {share.downloadCount === 0 ? "Nessuno" : formatCount(share.downloadCount, "download", "download")}
          {share.lastDownloadAt && <span className="block text-xs text-muted-foreground">l&apos;ultimo il {formatDateTime(share.lastDownloadAt)}</span>}
        </Fact>
        <Fact label="Archivio">{STORAGE_LABELS[share.storage]}</Fact>
        <Fact label="Cliente">
          {d.customer ? (
            <Link href={`/clienti/${d.customer.id}`} className="underline underline-offset-4">
              {d.customer.name}
            </Link>
          ) : (
            "—"
          )}
        </Fact>
        <Fact label="Avviso al download">{share.notifyOnDownload ? "Sì" : "No"}</Fact>
        {share.kind === "trasferimento" && <Fact label="File alla scadenza">{share.filesDeletedAt ? `Eliminati il ${formatDate(share.filesDeletedAt)}` : share.deleteFilesOnExpiry ? "Vengono eliminati" : "Restano nell'archivio"}</Fact>}
        {share.message && (
          <div className="sm:col-span-2 lg:col-span-4">
            <Fact label="Messaggio">
              <span className="whitespace-pre-wrap">{share.message}</span>
            </Fact>
          </div>
        )}
      </dl>

      <Section title="Cosa è condiviso" count={formatCount(share.paths.length, "elemento", "elementi")}>
        {share.filesDeletedAt ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">I file di questo trasferimento sono stati eliminati.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {share.paths.map((p) => (
              <li key={p} className="flex items-center gap-2 py-1 pl-3">
                <span className="min-w-0 flex-1 truncate text-sm" title={p}>
                  {share.kind === "trasferimento" && share.paths.length === 1 ? p : baseName(p)}
                </span>
                <Button asChild variant="ghost" size="sm" className="h-11 md:h-8">
                  <Link href={browserHref(share.storage, parentPath(p))} aria-label={`Apri la cartella di ${baseName(p)} nei file`}>
                    <FolderOpen aria-hidden />
                    <span className="max-sm:sr-only">Apri nei file</span>
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Destinatari" count={recipients.length > 0 ? formatCount(recipients.length, "persona", "persone") : undefined}>
        {recipients.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Nessuna email inviata: chi ha il link può scaricare. Puoi aggiungere dei destinatari per sapere chi scarica.</p>
        ) : (
          <>
            <ul className="divide-y rounded-lg border md:hidden">
              {recipients.map((r) => (
                <li key={r.id} className="flex items-center gap-1 py-1 pr-1 pl-3">
                  <div className="min-w-0 flex-1 py-1">
                    <p className="truncate text-sm font-medium">{r.email}</p>
                    <p className="text-xs text-muted-foreground">
                      {EMAIL_STATUS[r.emailStatus].label} · {r.firstDownloadAt ? `ha scaricato il ${formatDateTime(r.firstDownloadAt)}` : "non ha ancora scaricato"}
                    </p>
                    {r.emailError && <p className="text-xs text-destructive">{r.emailError}</p>}
                  </div>
                  <ResendButton shareId={share.id} recipientId={r.id} email={r.email} disabled={!usable} />
                </li>
              ))}
            </ul>
            <div className="hidden overflow-hidden rounded-lg border md:block">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>Email</TableHead>
                    <TableHead>Invio</TableHead>
                    <TableHead>Primo download</TableHead>
                    <TableHead className="text-right">Download</TableHead>
                    <TableHead className="w-28">
                      <span className="sr-only">Azioni</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recipients.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="max-w-72 truncate font-medium">{r.email}</TableCell>
                      <TableCell>
                        <Badge variant={EMAIL_STATUS[r.emailStatus].variant}>{EMAIL_STATUS[r.emailStatus].label}</Badge>
                        {r.emailStatus === "errore" && r.emailError && <span className="mt-0.5 block text-xs text-destructive">{r.emailError}</span>}
                        {r.sentAt && r.emailStatus === "inviata" && <span className="mt-0.5 block text-xs text-muted-foreground">{formatDateTime(r.sentAt)}</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{r.firstDownloadAt ? formatDateTime(r.firstDownloadAt) : <span className="text-muted-foreground">Non ancora</span>}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.downloadCount}</TableCell>
                      <TableCell className="text-right">
                        <ResendButton shareId={share.id} recipientId={r.id} email={r.email} disabled={!usable} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Section>

      <Section title="Cronologia dei download" count={downloads.length > 0 ? `ultimi ${downloads.length}` : undefined}>
        {downloads.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Nessuno ha ancora scaricato.</p>
        ) : (
          <>
            <ul className="divide-y rounded-lg border md:hidden">
              {downloads.map((x) => (
                <li key={x.id} className="space-y-0.5 px-3 py-2.5">
                  <p className="truncate text-sm font-medium">{x.recipientEmail ?? "Link generico"}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(x.at)} · {x.path ? baseName(x.path) : "Tutti i file (ZIP)"}
                  </p>
                  <p className="text-xs text-muted-foreground">{[describeUserAgent(x.userAgent), x.ip].filter((v) => v && v !== "—").join(" · ")}</p>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-hidden rounded-lg border md:block">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>Quando</TableHead>
                    <TableHead>Chi</TableHead>
                    <TableHead>Cosa</TableHead>
                    <TableHead>Dispositivo</TableHead>
                    <TableHead>Indirizzo IP</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {downloads.map((x) => (
                    <TableRow key={x.id}>
                      <TableCell className="whitespace-nowrap">{formatDateTime(x.at)}</TableCell>
                      <TableCell className="max-w-56 truncate">{x.recipientEmail ?? <span className="text-muted-foreground">Link generico</span>}</TableCell>
                      <TableCell className="max-w-56 truncate">{x.path ? baseName(x.path) : "Tutti i file (ZIP)"}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{describeUserAgent(x.userAgent)}</TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">{x.ip ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Section>
    </>
  );
}
