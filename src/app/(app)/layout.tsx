import { cookies } from "next/headers";
import { PlacesEnabledProvider } from "@/components/address/places-suggest";
import { NewsDialog } from "@/components/news/news-dialog";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { BottomNav } from "@/components/shell/bottom-nav";
import { MainFrame } from "@/components/shell/main-frame";
import { MobileTopBar } from "@/components/shell/mobile-top-bar";
import { SearchBarButton, SearchProvider } from "@/components/shell/search-command";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getDb } from "@/db/client";
import { LATEST_NEWS } from "@/domain/news";
import { localizedNews } from "@/i18n/news-hr";
import { getLocale, getT } from "@/i18n/server";
import shellNav from "@/i18n/messages/shell-nav";
import { getSettings } from "@/server/settings";
import { pendingCountFor } from "@/server/api/approvals";
import { requireUser } from "@/lib/session";
import { lastSeenNews } from "@/server/news";
import { placesEnabled } from "@/server/places";
import { canUseTickets } from "@/server/tickets/core";
import { badgeCount } from "@/server/tickets/staff";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const shellUser = { name: user.name, role: user.role };
  // admin-only links are dropped here, on the server: they never reach a non-admin's browser
  const links = getSettings(getDb())
    .links.filter((l) => !l.adminOnly || user.role === "admin")
    .map(({ label, url }) => ({ label, url }));
  // the Assistenza item exists only for those who may work on it; its counter starts from the server
  const tickets = canUseTickets(getDb(), user);
  // Approvazioni: admins always see it while the agent API is on; an assignee only while something waits for them
  const approvalsWaiting = pendingCountFor(getDb(), user.id, new Date());
  const approvals = approvalsWaiting > 0 || (user.role === "admin" && getSettings(getDb()).api.enabled);
  const features = { tickets, ticketBadge: tickets ? badgeCount(getDb(), user) : 0, approvals, approvalsBadge: approvalsWaiting };
  // releases the account has not read yet, in its language (Italian text when there is no translation)
  const lastSeen = lastSeenNews(getDb(), user.id);
  const news = localizedNews(user.role, await getLocale()).filter((r) => r.n > lastSeen);
  const t = await getT(shellNav);
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <TooltipProvider>
      <SearchProvider>
        <a
          href="#contenuto"
          className="sr-only z-50 rounded-md bg-background px-4 py-3 text-sm font-medium shadow-lg ring-2 ring-ring focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          {t("aria.skip")}
        </a>
        <SidebarProvider defaultOpen={defaultOpen}>
          <AppSidebar user={shellUser} links={links} features={features} />
          {/* min-w-0: a flex item never grows past the viewport to fit wide content */}
          <SidebarInset className="min-w-0">
            <MobileTopBar user={shellUser} links={links} />
            <div className="hidden h-14 items-center gap-3 px-4 md:flex">
              <SidebarTrigger className="-ml-1" />
              <SearchBarButton />
            </div>
            <MainFrame>
              <PlacesEnabledProvider enabled={placesEnabled()}>{children}</PlacesEnabledProvider>
            </MainFrame>
            <BottomNav features={features} />
            <InstallPrompt />
            {news.length > 0 && <NewsDialog releases={news} latest={LATEST_NEWS} />}
          </SidebarInset>
        </SidebarProvider>
      </SearchProvider>
    </TooltipProvider>
  );
}
