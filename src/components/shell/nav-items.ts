import {
  CalendarClock,
  CalendarDays,
  FolderKanban,
  FolderOpen,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  Mail,
  Settings,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  /** Shorter label for the mobile bottom bar. */
  shortLabel: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  /** A live counter shown on the item. */
  badge?: "mail" | "tickets" | "approvals";
  /** Hidden unless the viewer has this feature (decided on the server, see `ShellFeatures`). */
  requires?: "tickets" | "approvals";
};

/** Main destinations: shown in the sidebar and in the mobile bottom bar. */
export const MAIN_NAV: NavItem[] = [
  { href: "/", label: "Oggi", shortLabel: "Oggi", icon: LayoutDashboard },
  { href: "/posta", label: "Posta", shortLabel: "Posta", icon: Mail, badge: "mail" },
  { href: "/approvazioni", label: "Approvazioni", shortLabel: "Approvaz.", icon: ShieldCheck, badge: "approvals", requires: "approvals" },
  { href: "/assistenza", label: "Assistenza", shortLabel: "Assistenza", icon: LifeBuoy, badge: "tickets", requires: "tickets" },
  { href: "/progetti", label: "Progetti", shortLabel: "Progetti", icon: FolderKanban },
  { href: "/calendario", label: "Calendario", shortLabel: "Calendario", icon: CalendarDays },
];

/** Secondary destinations: sidebar bottom group, mobile user menu. */
export const SECONDARY_NAV: NavItem[] = [
  { href: "/clienti", label: "Clienti", shortLabel: "Clienti", icon: Users },
  { href: "/domini", label: "Domini", shortLabel: "Domini", icon: Globe },
  { href: "/rinnovi", label: "Rinnovi", shortLabel: "Rinnovi", icon: CalendarClock },
  { href: "/file", label: "File e trasferimenti", shortLabel: "File", icon: FolderOpen },
  { href: "/impostazioni", label: "Impostazioni", shortLabel: "Impostazioni", icon: Settings, adminOnly: true },
];

export function isActivePath(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The only user data client shell components receive (keeps id/email out of the RSC payload). */
export type ShellUser = { name: string; role: "admin" | "user" };

/** What the viewer may use, computed on the server; `ticketBadge` and `approvalsBadge` are the first values of their counters. */
export type ShellFeatures = { tickets: boolean; ticketBadge: number; approvals: boolean; approvalsBadge: number };

/** The items of `items` this viewer may see. */
export const visibleNav = (items: NavItem[], features: ShellFeatures): NavItem[] => items.filter((i) => !i.requires || features[i.requires]);

/** An external link from Impostazioni › Link, already filtered for the viewer. */
export type ShellLink = { label: string; url: string };
