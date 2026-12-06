"use client";

import { usePathname } from "next/navigation";
import { ErrorScreen } from "@/components/pwa/error-screen";
import { ThemeProvider } from "@/components/shell/theme-provider";
import { geistMono, geistSans } from "./fonts";
import "./globals.css";

/**
 * Last resort (the root layout itself failed): replaces <html>, so it brings its own styles, the
 * app font and the theme the user chose (next-themes reads it from localStorage, as in the app).
 */
export default function GlobalError({ error }: { error: unknown }) {
  const customer = /^\/(s|firma)\//.test(usePathname() ?? "");
  return (
    <html lang="it" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
        <title>Errore · inKarma CRM</title>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <main className="flex flex-1">
            <ErrorScreen error={error} homeHref={customer ? null : "/"} />
          </main>
        </ThemeProvider>
      </body>
    </html>
  );
}
