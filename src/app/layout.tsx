import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { LocaleProvider } from "@/i18n/client";
import { getUiLocale } from "@/i18n/server";
import { isCustomerPath } from "@/i18n/locales";
import { NEXT_PATH_HEADER } from "@/lib/safe-next";
import { PwaProvider } from "@/components/pwa/pwa-provider";
import { ThemeProvider } from "@/components/shell/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { splashStartupImages } from "@/lib/splash-screens";
import { THEME_DARK, THEME_LIGHT } from "@/lib/theme-colors";
import { geistMono, geistSans } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  applicationName: "inKarma CRM",
  title: "inKarma CRM",
  description: "CRM di inKarma Web Agency: clienti, progetti, domini e rinnovi",
  // manifest: src/app/manifest.ts (linked automatically; removed on customer pages, see
  // src/lib/customer-page-metadata.ts, together with appleWebApp)
  appleWebApp: { capable: true, title: "inKarma", statusBarStyle: "default", startupImage: splashStartupImages() },
  icons: {
    // /favicon.ico (src/app/favicon.ico) is linked by the file convention
    icon: [
      { url: "/icons/mark.svg", type: "image/svg+xml" },
      { url: "/icons/192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: [{ url: "/icons/apple-touch-180.png", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
  // the whole domain is a private application: never indexed (also robots.txt and X-Robots-Tag)
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_LIGHT },
    { media: "(prefers-color-scheme: dark)", color: THEME_DARK },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getUiLocale();
  const path = (await headers()).get(NEXT_PATH_HEADER);
  // customer pages are Italian whatever the device says: they must not write the language cookie
  const customer = path !== null && isCustomerPath(path);
  return (
    <html
      lang={locale}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <LocaleProvider locale={locale} persist={!customer}>
            <PwaProvider>
              {children}
              <Toaster position="top-center" />
            </PwaProvider>
          </LocaleProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
