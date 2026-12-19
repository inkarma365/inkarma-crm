"use client";

import Link from "next/link";
import { Wordmark } from "@/components/brand/wordmark";
import { useT } from "@/i18n/client";
import shellNav from "@/i18n/messages/shell-nav";
import type { ShellLink, ShellUser } from "./nav-items";
import { SearchIconButton } from "./search-command";
import { UserAvatar, UserMenu } from "./user-menu";

/** Compact mobile top bar: app name, search and user menu (Clienti, Impostazioni, tema, Esci). */
export function MobileTopBar({ user, links }: { user: ShellUser; links: ShellLink[] }) {
  const t = useT(shellNav);
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
      <Link href="/" className="flex items-center gap-2.5">
        <span className="flex size-7 items-center justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG mark */}
          <img src="/icons/mark.svg" alt="" width={24} height={26} className="h-[26px] w-auto" />
        </span>
        <Wordmark className="h-[19px] w-auto text-brand-ink" />
      </Link>
      <div className="-mr-1 flex items-center gap-1">
        <SearchIconButton />
        <UserMenu
          user={user}
          withNav
          links={links}
          trigger={
            // name from content, "Menu utente AT": it contains the visible initials (WCAG 2.5.3)
            <button type="button" className="flex size-11 items-center justify-center rounded-full">
              <span className="sr-only">{t("user.menu")}</span>
              <UserAvatar name={user.name} className="size-9" />
            </button>
          }
        />
      </div>
    </header>
  );
}
