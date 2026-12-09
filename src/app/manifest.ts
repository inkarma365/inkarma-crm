import type { MetadataRoute } from "next";
import { cookies } from "next/headers";
import { THEME_LIGHT } from "@/lib/theme-colors";
import { isLocale, LOCALE_COOKIE } from "@/i18n/locales";
import shellPwa from "@/i18n/messages/shell-pwa";
import { tFor } from "@/i18n/translate";

// The manifest has one theme color (light); the dark variant is set by the viewport export.
// Its names follow the language the browser last used (the crm_locale cookie); the brand stays.

const shortcutIcon = [{ src: "/icons/192.png", sizes: "192x192", type: "image/png" }];

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const cookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(cookie) ? cookie : "it";
  const t = tFor(shellPwa, locale);
  return {
    id: "/",
    name: "inKarma CRM",
    short_name: "inKarma",
    description: t("manifest.description"),
    lang: locale,
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: THEME_LIGHT,
    theme_color: THEME_LIGHT,
    categories: ["business", "productivity"],
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: t("manifest.newProject"), url: "/progetti/nuovo", icons: shortcutIcon },
      { name: t("manifest.calendar"), url: "/calendario", icons: shortcutIcon },
    ],
  };
}
