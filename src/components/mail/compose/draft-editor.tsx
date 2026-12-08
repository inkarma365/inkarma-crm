"use client";

import { Sparkles, Undo2 } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { PerforatedStrip, Stamp } from "@/components/mail/primitives";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLocale, useT } from "@/i18n/client";
import mailCompose from "@/i18n/messages/mail-compose";
import { cn } from "@/lib/utils";
import { noteLabels } from "../client/ai-text";
import { announcement, ApprovalStrip } from "./approval-strip";
import { Attachments, VerifyList } from "./extras";
import { draftHeading, QUICK_REVISIONS } from "./format";
import { GenerationPanel, GenerationProgress } from "./generation-panel";
import { RecipientsField } from "./recipients-field";
import { draftMemory, isEditable, type DraftSession } from "./session";
import type { ComposeContext } from "./types";
import { SessionGuard, useDraftSession } from "./use-draft-session";

export type DraftEditorHandle = {
  approve: () => void;
  /** Moves the cursor into the text. */
  edit: () => void;
  /** Opens the instructions to rewrite the draft. */
  rewrite: () => void;
  /** Asks to confirm, then discards. */
  discard: () => void;
};

const row = "flex min-h-11 items-center gap-2.5 py-1";
const rowLabel = "w-14 shrink-0 text-muted-foreground";
const inline =
  "rounded-md px-1.5 py-1 text-xs text-muted-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";
const revision =
  "inline-flex h-8 items-center gap-1 rounded-full border bg-card px-2.5 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 md:h-[26px]";

/**
 * The draft as a letter: who it is from and to, the text to edit, what to verify, and the perforated
 * strip with «Approva e invia». The state lives in the `DraftSession`.
 */
/** Ctrl+Enter approves only a draft that has been on screen this long, and never on key repeat. */
export const APPROVE_AFTER_MS = 1_000;

