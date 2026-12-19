"use client";

import { ChevronsUpDown, ExternalLink } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { BRAND_NAME, Wordmark } from "@/components/brand/wordmark";
import { useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import shellNav from "@/i18n/messages/shell-nav";
import { MailBadge } from "./mail-badge";
import { MAIN_NAV, SECONDARY_NAV, isActivePath, visibleNav, type NavItem, type ShellFeatures, type ShellLink, type ShellUser } from "./nav-items";
import { ApprovalsBadge } from "./approvals-badge";
import { TicketBadge } from "./ticket-badge";
import { NavPending } from "./nav-pending";
import { NewIntakeSidebarButton } from "./new-intake-button";
import { UserAvatar, UserMenu } from "./user-menu";

function NavLink({ item, pathname, ticketBadge, approvalsBadge }: { item: NavItem; pathname: string; ticketBadge: number; approvalsBadge: number }) {
  const t = useT(shellNav);
  const active = isActivePath(pathname, item.href);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={t(item.labelKey)}
        className="relative h-10 data-active:bg-sidebar-accent data-active:font-semibold"
      >
        <Link href={item.href} aria-current={active ? "page" : undefined}>
          <item.icon className={active ? "text-brand" : undefined} />
          <span>{t(item.labelKey)}</span>
          {item.badge === "mail" && (
            <MailBadge className="ml-auto group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0 group-data-[collapsible=icon]:right-0 group-data-[collapsible=icon]:ml-0 group-data-[collapsible=icon]:size-2.5 group-data-[collapsible=icon]:h-2.5 group-data-[collapsible=icon]:min-w-2.5 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:[&>[aria-hidden]]:hidden" />
          )}
          {item.badge === "tickets" && (
            <TicketBadge initial={ticketBadge} className="ml-auto group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0 group-data-[collapsible=icon]:right-0 group-data-[collapsible=icon]:ml-0 group-data-[collapsible=icon]:size-2.5 group-data-[collapsible=icon]:h-2.5 group-data-[collapsible=icon]:min-w-2.5 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:[&>[aria-hidden]]:hidden" />
          )}
          {item.badge === "approvals" && (
            <ApprovalsBadge initial={approvalsBadge} className="ml-auto group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0 group-data-[collapsible=icon]:right-0 group-data-[collapsible=icon]:ml-0 group-data-[collapsible=icon]:size-2.5 group-data-[collapsible=icon]:h-2.5 group-data-[collapsible=icon]:min-w-2.5 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:[&>[aria-hidden]]:hidden" />
          )}
          <NavPending className="inset-x-2 bottom-0.5" />
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Desktop sidebar (md and up), collapsible to icons. Hidden on mobile (see BottomNav). */
export function AppSidebar({ user, links, features }: { user: ShellUser; links: ShellLink[]; features: ShellFeatures }) {
  const t = useT(shellNav);
  const tl = useT(labels);
  const pathname = usePathname();
  const secondary = SECONDARY_NAV.filter((i) => !i.adminOnly || user.role === "admin");
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip={BRAND_NAME}>
              <Link href="/">
                <span className="flex aspect-square size-8 items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element -- static SVG mark */}
                  <img src="/icons/mark.svg" alt="" width={26} height={28} className="h-7 w-auto" />
                </span>
                {/* "!": SidebarMenuButton sizes every svg inside it as a 16px icon */}
                <Wordmark className="h-5! w-auto! text-brand-ink" />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <NewIntakeSidebarButton />
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {visibleNav(MAIN_NAV, features).map((item) => (
                <NavLink key={item.href} item={item} pathname={pathname} ticketBadge={features.ticketBadge} approvalsBadge={features.approvalsBadge} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarSeparator />
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {secondary.map((item) => (
                <NavLink key={item.href} item={item} pathname={pathname} ticketBadge={features.ticketBadge} approvalsBadge={features.approvalsBadge} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {links.length > 0 && (
          <>
            <SidebarSeparator />
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu aria-label={t("aria.quickLinks")}>
                  {links.map((l) => (
                    <SidebarMenuItem key={`${l.label}|${l.url}`}>
                      <SidebarMenuButton asChild tooltip={l.label} className="h-10">
                        <a href={l.url} target="_blank" rel="noopener noreferrer">
                          <ExternalLink />
                          <span>{l.label}</span>
                          <span className="sr-only">{t("aria.newTab")}</span>
                        </a>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </>
        )}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <UserMenu
              user={user}
              side="right"
              align="end"
              trigger={
                <SidebarMenuButton size="lg">
                  {/* name from content: "Menu utente <nome> <ruolo>" contains the visible text (WCAG 2.5.3) */}
                  <span className="sr-only">{t("user.menu")}</span>
                  <UserAvatar name={user.name} className="size-8" decorative />
                  <span className="grid flex-1 text-left leading-tight">
                    <span className="truncate text-sm font-medium">{user.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{tl(`role.${user.role}`)}</span>
                  </span>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              }
            />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
