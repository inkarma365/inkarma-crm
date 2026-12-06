"use client";

import { ChevronsUpDown } from "lucide-react";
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
import { MAIN_NAV, SECONDARY_NAV, WS_DOT, isActivePath, type NavItem, type ShellUser } from "./nav-items";
import { NavPending } from "./nav-pending";
import { NewIntakeSidebarButton } from "./new-intake-button";
import { ROLE_LABEL, UserAvatar, UserMenu } from "./user-menu";

function NavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActivePath(pathname, item.href);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={item.label}
        className="relative h-10 data-active:bg-sidebar-accent data-active:font-semibold"
      >
        <Link href={item.href} aria-current={active ? "page" : undefined}>
          <item.icon className={active ? "text-brand" : undefined} />
          <span>{item.label}</span>
          {item.workspace && (
            <span className={`ml-auto size-2 rounded-full ${WS_DOT[item.workspace]}`} aria-hidden />
          )}
          <NavPending className="inset-x-2 bottom-0.5" />
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Desktop sidebar (md and up), collapsible to icons. Hidden on mobile (see BottomNav). */
export function AppSidebar({ user }: { user: ShellUser }) {
  const pathname = usePathname();
  const secondary = SECONDARY_NAV.filter((i) => !i.adminOnly || user.role === "admin");
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip="inKarma">
              <Link href="/">
                <span className="flex aspect-square size-8 items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element -- static SVG mark */}
                  <img src="/icons/mark.svg" alt="" width={26} height={28} className="h-7 w-auto" />
                </span>
                <span className="text-base font-semibold tracking-tight">inKarma</span>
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
              {MAIN_NAV.map((item) => (
                <NavLink key={item.href} item={item} pathname={pathname} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarSeparator />
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {secondary.map((item) => (
                <NavLink key={item.href} item={item} pathname={pathname} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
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
                  <span className="sr-only">Menu utente</span>
                  <UserAvatar name={user.name} className="size-8" decorative />
                  <span className="grid flex-1 text-left leading-tight">
                    <span className="truncate text-sm font-medium">{user.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{ROLE_LABEL[user.role]}</span>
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
