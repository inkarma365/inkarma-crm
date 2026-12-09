"use client";

import { Activity, BellRing, Building2, FileText, LifeBuoy, Tags, Image as ImageIcon, Link2, Mail, MessageSquareText, Plug, ReceiptText, Route, UsersRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useT } from "@/i18n/client";
import shared from "@/i18n/messages/settings-shared";
import { cn } from "@/lib/utils";

const SECTIONS = [
  { href: "/impostazioni", label: "azienda", icon: Building2 },
  { href: "/impostazioni/logo", label: "logo", icon: ImageIcon },
  { href: "/impostazioni/preventivi", label: "preventivi", icon: ReceiptText },
  { href: "/impostazioni/utenti", label: "utenti", icon: UsersRound },
  { href: "/impostazioni/categorie", label: "categorie", icon: Tags },
  { href: "/impostazioni/regole", label: "regole", icon: Route },
  { href: "/impostazioni/condizioni", label: "condizioni", icon: FileText },
  { href: "/impostazioni/messaggi", label: "messaggi", icon: MessageSquareText },
  { href: "/posta/impostazioni", label: "posta", icon: Mail },
  { href: "/impostazioni/assistenza", label: "assistenza", icon: LifeBuoy },
  { href: "/impostazioni/rinnovi", label: "rinnovi", icon: BellRing },
  { href: "/impostazioni/link", label: "link", icon: Link2 },
  { href: "/impostazioni/stato-server", label: "statoServer", icon: Activity },
  { href: "/impostazioni/api", label: "api", icon: Plug },
] as const satisfies readonly { href: string; label: string; icon: LucideIcon }[];

/** Settings sub-navigation: a scrollable pill row on phones, a side list from md up. */
export function SettingsNav() {
  const t = useT(shared);
  const pathname = usePathname();
  const activeRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);
  return (
    <nav aria-label={t("nav.aria")} className="-mx-4 md:mx-0">
      <ul className="flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:flex-col md:overflow-visible md:px-0 md:pb-0">
        {SECTIONS.map((s) => {
          const active = pathname === s.href || (s.href === "/impostazioni/api" && pathname.startsWith(`${s.href}/`));
          return (
            <li key={s.href} className="shrink-0">
              <Link
                ref={active ? activeRef : undefined}
                href={s.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:min-h-9 md:rounded-lg md:border-transparent md:px-2.5",
                  active && "border-foreground/15 bg-muted text-foreground md:border-transparent",
                )}
              >
                <s.icon className={cn("hidden size-4 md:block", active && "text-brand")} aria-hidden />
                {t(`nav.${s.label}`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
