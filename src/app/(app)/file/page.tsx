import { Link2, Send } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { FilesBrowser } from "@/components/files/files-browser";
import { cleanPath } from "@/components/files/paths";
import type { ClientEntry, Listing, StorageId } from "@/components/files/types";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { getLocale, getT } from "@/i18n/server";
import filesBrowser from "@/i18n/messages/files-browser";
import filesPages from "@/i18n/messages/files-pages";
import labels from "@/i18n/messages/labels";
import { requireUser } from "@/lib/session";
import { UserError, userMessage } from "@/server/errors";
import { normalizeDrivePath, configuredStorages, getDriver } from "@/server/files/storage";
import type { DriveEntry } from "@/server/files/types";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(filesPages))("meta.files") };
}

const toClient = (e: DriveEntry): ClientEntry => ({
  name: e.name,
  path: e.path,
  type: e.type,
  size: e.size,
  modifiedAt: e.modifiedAt ? e.modifiedAt.toISOString() : null,
  mime: e.mime,
});

/**
 * Both archives behind two tabs. The first listing is read here (so the page opens with its data
 * and a bookmarked folder works); moving between folders afterwards is done in the browser.
 */
export default async function FilePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser();
  const t = await getT(filesPages);
  const tb = await getT(filesBrowser);
  const tl = await getT(labels);
  const sp = await searchParams;
  const storages = configuredStorages();
  const locale = await getLocale();
  const storage: StorageId = sp.storage === "hetzner" ? "hetzner" : "locale";
  const configured = storages.find((s) => s.id === storage)?.configured ?? false;

  let path = "";
  let initialError: string | null = null;
  const rawPath = typeof sp.path === "string" ? sp.path : "";
  const clean = cleanPath(rawPath);
  if (clean === null) initialError = t("files.invalidPath");
  else {
    try {
      path = normalizeDrivePath(clean);
    } catch {
      initialError = t("files.invalidPath");
    }
  }

  let listing: Listing | null = null;
  if (configured && !initialError) {
    try {
      const driver = getDriver(storage);
      const [entries, space] = await Promise.all([driver.list(path), driver.space().catch(() => ({ usedBytes: null, freeBytes: null }))]);
      listing = { entries: entries.map(toClient), space };
    } catch (e) {
      initialError = e instanceof UserError ? userMessage(e, "file/list", locale) : tb("listing.unreachable", { storage: tl(storage === "hetzner" ? "storage.hetzner" : "storage.locale") });
      if (!(e instanceof UserError)) console.error("[file] list", e instanceof Error ? `${e.name}: ${e.message}` : "errore");
    }
  }

  return (
    <>
      <PageHeader
        title={t("files.title")}
        description={t("files.description")}
        actions={
          <>
            <Button asChild variant="outline" className="h-11 md:h-9">
              <Link href="/file/condivisioni">
                <Link2 aria-hidden />
                <span className="max-sm:sr-only">{t("files.shares")}</span>
              </Link>
            </Button>
            <Button asChild className="h-11 md:h-9">
              <Link href="/file/trasferimento">
                <Send aria-hidden />
                <span className="max-sm:sr-only">{t("files.newTransfer")}</span>
              </Link>
            </Button>
          </>
        }
      />
      <FilesBrowser
        storages={storages}
        initialStorage={storage}
        initialPath={path}
        initialListing={listing}
        initialError={initialError}
        nowIso={new Date().toISOString()}
      />
    </>
  );
}
