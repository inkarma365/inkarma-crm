import Link from "next/link";
import { getT } from "@/i18n/server";
import shellPwa from "@/i18n/messages/shell-pwa";

export default async function Forbidden() {
  const t = await getT(shellPwa);
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 p-4 text-center">
      <h1 className="text-2xl font-semibold">{t("forbidden.title")}</h1>
      <p className="text-muted-foreground">{t("forbidden.text")}</p>
      <Link href="/" className="underline">
        {t("forbidden.home")}
      </Link>
    </main>
  );
}
