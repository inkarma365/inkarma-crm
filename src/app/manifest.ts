import type { MetadataRoute } from "next";
import { THEME_LIGHT } from "@/lib/theme-colors";

// The manifest has one theme color (light); the dark variant is set by the viewport export.

const shortcutIcon = [{ src: "/icons/192.png", sizes: "192x192", type: "image/png" }];

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "inKarma CRM",
    short_name: "inKarma",
    description: "CRM per progetti di agenzia",
    lang: "it",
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
      { name: "Nuovo progetto web", short_name: "Nuovo web", url: "/w/web/nuova", icons: shortcutIcon },
      { name: "Nuovo progetto marketing", short_name: "Nuovo marketing", url: "/w/mkt/nuova", icons: shortcutIcon },
      { name: "Calendario", url: "/calendario", icons: shortcutIcon },
    ],
  };
}
