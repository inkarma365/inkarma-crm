/**
 * Attachments of a draft (docs/posta/DESIGN.md «Composizione»). SERVER ONLY.
 * Files go to `${DATA_DIR}/mail-uploads/<draftId>/<id>`; the user's file name only lives in the row.
 * Adding or removing one is a change of the draft: the version goes up and any approval is dropped.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import type { Db } from "@/db/client";
import type { DraftAttachment } from "@/domain/mail/types";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { userError } from "@/server/errors";
import { assertAccountAccess, type MailUser } from "./access";
import {
  assertEditable,
  attachmentsLimitBytes,
  EDITABLE_STATUSES,
  findDraft,
  transition,
  unapproved,
  type DraftAttachmentView,
} from "./drafts";
import { deleteUploadFile, draftUploadsDir, uploadPath } from "./send/files";

export const MAX_ATTACHMENTS = 30;

export type DraftAttachmentsState = { attachments: DraftAttachmentView[]; version: number };

/** A file name safe to show and to put in a MIME header: no path, no control or bidi characters. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const clean = base
    .normalize("NFC")
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "");
  if (!clean) return "allegato";
  if (clean.length <= 120) return clean;
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 && clean.length - dot <= 16 ? clean.slice(dot) : "";
  return clean.slice(0, 120 - ext.length) + ext;
}

const BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  txt: "text/plain",
  csv: "text/csv",
  ics: "text/calendar",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  mp4: "video/mp4",
  mp3: "audio/mpeg",
  p7m: "application/pkcs7-mime",
  eml: "message/rfc822",
};

/** Type from the first bytes, else from the extension. Informative only: the browser's claim is ignored. */
export function sniffMime(data: Buffer, filename: string): string {
  const head = data.subarray(0, 12).toString("latin1");
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "image/webp";
  const ext = filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
  const byName = Object.hasOwn(BY_EXTENSION, ext) ? BY_EXTENSION[ext] : "application/octet-stream";
  // a `message/…` part would need its own encoding rules: send it as a plain file
  return byName === "message/rfc822" ? "application/octet-stream" : byName;
}

const strip = (list: DraftAttachment[]): DraftAttachmentView[] =>
  list.map(({ path: _path, ...a }) => {
    void _path;
    return a;
  });

function editableDraft(db: Db, user: MailUser, draftId: string) {
  const row = findDraft(db, user, draftId);
  assertAccountAccess(db, user, row.accountId);
  assertEditable(row);
  return row;
}

function assertFits(db: Db, current: DraftAttachment[], size: number): void {
  if (current.length >= MAX_ATTACHMENTS) throw userError(mailErrors, "uploads.tooMany", { max: MAX_ATTACHMENTS });
  const limit = attachmentsLimitBytes(db);
  if (current.reduce((n, a) => n + a.size, 0) + size > limit) {
    throw userError(mailErrors, "uploads.totalTooBig", { mb: limit / (1024 * 1024) });
  }
}

export async function saveUpload(
  db: Db,
  user: MailUser,
  draftId: string,
  file: { name: string; data: Buffer },
  opts: { now?: Date } = {},
): Promise<DraftAttachmentsState & { attachment: DraftAttachmentView }> {
  const before = editableDraft(db, user, draftId);
  if (file.data.length === 0) throw userError(mailErrors, "uploads.empty");
  assertFits(db, before.attachments, file.data.length);

  const id = randomUUID();
  const filename = sanitizeFilename(file.name);
  const attachment: DraftAttachment = {
    id,
    filename,
    mime: sniffMime(file.data, filename),
    size: file.data.length,
    source: "upload",
    path: `${draftId}/${id}`,
  };
  await mkdir(/*turbopackIgnore: true*/ draftUploadsDir(draftId), { recursive: true });
  await writeFile(/*turbopackIgnore: true*/ uploadPath(draftId, id), file.data);
  try {
    // read again: the draft may have changed while the file was being written
    const row = editableDraft(db, user, draftId);
    assertFits(db, row.attachments, attachment.size);
    const attachments = [...row.attachments, attachment];
    if (!transition(db, row, EDITABLE_STATUSES, { ...unapproved(row), attachments }, opts.now ?? new Date())) {
      throw userError(mailErrors, "drafts.stale");
    }
    return { attachment: strip([attachment])[0], attachments: strip(attachments), version: row.version + 1 };
  } catch (e) {
    await deleteUploadFile(draftId, id);
    throw e;
  }
}

/** Removes an attachment, uploaded or forwarded. */
export async function removeDraftAttachment(
  db: Db,
  user: MailUser,
  draftId: string,
  attachmentId: string,
  opts: { now?: Date } = {},
): Promise<DraftAttachmentsState> {
  const row = editableDraft(db, user, draftId);
  const target = row.attachments.find((a) => a.id === attachmentId);
  if (!target) throw userError(mailErrors, "attachment.notFound");
  const attachments = row.attachments.filter((a) => a.id !== attachmentId);
  if (!transition(db, row, EDITABLE_STATUSES, { ...unapproved(row), attachments }, opts.now ?? new Date())) {
    throw userError(mailErrors, "drafts.stale");
  }
  if (target.source === "upload") await deleteUploadFile(draftId, attachmentId);
  return { attachments: strip(attachments), version: row.version + 1 };
}
