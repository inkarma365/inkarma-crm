"use client";

import { ArrowLeft, BookOpen, Inbox, PenLine, Route, Sparkle, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/mailset-navigation";
import { cn } from "@/lib/utils";

// the assistant has no «sparkles» icon (UX.md): a pen, as it writes drafts
const SECTIONS: { href: string; label: "accounts" | "assistant" | "knowledge" | "skills" | "rules"; icon: LucideIcon }[] = [
  { href: "/posta/impostazioni/caselle", label: "accounts", icon: Inbox },
  { href: "/posta/impostazioni/assistente", label: "assistant", icon: PenLine },
  { href: "/posta/impostazioni/conoscenza", label: "knowledge", icon: BookOpen },
  { href: "/posta/impostazioni/skill", label: "skills", icon: Sparkle },
  { href: "/posta/impostazioni/regole", label: "rules", icon: Route },
];

const ITEM =
  "flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-9 md:rounded-lg md:border-transparent md:px-2.5";

/** Sub-navigation of the mail settings: like the CRM's `SettingsNav`. */
export function MailSettingsNav() {
  const t = useT(messages);
  const pathname = usePathname();
  const activeRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);
  return (
    <nav aria-label={t("sections")} className="-mx-4 md:mx-0">
      <ul className="flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:flex-col md:overflow-visible md:px-0 md:pb-0">
        {SECTIONS.map((s) => {
          const active = pathname === s.href || pathname.startsWith(`${s.href}/`);
          return (
            <li key={s.href} className="shrink-0">
              <Link
                ref={active ? activeRef : undefined}
                href={s.href}
                aria-current={active ? "page" : undefined}
                className={cn(ITEM, active && "border-foreground/15 bg-muted text-foreground md:border-transparent")}
              >
                <s.icon className={cn("hidden size-4 md:block", active && "text-brand")} aria-hidden />
                {t(s.label)}
              </Link>
            </li>
          );
        })}
        <li className="shrink-0 md:mt-3 md:border-t md:pt-3">
          <Link href="/posta" className={ITEM}>
            <ArrowLeft className="size-4" aria-hidden />
            {t("back")}
          </Link>
        </li>
      </ul>
    </nav>
  );
}
