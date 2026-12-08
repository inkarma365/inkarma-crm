"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import { toast } from "sonner";
import type { ActionState } from "./logic";
import accounts from "@/i18n/messages/mailset-accounts";
import { useT } from "@/i18n/client";

/**
 * Runs a server action: `pending` while it runs, the error as a toast (and in `error`), then the
 * success message and a refresh of the server data.
 */
export function useAction() {
  const router = useRouter();
  const t = useT(accounts);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    <T>(
      action: () => Promise<ActionState<T>>,
      options: { success?: string | ((result: T) => string); refresh?: boolean; then?: (result: T) => void } = {},
    ) => {
      start(async () => {
        setError(null);
        let result: ActionState<T>;
        try {
          result = await action();
        } catch {
          result = { ok: false, error: t("actions.offline") };
        }
        if (!result.ok) {
          setError(result.error);
          toast.error(result.error);
          return;
        }
        const data = result as T;
        if (options.success) toast.success(typeof options.success === "function" ? options.success(data) : options.success);
        options.then?.(data);
        if (options.refresh !== false) router.refresh();
      });
    },
    [router, t],
  );

  return { pending, error, setError, run };
}
