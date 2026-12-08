"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorScreen } from "@/components/pwa/error-screen";
import { browserLocale } from "@/components/pwa/browser-locale";
import { ThemeProvider } from "@/components/shell/theme-provider";
import { LocaleProvider } from "@/i18n/client";
import shellPwa from "@/i18n/messages/shell-pwa";
import type { Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import { geistMono, geistSans } from "./fonts";
import "./globals.css";

/**
 * Last resort (the root layout itself failed): replaces <html>, so it brings its own styles, the
 * app font and the theme the user chose (next-themes reads it from localStorage, as in the app).
 * There is no server layout here, so the language comes from the browser (see browserLocale).
 */
export default function GlobalError({ error }: { error: unknown }) {
  const [locale, setLocale] = useState<Locale>("it");
  useEffect(() => {
    // reading the cookie after hydration
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocale(browserLocale());
  }, []);
  const customer = /^\/(s|firma)\//.test(usePathname() ?? "");
  return (
    <html lang={locale} className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
        <title>{tFor(shellPwa, locale)("error.globalTitle")}</title>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <LocaleProvider locale={locale} persist={false}>
            <main className="flex flex-1">
              <ErrorScreen error={error} homeHref={customer ? null : "/"} />
            </main>
          </LocaleProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
