"use client";

import { Activity, BellRing, Building2, FileText, LifeBuoy, Tags, Image as ImageIcon, Link2, Mail, MessageSquareText, Plug, ReceiptText, Route, UsersRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

const SECTIONS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/impostazioni", label: "Azienda", icon: Building2 },
  { href: "/impostazioni/logo", label: "Logo", icon: ImageIcon },
  { href: "/impostazioni/preventivi", label: "Preventivi", icon: ReceiptText },
  { href: "/impostazioni/utenti", label: "Utenti", icon: UsersRound },
  { href: "/impostazioni/categorie", label: "Categorie", icon: Tags },
  { href: "/impostazioni/regole", label: "Regole", icon: Route },
  { href: "/impostazioni/condizioni", label: "Condizioni", icon: FileText },
  { href: "/impostazioni/messaggi", label: "Messaggi", icon: MessageSquareText },
  { href: "/posta/impostazioni", label: "Posta", icon: Mail },
  { href: "/impostazioni/assistenza", label: "Assistenza", icon: LifeBuoy },
  { href: "/impostazioni/rinnovi", label: "Rinnovi e avvisi", icon: BellRing },
  { href: "/impostazioni/link", label: "Link", icon: Link2 },
  { href: "/impostazioni/stato-server", label: "Stato server", icon: Activity },
  { href: "/impostazioni/api", label: "API esterna", icon: Plug },
];

/** Settings sub-navigation: a scrollable pill row on phones, a side list from md up. */
export function SettingsNav() {
  const pathname = usePathname();
  const activeRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);
  return (
    <nav aria-label="Sezioni impostazioni" className="-mx-4 md:mx-0">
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
                {s.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
