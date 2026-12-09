"use client";

/** The reading pane: actions, subject, assistant, conversation, draft and customer context. */
import { ArrowLeft, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { addTaskAction } from "@/app/(app)/todo/actions";
import { DraftPanel } from "@/components/mail/compose/draft-panel";
import { openCompose } from "@/components/mail/compose/compose-dock";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DraftKind } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import { cn } from "@/lib/utils";
import type { AccountCount } from "@/server/mail/queries";
import { ActionBar } from "./action-bar";
import { AssistantPanel } from "./assistant-panel";
import { focusAssistant } from "./focus-assistant";
import { ContextPanel, useRecentFrom } from "./context-panel";
import { focusMessage, personName } from "./format";
import type { Row } from "./list-state";
import { printMessage } from "./print";
import { ReaderSkeleton } from "./skeletons";
import { MessageView } from "./thread-message";
import type { MailOperation } from "./use-mail-actions";
import type { OpenThread, ThreadData } from "./use-thread";

const TASK_TITLE_MAX = 200;
const READ_AFTER_MS = 1500;
/** Stands for the «?» key in a sentence, so the translated text can be split around it. */
const KEY_MARK = "\u0000";

type Props = {
  messageId: string | null;
  thread: OpenThread;
  /** The row of the open conversation, when it is in the list. */
  row: Row | null;
  accounts: AccountCount[];
  aiConfigured: boolean;
  now: number;
  onBack: () => void;
  /** `ids` limits the action to some messages (default: the conversation). */
  onOperation: (operation: MailOperation, ids?: string[]) => void;
};

export function Reader(props: Props) {
  const t = useT(mailClient);
  const { messageId, thread } = props;
  const [hintBefore, hintAfter] = t("reader.shortcutsHint", { key: KEY_MARK }).split(KEY_MARK);
  if (!messageId) {
    return (
      <div className="grid h-full place-items-center p-8 text-center text-sm text-muted-foreground">
        <div className="space-y-1">
          <p>{t("reader.pick")}</p>
          <p className="hidden md:block">
            {hintBefore}
            <kbd className="rounded border bg-muted px-1.5 font-mono text-xs">?</kbd>
            {hintAfter}
          </p>
        </div>
      </div>
    );
  }
  if (!thread.data) {
    return (
      <div className="flex h-full flex-col">
        <div className="border-b p-1 md:@min-[640px]/mail:hidden">
          <Button variant="ghost" className="h-11" onClick={props.onBack}>
            <ArrowLeft aria-hidden /> {t("reader.back")}
          </Button>
        </div>
        {thread.error ? (
          <div role="alert" className="space-y-3 p-8 text-center text-sm">
            <p>{thread.error}</p>
            <Button variant="outline" onClick={thread.reload}>
              {t("retry")}
            </Button>
          </div>
        ) : (
          <ReaderSkeleton />
        )}
      </div>
    );
  }
  const { accountId, threadId } = { accountId: thread.data.thread.account.id, threadId: thread.data.thread.threadId };
  return <Conversation key={`${accountId}:${threadId}`} {...props} data={thread.data} />;
}

