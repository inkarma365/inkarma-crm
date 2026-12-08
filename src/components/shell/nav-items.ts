import {
  CalendarClock,
  CalendarDays,
  FolderOpen,
  Globe,
  Megaphone,
  LayoutDashboard,
  MailCheck,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { type Workspace } from "@/domain/catalog";

export type NavItem = {
  href: string;
  label: string;
  /** Shorter label for the mobile bottom bar. */
  shortLabel: string;
  icon: LucideIcon;
  /** Workspace accent, when the item belongs to one. */
  workspace?: Workspace;
  adminOnly?: boolean;
};

/** Main destinations: shown in the sidebar and in the mobile bottom bar. */
export const MAIN_NAV: NavItem[] = [
  { href: "/", label: "Oggi", shortLabel: "Oggi", icon: LayoutDashboard },
  { href: "/w/web", label: "Progetti web", shortLabel: "Web", icon: Globe, workspace: "web" },
  { href: "/w/mkt", label: "Marketing", shortLabel: "Marketing", icon: Megaphone, workspace: "mkt" },
  { href: "/calendario", label: "Calendario", shortLabel: "Calendario", icon: CalendarDays },
];

/** Secondary destinations: sidebar bottom group, mobile user menu. */
export const SECONDARY_NAV: NavItem[] = [
  { href: "/clienti", label: "Clienti", shortLabel: "Clienti", icon: Users },
  { href: "/domini", label: "Domini", shortLabel: "Domini", icon: Globe },
  { href: "/rinnovi", label: "Rinnovi", shortLabel: "Rinnovi", icon: CalendarClock },
  { href: "/file", label: "File e trasferimenti", shortLabel: "File", icon: FolderOpen },
  { href: "/email", label: "Email inviate", shortLabel: "Email", icon: MailCheck, adminOnly: true },
  { href: "/impostazioni", label: "Impostazioni", shortLabel: "Impostazioni", icon: Settings, adminOnly: true },
];

export function isActivePath(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** Workspace dot color classes (static strings so Tailwind keeps them). */
export const WS_DOT: Record<Workspace, string> = { web: "bg-ws-web", mkt: "bg-ws-mkt" };

/** The only user data client shell components receive (keeps id/email out of the RSC payload). */
export type ShellUser = { name: string; role: "admin" | "user" };
