import type { Metadata, Viewport } from "next";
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

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="it"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <PwaProvider>
            {children}
            <Toaster position="top-center" />
          </PwaProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
