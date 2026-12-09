"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { markNewsSeenAction } from "@/app/(app)/novita/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { NewsRelease } from "@/domain/news";
import { useLocale, useT } from "@/i18n/client";
import shellNews from "@/i18n/messages/shell-news";
import { NewsList } from "./news-list";

/** The intake form is filled in with the customer waiting: the news come after. */
const NOT_NOW = /^\/progetti\/nuovo$/;
const NEWS_PAGE = "/novita";
/** On the page, these go first. */
const WAIT_FOR = '[role="dialog"], [role="alertdialog"], [data-news-wait]';
/** Lets a page that opens its own window on load (e.g. `?firma=1`) go first. */
const DELAY_MS = 600;

/**
 * Opens once when the account has unread news. Closing it in any way counts as read. It waits
 * during an intake, while another window is open or while an element marked `data-news-wait` (the
 * print banner after "Salva e stampa") is on the page, and tries again at the next page.
 */
export function NewsDialog({ releases, latest }: { releases: NewsRelease[]; latest: number }) {
  const t = useT(shellNews);
  const locale = useLocale();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState(false);

  const markRead = useCallback(() => {
    setOpen(false);
    setRead(true);
    // offline or a stale page: nothing to tell the user, the news simply show again next time
    markNewsSeenAction(latest).catch(() => {});
  }, [latest]);

  useEffect(() => {
    if (read || open || NOT_NOW.test(pathname)) return;
    const timer = setTimeout(() => {
      // the page that lists every release is the reading itself
      if (pathname === NEWS_PAGE) markRead();
      else if (!document.querySelector(WAIT_FOR)) setOpen(true);
    }, DELAY_MS);
    return () => clearTimeout(timer);
  }, [pathname, read, open, markRead]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && markRead()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("dialog.title")}</DialogTitle>
          <DialogDescription>{t("dialog.description")}</DialogDescription>
        </DialogHeader>
        {/* focusable: the text can be scrolled from the keyboard too */}
        <div tabIndex={0} role="group" aria-label={t("dialog.list")} className="-mx-1 min-h-0 overflow-y-auto px-1">
          <NewsList releases={releases} heading="h3" locale={locale} />
        </div>
        <DialogFooter className="sm:justify-between">
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href={NEWS_PAGE} onClick={markRead}>
              {t("dialog.all")}
            </Link>
          </Button>
          <Button type="button" className="h-11 md:h-9" onClick={markRead}>
            {t("dialog.gotIt")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