export function DraftEditor({
  session,
  context,
  ref,
  fill = false,
  autoFocus = false,
  showInstructions = false,
  fallbackHref,
  className,
}: {
  session: DraftSession;
  context: ComposeContext;
  ref?: Ref<DraftEditorHandle>;
  /** Fill the parent and scroll inside (composer window, mobile screen). */
  fill?: boolean;
  autoFocus?: boolean;
  /** Start with the instructions open (right after writing from them). */
  showInstructions?: boolean;
  /** For the unsaved-changes dialog of a full page. */
  fallbackHref?: string;
  className?: string;
}) {
  const t = useT(mailCompose);
  const locale = useLocale();
  const state = useDraftSession(session);
  const id = useId();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  /** When this draft appeared: Ctrl+Enter needs it on screen for a moment (see `APPROVE_AFTER_MS`). */
  const shownAt = useRef(0);
  const draftId = state.draft?.id;
  useEffect(() => {
    shownAt.current = Date.now();
  }, [draftId]);
  const [rewriting, setRewriting] = useState(showInstructions);
  const [focusPanel, setFocusPanel] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [showCopies, setShowCopies] = useState(false);
  const [instructions, setInstructions] = useState(() => {
    const draft = state.draft;
    if (!draft) return "";
    return (draftMemory(draft.id).instructions ??= draft.instructions ?? "");
  });

  const { draft, fields, generation } = state;
  const account = context.accounts.find((a) => a.id === fields?.accountId);
  const editable = !!draft && isEditable(draft.status) && !generation && state.busy !== "approving" && !state.discarded;
  const canAssist =
    !!draft && (draft.status === "bozza" || draft.status === "da_approvare") && context.aiConfigured && !!account?.aiEnabled;

  const rewrite = () => {
    if (!canAssist) return;
    setRewriting(true);
    setFocusPanel(true);
  };

  useImperativeHandle(ref, () => ({
    approve: () => void session.approve(),
    edit: () => bodyRef.current?.focus(),
    rewrite,
    discard: () => {
      if (editable) setConfirmDiscard(true);
    },
  }));

  if (!draft || !fields) return null;

  const heading = draftHeading(
    {
      origin: draft.origin,
      kind: draft.kind,
      model: draft.model,
      costUsd: draft.costUsd,
      edited: state.edited,
    },
    locale,
  );
  const signature = account?.signature ?? draft.account.signature;
  const senders = context.accounts.filter((a) => a.enabled || a.id === fields.accountId);
  const copies = showCopies || fields.cc.length > 0 || fields.bcc.length > 0;
  const sentHref = account?.sentFolderId
    ? `/posta/casella/${draft.accountId}/${account.sentFolderId}`
    : `/posta/casella/${draft.accountId}`;
  const saveStatus = state.saving ? t("editor.saving") : state.dirty ? t("editor.unsaved") : "";

  return (
    <article
      aria-label={t("editor.aria")}
      className={cn("overflow-hidden rounded-[14px] border bg-card text-sm", fill && "flex h-full min-h-0 flex-col", className)}
      onKeyDown={(e) => {
        // dialogs and menus are portals: their keys are not meant for the letter
        if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.defaultPrevented) return;
        if (!e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        // a held key or a second press must not approve the next letter unread
        if (e.repeat || Date.now() - shownAt.current < APPROVE_AFTER_MS) return;
        void session.approve();
      }}
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-4 py-2 text-[12.5px]">
        <span className={cn("flex items-center gap-1.5 font-semibold", heading.byAssistant && "text-brand")}>
          {heading.byAssistant && <Sparkles aria-hidden className="size-3.5" />}
          {heading.title}
        </span>
        {heading.detail && <span className="text-muted-foreground">· {heading.detail}</span>}
        <span className="text-muted-foreground">{saveStatus}</span>
        {canAssist && (
          <div role="group" aria-label={t("editor.revisionsAria")} className="ml-auto flex flex-wrap justify-end gap-1.5">
            {draft.origin === "ai" ? (
              <>
                {QUICK_REVISIONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className={revision}
                    disabled={!!generation || !!state.busy}
                    onClick={() =>
                      void session.generate({ kind: draft.kind, tone: draft.tone ?? "casella", instructions: r.line, revise: true })
                    }
                  >
                    {t(`chips.${r.id}`)}
                  </button>
                ))}
                <button type="button" className={revision} disabled={!!generation} onClick={rewrite}>
                  {t("editor.rewrite")}
                </button>
              </>
            ) : (
              <button type="button" className={revision} disabled={!!generation} onClick={rewrite}>
                <Sparkles aria-hidden className="size-3" />
                {t("editor.writeWith")}
              </button>
            )}
          </div>
        )}
      </header>

      <div className={cn(fill && "min-h-0 flex-1 overflow-y-auto")}>
        {state.conflict && (
          <div role="alert" className="flex flex-wrap items-center gap-2 border-b bg-amber-500/12 px-4 py-2">
            <span className="min-w-0 flex-1 font-medium">{t("editor.conflict")}</span>
            <Button type="button" variant="outline" className="h-11 bg-card md:h-8" onClick={() => void session.reload()}>
              {t("editor.reload")}
            </Button>
            <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => void session.keepMine()}>
              {t("editor.keepMine")}
            </Button>
          </div>
        )}

        {rewriting && canAssist && account && (
          <div className={cn("border-b bg-brand/[0.04] px-4 py-3", generation && "hidden")}>
            <GenerationPanel
              account={account}
              kind={draft.kind}
              initialTone={draft.tone ?? "casella"}
              revise={!!fields.body.trim()}
              instructions={instructions}
              onInstructions={(text) => {
                draftMemory(draft.id).instructions = text;
                setInstructions(text);
              }}
              disabled={!!generation || !!state.busy}
              submitLabel={t("editor.rewriteSubmit")}
              autoFocus={focusPanel}
              onCancel={() => setRewriting(false)}
              onSubmit={(params) => void session.generate(params)}
            />
          </div>
        )}

        <div className="divide-y border-b px-4">
          <div className={row}>
            <label htmlFor={`${id}-from`} className={rowLabel}>
              {t("editor.from")}
            </label>
            <Select value={fields.accountId} disabled={!editable} onValueChange={(accountId) => session.edit({ accountId })}>
              <SelectTrigger id={`${id}-from`} className="h-9 max-w-full min-w-0 border-0 bg-transparent px-1 shadow-none">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {senders.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    <Stamp color={a.color} monogram={a.monogram} name={a.name} size="sm" decorative />
                    <span className="truncate">
                      {a.name} <span className="text-muted-foreground">{a.email}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <RecipientsField
                label={t("editor.to")}
                value={fields.to}
                disabled={!editable}
                autoFocus={autoFocus && !fields.to.length}
                onChange={(to) => session.edit({ to })}
                onInvalid={(text) => session.setInvalid("to", text)}
              />
            </div>
            {!copies && editable && (
              <button type="button" className={cn(inline, "mt-2.5")} onClick={() => setShowCopies(true)}>
                {t("editor.ccToggle")}
              </button>
            )}
          </div>
          {copies && (
            <>
              <RecipientsField
                label={t("editor.cc")}
                value={fields.cc}
                disabled={!editable}
                onChange={(cc) => session.edit({ cc })}
                onInvalid={(text) => session.setInvalid("cc", text)}
              />
              <RecipientsField
                label={t("editor.bcc")}
                value={fields.bcc}
                disabled={!editable}
                onChange={(bcc) => session.edit({ bcc })}
                onInvalid={(text) => session.setInvalid("bcc", text)}
              />
            </>
          )}
          <div className={row}>
            <label htmlFor={`${id}-subject`} className={rowLabel}>
              {t("editor.subject")}
            </label>
            <input
              id={`${id}-subject`}
              value={fields.subject}
              readOnly={!editable}
              maxLength={500}
              onChange={(e) => session.edit({ subject: e.target.value })}
              className="h-9 min-w-0 flex-1 rounded-md bg-transparent px-1 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        </div>

        <div className="grid gap-3 px-4 py-4 sm:px-[18px]">
          <VerifyList notes={draft.aiNotes} labels={noteLabels(draft, locale)} checked={state.checked} onToggle={session.toggleNote} />
          {state.generationError && !generation && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
              {state.generationError}
            </p>
          )}
          {generation && <GenerationProgress generation={generation} onStop={session.stopGeneration} />}
          {/* while the assistant writes, the previous text stays below the new one until it is done */}
          <textarea
            ref={bodyRef}
            aria-label={t("editor.bodyAria")}
            autoFocus={autoFocus && fields.to.length > 0}
            value={fields.body}
            readOnly={!editable}
            rows={Math.max(8, fields.body.split("\n").length + 1)}
            onChange={(e) => session.edit({ body: e.target.value })}
            className={cn(
              "field-sizing-content min-h-40 w-full max-w-[68ch] resize-none rounded-md bg-transparent font-letter text-base leading-[1.65] outline-none focus-visible:ring-2 focus-visible:ring-ring",
              generation && "hidden",
            )}
          />
          {state.undo && editable && (
            <button type="button" className={cn(revision, "justify-self-start")} onClick={session.undoAssistant}>
              <Undo2 aria-hidden className="size-3" />
              {t("editor.undoAssistant")}
            </button>
          )}
          {signature.trim() && (
            <p className="text-[13px] whitespace-pre-line text-muted-foreground">
              <span className="sr-only">{t("editor.signatureSr")}</span>
              {signature}
            </p>
          )}
          {draft.quote && (
            <details className="text-[13px] text-muted-foreground">
              <summary className="w-fit cursor-pointer rounded-md py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {draft.kind === "inoltro" ? t("editor.forwarded") : t("editor.quoted")}
              </summary>
              <div className="mt-1 border-l-2 pl-3 break-words whitespace-pre-wrap">{draft.quote}</div>
            </details>
          )}
          <Attachments
            attachments={draft.attachments}
            uploading={state.uploading}
            disabled={!editable}
            onAdd={(files) => void session.upload(files)}
            onRemove={(attachmentId) => void session.removeAttachment(attachmentId)}
          />
        </div>
      </div>

      <PerforatedStrip className="shrink-0">
        {(state.error || state.saveError) && (
          <div role="alert" className="flex w-full flex-wrap items-center gap-2 text-destructive">
            <span className="min-w-0 flex-1">{state.error ?? t("editor.notSaved", { error: state.saveError ?? "" })}</span>
            {!state.error && (
              <Button type="button" variant="outline" className="h-11 bg-card md:h-8" onClick={() => void session.save()}>
                {t("editor.retrySave")}
              </Button>
            )}
          </div>
        )}
        <ApprovalStrip session={session} state={state} sentHref={sentHref} onDiscard={() => setConfirmDiscard(true)} />
      </PerforatedStrip>

      <p role="status" aria-live="polite" className="sr-only">
        {announcement(state, session.remainingMs(), locale)}
      </p>
      <SessionGuard state={state} fallbackHref={fallbackHref} />
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("editor.discardTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("editor.discardDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-8">{t("editor.keepDraft")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" className="h-11 md:h-8" onClick={() => void session.discard()}>
              {t("editor.discardConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
