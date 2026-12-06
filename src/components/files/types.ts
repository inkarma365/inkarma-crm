// Plain data the file UI passes around (JSON-serializable: dates travel as ISO strings).
import type { StorageId } from "@/db/schema";
import type { ExpiryChoice } from "./expiry";

export type { StorageId };

/** A DriveEntry after JSON (route answer or server-component prop). */
export type ClientEntry = {
  name: string;
  path: string;
  type: "file" | "dir";
  size: number | null;
  modifiedAt: string | null;
  mime: string | null;
};

export type ClientSpace = { usedBytes: number | null; freeBytes: number | null };

export type Listing = { entries: ClientEntry[]; space: ClientSpace };

export type StorageTab = { id: StorageId; label: string; configured: boolean };

/** Result of a server action: errors are Italian messages for a toast, never exceptions. */
export type ActionResult<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

/** The "Condividi" / "Nuovo trasferimento" form as the browser sends it (untrusted: re-validated). */
export type ShareFormValues = {
  title: string;
  message: string;
  expiry: ExpiryChoice;
  password: string;
  recipients: string[];
  customerId: string | null;
  notifyOnDownload: boolean;
  deleteFilesOnExpiry: boolean;
};

/** The customer attached to a share, as the picker shows it and the page lists it. */
export type LinkedCustomer = { id: string; name: string; email: string | null };

/** What the delete/rename/move dialogs act on. */
export type EntryRef = Pick<ClientEntry, "name" | "path" | "type">;
