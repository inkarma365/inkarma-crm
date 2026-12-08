"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { MailBadge } from "./mail-badge";
import { MAIN_NAV, isActivePath, visibleNav, type NavItem, type ShellFeatures } from "./nav-items";
import { ApprovalsBadge } from "./approvals-badge";
import { TicketBadge } from "./ticket-badge";
import { NavPending } from "./nav-pending";
import { NewIntakeFab } from "./new-intake-button";
import { useT } from "@/i18n/client";
import shellNav from "@/i18n/messages/shell-nav";

function BarLink({ item, pathname, ticketBadge, approvalsBadge }: { item: NavItem; pathname: string; ticketBadge: number; approvalsBadge: number }) {
  const t = useT(shellNav);
  const active = isActivePath(pathname, item.href);
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted-foreground transition-colors",
        active && "text-foreground",
      )}
    >
      {active ? <span className="absolute top-0 h-0.5 w-8 rounded-full bg-brand" aria-hidden /> : <NavPending className="top-0 w-8" />}
      <span className="relative">
        <item.icon className={cn("size-5", active && "text-brand")} />
        {item.badge === "mail" && <MailBadge className="absolute -top-1.5 left-3" />}
        {item.badge === "tickets" && <TicketBadge initial={ticketBadge} className="absolute -top-1.5 left-3" />}
        {item.badge === "approvals" && <ApprovalsBadge initial={approvalsBadge} className="absolute -top-1.5 left-3" />}
      </span>
      {t(item.shortLabelKey)}
    </Link>
  );
}

/** Focused task screens with their own sticky action bar: no bottom bar there. */
const HIDDEN_ON = /^\/progetti\/nuovo$/;

/** Mobile bottom bar: Oggi, Posta, [Approvazioni], [Assistenza], [+], Progetti, Calendario (MAIN_NAV order, the button in the middle). */
export function BottomNav({ features }: { features: ShellFeatures }) {
  const t = useT(shellNav);
  const pathname = usePathname();
  if (HIDDEN_ON.test(pathname)) return null;
  const items = visibleNav(MAIN_NAV, features);
  const half = Math.ceil(items.length / 2);
  return (
    <nav
      aria-label={t("aria.mainNav")}
      className="fixed inset-x-0 bottom-0 z-30 grid auto-cols-fr grid-flow-col border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      {items.slice(0, half).map((item) => (
        <BarLink key={item.href} item={item} pathname={pathname} ticketBadge={features.ticketBadge} approvalsBadge={features.approvalsBadge} />
      ))}
      <NewIntakeFab />
      {items.slice(half).map((item) => (
        <BarLink key={item.href} item={item} pathname={pathname} ticketBadge={features.ticketBadge} approvalsBadge={features.approvalsBadge} />
      ))}
    </nav>
  );
}
