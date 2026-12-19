import {
  CalendarClock,
  CalendarDays,
  FolderKanban,
  FolderOpen,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  Mail,
  MailCheck,
  NotebookPen,
  Settings,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

/** Keys of the `shell-nav` catalog for the labels of the navigation items. */
export type NavLabelKey =
  | "nav.today"
  | "nav.mail"
  | "nav.approvals"
  | "nav.approvalsShort"
  | "nav.tickets"
  | "nav.projects"
  | "nav.calendar"
  | "nav.clients"
  | "nav.domains"
  | "nav.renewals"
  | "nav.files"
  | "nav.filesShort"
  | "nav.notes"
  | "nav.emailLog"
  | "nav.emailLogShort"
  | "nav.settings";

export type NavItem = {
  href: string;
  labelKey: NavLabelKey;
  /** Shorter label for the mobile bottom bar. */
  shortLabelKey: NavLabelKey;
  icon: LucideIcon;
  adminOnly?: boolean;
  /** A live counter shown on the item. */
  badge?: "mail" | "tickets" | "approvals";
  /** Hidden unless the viewer has this feature (decided on the server, see `ShellFeatures`). */
  requires?: "tickets" | "approvals";
};

/** Main destinations: shown in the sidebar and in the mobile bottom bar. */
export const MAIN_NAV: NavItem[] = [
  { href: "/", labelKey: "nav.today", shortLabelKey: "nav.today", icon: LayoutDashboard },
  { href: "/posta", labelKey: "nav.mail", shortLabelKey: "nav.mail", icon: Mail, badge: "mail" },
  { href: "/approvazioni", labelKey: "nav.approvals", shortLabelKey: "nav.approvalsShort", icon: ShieldCheck, badge: "approvals", requires: "approvals" },
  { href: "/assistenza", labelKey: "nav.tickets", shortLabelKey: "nav.tickets", icon: LifeBuoy, badge: "tickets", requires: "tickets" },
  { href: "/progetti", labelKey: "nav.projects", shortLabelKey: "nav.projects", icon: FolderKanban },
  { href: "/calendario", labelKey: "nav.calendar", shortLabelKey: "nav.calendar", icon: CalendarDays },
];

/** Secondary destinations: sidebar bottom group, mobile user menu. */
export const SECONDARY_NAV: NavItem[] = [
  { href: "/clienti", labelKey: "nav.clients", shortLabelKey: "nav.clients", icon: Users },
  { href: "/domini", labelKey: "nav.domains", shortLabelKey: "nav.domains", icon: Globe },
  { href: "/rinnovi", labelKey: "nav.renewals", shortLabelKey: "nav.renewals", icon: CalendarClock },
  { href: "/file", labelKey: "nav.files", shortLabelKey: "nav.filesShort", icon: FolderOpen },
  { href: "/note", labelKey: "nav.notes", shortLabelKey: "nav.notes", icon: NotebookPen },
  { href: "/email", labelKey: "nav.emailLog", shortLabelKey: "nav.emailLogShort", icon: MailCheck, adminOnly: true },
  { href: "/impostazioni", labelKey: "nav.settings", shortLabelKey: "nav.settings", icon: Settings, adminOnly: true },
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