/** Marks the unread messages as read once, a moment after the conversation is opened. */
function useMarkReadOnOpen(data: ThreadData, onOperation: Props["onOperation"]) {
  const latest = useRef({ data, onOperation });
  useEffect(() => {
    latest.current = { data, onOperation };
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      const ids = latest.current.data.thread.messages.filter((m) => !m.seen).map((m) => m.id);
      if (ids.length) latest.current.onOperation({ type: "read", seen: true }, ids);
    }, READ_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
}

function Conversation({ data, row, accounts, aiConfigured, now, thread: open, onBack, onOperation }: Props & { data: ThreadData }) {
  const t = useT(mailClient);
  const locale = useLocale();
  const { thread, customer, customerAddress } = data;
  const focus = focusMessage(thread);
  const [initial] = useState(
    () => new Set([thread.openedId, thread.messages.at(-1)!.id, ...thread.messages.filter((m) => !m.seen).map((m) => m.id)]),
  );
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isOpen = (id: string) => overrides.get(id) ?? (initial.has(id) || id === thread.messages.at(-1)!.id);
  const recent = useRecentFrom(customerAddress, thread.account.id, thread.threadId);
  const [headers, setHeaders] = useState<{ text: string | null } | null>(null);
  const [, startTask] = useTransition();
  useMarkReadOnOpen(data, onOperation);

  const compose = (kind: DraftKind) => openCompose({ kind, accountId: thread.account.id, replyToMessageId: focus.id });

  const showHeaders = async () => {
    setHeaders({ text: null });
    try {
      const res = await fetch(`/api/posta/messaggi/${encodeURIComponent(focus.id)}/intestazioni`, { cache: "no-store" });
      const body = (await res.json()) as { headers?: string; error?: string };
      setHeaders({ text: res.ok ? (body.headers ?? "") : (body.error ?? t("reader.headersUnavailable")) });
    } catch {
      setHeaders({ text: t("reader.headersOffline") });
    }
  };

  const createTask = () =>
    startTask(async () => {
      const title = t("reader.taskTitle", { name: personName(focus.from, locale), subject: thread.subject || t("noSubject") }).slice(0, TASK_TITLE_MAX);
      const result = await addTaskAction({ title }).catch(() => null);
      if (result?.ok) toast.success(t("reader.taskCreated"));
      else toast.error(result?.error ?? t("reader.taskFailed"));
    });

  const account = accounts.find((a) => a.id === thread.account.id) ?? null;
  const subject = thread.subject || t("noSubject");
  const context = <ContextPanel customer={customer} address={customerAddress} recent={recent} now={now} />;
  const contextTitle = customer
    ? t("reader.customerTitle", { name: customer.customer.companyName || customer.customer.name })
    : t("reader.contextTitle");

  return (
    <section role="region" aria-label={t("reader.regionAria", { subject })} className="@container/reader flex h-full min-h-0 flex-col">
      <div className="border-b p-1 md:@min-[640px]/mail:hidden">
        <Button variant="ghost" className="h-11" onClick={onBack}>
          <ArrowLeft aria-hidden /> {t("reader.back")}
        </Button>
      </div>
      <div className="order-last border-t md:@min-[640px]/mail:order-first md:@min-[640px]/mail:border-t-0 md:@min-[640px]/mail:border-b">
        <ActionBar
          account={account}
          folderId={focus.folderId}
          inJunk={focus.folderUse === "junk"}
          inTrash={focus.folderUse === "trash"}
          starred={row?.flagged ?? thread.messages.some((m) => m.flagged)}
          snoozed={!!(focus.snoozedUntil && focus.snoozedUntil > now)}
          emlHref={`/api/posta/messaggi/${encodeURIComponent(focus.id)}/eml`}
          onCompose={compose}
          onOperation={(op) =>
            // the star goes on the email being read; removing it clears the whole conversation
            onOperation(op, op.type === "star" && op.flagged ? [focus.id] : undefined)
          }
          onUnread={() => {
            onOperation({ type: "read", seen: false }, [focus.id]);
          }}
          onHeaders={() => void showHeaders()}
          onPrint={() =>
            printMessage(
              focus.id,
              {
                subject,
                from: `${personName(focus.from, locale)} <${focus.from.address}>`,
                to: focus.to.map((a) => a.address).join(", "),
                date: focus.receivedAt,
              },
              () => toast.error(t("reader.printFailed")),
              locale,
            )
          }
          onTask={createTask}
        />
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 md:px-6">
          <h2 className="text-xl font-semibold tracking-[-0.01em] break-words">{subject}</h2>

          <Collapsible className="mt-3 rounded-lg border @min-[1360px]/mail:hidden">
            <CollapsibleTrigger className="group flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9">
              <span className="truncate">{contextTitle}</span>
              <ChevronDown aria-hidden className="size-4 shrink-0 group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent className="border-t p-3">{context}</CollapsibleContent>
          </Collapsible>

          <div className="mt-4">
            <AssistantPanel
              key={focus.id}
              message={focus}
              enabled={aiConfigured && thread.account.aiEnabled}
              onCorrect={(change) => onOperation({ type: "correct", ...change }, [focus.id])}
              onSpam={() => onOperation({ type: "spam" })}
              onNotSpam={() => onOperation({ type: "notSpam" })}
              onArchive={() => onOperation({ type: "archive" })}
              onPrepare={focusAssistant}
              onRetried={open.reload}
            />
          </div>

          <div className={cn(thread.messages.length > 1 && "mt-2")}>
            {thread.messages.map((m) => (
              <MessageView
                key={m.id}
                message={m}
                account={thread.account}
                expanded={isOpen(m.id)}
                foldable={thread.messages.length > 1}
                now={now}
                onToggle={() => setOverrides((o) => new Map(o).set(m.id, !isOpen(m.id)))}
                onNotSpam={() => onOperation({ type: "notSpam" })}
                onImagesAllowed={open.reload}
              />
            ))}
          </div>

          <div id="bozza-assistente" tabIndex={-1} className="mt-6 scroll-mt-4 outline-none">
            <DraftPanel messageId={focus.id} accountId={thread.account.id} threadId={thread.threadId} />
          </div>
        </div>
        <aside
          aria-label={t("reader.contextAria")}
          className="hidden w-70 shrink-0 overflow-y-auto border-l p-4 @min-[1360px]/mail:block"
        >
          {context}
        </aside>
      </div>

      <Dialog open={!!headers} onOpenChange={(o) => !o && setHeaders(null)}>
        <DialogContent className="max-h-[85dvh] sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("reader.headersTitle")}</DialogTitle>
            <DialogDescription>{t("reader.headersDescription")}</DialogDescription>
          </DialogHeader>
          {headers?.text === null ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("loading")}
            </p>
          ) : (
            <pre tabIndex={0} className="max-h-[60dvh] overflow-auto rounded-md bg-muted p-3 text-xs break-all whitespace-pre-wrap">
              {headers?.text}
            </pre>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
