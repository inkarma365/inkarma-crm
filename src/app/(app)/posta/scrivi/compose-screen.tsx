"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Composer, isUntouched, type OpenedDraft } from "@/components/mail/compose/composer";
import type { ComposeRequest } from "@/components/mail/compose/dock-logic";
import { useT } from "@/i18n/client";
import mailDesk from "@/i18n/messages/mail-desk";

export function ComposeScreen(props: ComposeRequest) {
  const t = useT(mailDesk);
  const router = useRouter();
  // kept as first given: writing `?bozza=` into the address must not reopen the draft
  const [request] = useState<ComposeRequest>(props);
  const [opened] = useState(() => new Set<OpenedDraft>());

  useEffect(
    () => () => {
      for (const entry of opened) if (isUntouched(entry)) void entry.session.discard();
    },
    [opened],
  );

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden p-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:mx-auto md:w-full md:max-w-3xl md:p-6">
      <div className="flex items-center gap-2">
        <Link
          href="/posta"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:min-h-8"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {t("mail")}
        </Link>
        <h1 className="text-lg font-semibold">{request.kind === "nuova" && !request.draftId ? t("compose.newEmail") : t("compose.write")}</h1>
      </div>
      <div className="min-h-0 flex-1">
        <Composer
          request={request}
          fallbackHref="/posta"
          onOpened={(entry) => {
            opened.add(entry);
            window.history.replaceState(null, "", `/posta/scrivi?bozza=${encodeURIComponent(entry.draft.id)}`);
          }}
          onDiscarded={() => router.push("/posta")}
        />
      </div>
    </div>
  );
}
