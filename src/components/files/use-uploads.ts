"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocale } from "@/i18n/client";
import { browserUploadDeps, UploadManager, type UploadItem } from "./upload-engine";

const NONE: UploadItem[] = [];

/**
 * One upload queue per page. When the page goes away (the unsaved guard already asked the user)
 * whatever is still travelling is cancelled, so no half-uploaded temp file is left on the server.
 */
export function useUploadManager(): UploadManager {
  const locale = useLocale();
  const [manager] = useState(() => new UploadManager(browserUploadDeps(locale)));
  useEffect(() => () => manager.cancelAll(), [manager]);
  return manager;
}

export function useUploads(manager: UploadManager): UploadItem[] {
  return useSyncExternalStore(manager.subscribe, manager.getSnapshot, () => NONE);
}
