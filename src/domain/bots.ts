/** Link scanners, chat previews and HTTP libraries: requests that are not the customer reading. */
const BOT_RE = new RegExp(
  [
    "bot", "crawler", "spider", "preview", "facebookexternalhit", "whatsapp", "telegram", "slack", "discord",
    "skypeuripreview", "microsoft office", "outlook-ios-linkpreview", "bingpreview", "google-safety", "googleimageproxy",
    "headless", "python-requests", "curl", "wget", "go-http-client", "okhttp", "java/", "libwww", "proofpoint",
    "mimecast", "barracuda",
  ]
    .map((s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
    .join("|"),
  "i",
);

/** An empty user agent counts as a bot too: a real browser always sends one. */
export function isLikelyBot(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  return ua === "" || BOT_RE.test(ua);
}

/** Short Italian-UI label of the device: "iPhone · Safari", "Android · Chrome", "Windows · Edge", else "Browser". */
export function describeDevice(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const os = /iPhone|iPod/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Macintosh|Mac OS X/.test(ua)
            ? "Mac"
            : /Linux|X11/.test(ua)
              ? "Linux"
              : null;
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\/|FxiOS\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  return os && browser ? `${os} · ${browser}` : "Browser";
}
