import type { Metadata } from "next";
import { OfflineContent } from "./offline-content";

export const metadata: Metadata = { title: "Offline · inKarma CRM" };

// Precached by the service worker (src/app/serwist/[path]/route.ts) and shown for any page that
// cannot load without a connection. Static: no session, no data. The text follows the browser's
// language on the client (see OfflineContent); the HTML itself is Italian.
export default function OfflinePage() {
  return <OfflineContent />;
}
