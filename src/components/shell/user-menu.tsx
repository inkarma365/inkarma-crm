"use client";

import { ExternalLink, LogOut, Monitor, Moon, Sparkles, Sun, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import type { ReactNode } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { clearIntakeDrafts } from "@/domain/intake";
import { signOut } from "@/lib/auth-client";
import { initials } from "@/lib/format";
import { guardedNavigate } from "@/lib/nav-guard";
import { cleanupDeviceOnSignOut } from "@/lib/pwa";
import { SECONDARY_NAV, type ShellLink, type ShellUser } from "./nav-items";

/** `decorative`: the name is printed next to it, so screen readers skip the initials. */
export function UserAvatar({ name, className, decorative = false }: { name: string; className?: string; decorative?: boolean }) {
  return (
    <Avatar className={className} aria-hidden={decorative || undefined}>
      <AvatarFallback className="bg-brand/15 text-xs font-semibold text-foreground">{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

export const ROLE_LABEL: Record<ShellUser["role"], string> = { admin: "Amministratore", user: "Operatore" };

/**
 * User dropdown (Profilo, Novità, tema, Esci). `trigger` is the (asChild) element that opens it.
 * With `withNav` the secondary destinations (Clienti, Impostazioni) are listed first (mobile).
 */
export function UserMenu({
  user,
  links = [],
  trigger,
  withNav = false,
  side = "bottom",
  align = "end",
}: {
  user: ShellUser;
  /** Quick links, listed after the secondary destinations when `withNav`. */
  links?: ShellLink[];
  trigger: ReactNode;
  withNav?: boolean;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
}) {
  const router = useRouter();
  const { theme = "system", setTheme } = useTheme();

  async function onSignOut() {
    try {
      clearIntakeDrafts(localStorage); // drafts hold customer data: never leave them to the next user
    } catch {}
    // shared device: this browser's push subscription and runtime caches go too (before the
    // session ends, so the server row can still be deleted); bounded, never blocks "Esci"
    await cleanupDeviceOnSignOut().catch(() => {});
    await signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className="min-w-56">
        <DropdownMenuLabel className="font-normal">
          <div className="truncate text-sm font-medium text-foreground">{user.name}</div>
          <div className="truncate text-xs text-muted-foreground">{ROLE_LABEL[user.role]}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {withNav && (
          <>
            {SECONDARY_NAV.filter((i) => !i.adminOnly || user.role === "admin").map((item) => (
              <DropdownMenuItem key={item.href} asChild className="min-h-11">
                <Link href={item.href}>
                  <item.icon />
                  {item.label}
                </Link>
              </DropdownMenuItem>
            ))}
            {links.map((l) => (
              <DropdownMenuItem key={`${l.label}|${l.url}`} asChild className="min-h-11">
                <a href={l.url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink />
                  {l.label}
                  <span className="sr-only"> (si apre in una nuova scheda)</span>
                </a>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem asChild className="min-h-11 md:min-h-8">
          <Link href="/profilo">
            <UserRound />
            Profilo
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="min-h-11 md:min-h-8">
          <Link href="/novita">
            <Sparkles />
            Novità
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs text-muted-foreground">Tema</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          <DropdownMenuRadioItem value="light" className="min-h-11 md:min-h-8">
            <Sun /> Chiaro
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark" className="min-h-11 md:min-h-8">
            <Moon /> Scuro
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system" className="min-h-11 md:min-h-8">
            <Monitor /> Sistema
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => guardedNavigate(() => void onSignOut())} className="min-h-11 md:min-h-8">
          <LogOut />
          Esci
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
