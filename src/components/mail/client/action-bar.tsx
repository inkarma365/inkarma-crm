"use client";

/**
 * The actions of the open conversation. Labels appear as the reader gets wider; below 480 px some
 * actions move into «Altro». On one-pane screens the bar sits at the bottom.
 */
import {
  AlarmClock,
  Archive,
  Code,
  Download,
  Ellipsis,
  FolderInput,
  Forward,
  ListTodo,
  Mail,
  Printer,
  Reply,
  ReplyAll,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { forwardRef, useRef, useState, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DraftKind } from "@/domain/mail/types";
import { useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import { cn } from "@/lib/utils";
import type { AccountCount } from "@/server/mail/queries";
import { MoveMenu, SnoozeMenu } from "./menus";
import type { MailOperation } from "./use-mail-actions";

/** `first`: labelled as soon as there is some room; `rest`: only in a wide reader. */
const LABEL = { first: "sr-only @min-[620px]/reader:not-sr-only", rest: "sr-only @min-[960px]/reader:not-sr-only", none: "sr-only" };

type ActionProps = ComponentProps<typeof Button> & { label: string; icon: LucideIcon; show: keyof typeof LABEL; hint?: string };

const Action = forwardRef<HTMLButtonElement, ActionProps>(function Action(
  { label, icon: Icon, show, hint, className, ...props },
  ref,
) {
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      className={cn("h-11 min-w-11 md:h-8 md:min-w-8", className)}
      title={hint ? `${label} (${hint})` : label}
      {...props}
    >
      <Icon aria-hidden />
      <span className={LABEL[show]}>{label}</span>
    </Button>
  );
});

export type ActionBarProps = {
  account: AccountCount | null;
  folderId: string;
  inJunk: boolean;
  inTrash: boolean;
  starred: boolean;
  snoozed: boolean;
  emlHref: string;
  onCompose: (kind: DraftKind) => void;
  onOperation: (operation: MailOperation) => void;
  onUnread: () => void;
  onHeaders: () => void;
  onPrint: () => void;
  onTask: () => void;
};

export function ActionBar(props: ActionBarProps) {
  const t = useT(mailClient);
  const bar = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const wideOnly = "hidden @min-[480px]/reader:inline-flex";

  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={t("bar.aria")}
      className="flex items-center justify-between gap-0.5 px-1 py-1 @min-[480px]/reader:justify-start @min-[480px]/reader:px-2"
    >
      <Action label={t("act.reply")} icon={Reply} show="first" hint="r" onClick={() => props.onCompose("risposta")} />
      <Action label={t("act.replyAll")} icon={ReplyAll} show="rest" hint="a" className={wideOnly} onClick={() => props.onCompose("risposta_tutti")} />
      <Action label={t("act.forward")} icon={Forward} show="rest" hint="f" className={wideOnly} onClick={() => props.onCompose("inoltro")} />
      <span aria-hidden className="mx-1 hidden h-5 w-px bg-border @min-[480px]/reader:block" />
      <Action label={t("act.archive")} icon={Archive} show="first" hint="e" onClick={() => props.onOperation({ type: "archive" })} />
      <Action
        label={props.inTrash ? t("act.deleteForever") : t("act.delete")}
        icon={Trash2}
        show="first"
        hint="#"
        onClick={() => props.onOperation({ type: props.inTrash ? "deleteForever" : "trash" })}
      />
      <MoveMenu account={props.account} currentFolderId={props.folderId} onMove={(folder, label) => props.onOperation({ type: "move", folder, label })}>
        <Action label={t("act.move")} icon={FolderInput} show="rest" />
      </MoveMenu>
      {props.inJunk ? (
        <Action label={t("act.notSpam")} icon={ShieldCheck} show="rest" className={wideOnly} onClick={() => props.onOperation({ type: "notSpam" })} />
      ) : (
        <Action label={t("act.spam")} icon={ShieldAlert} show="rest" hint="!" className={wideOnly} onClick={() => props.onOperation({ type: "spam" })} />
      )}
      <SnoozeMenu snoozed={props.snoozed} onSnooze={(until) => props.onOperation({ type: "snooze", until })}>
        <Action label={t("act.snooze")} icon={AlarmClock} show="rest" />
      </SnoozeMenu>
      <Action
        label={t("act.star")}
        icon={Star}
        show="rest"
        hint="s"
        aria-pressed={props.starred}
        className={props.starred ? "[&_svg]:fill-current [&_svg]:text-mail-important" : undefined}
        onClick={() => props.onOperation({ type: "star", flagged: !props.starred })}
      />
      <DropdownMenu onOpenChange={(open) => open && setNarrow((bar.current?.offsetWidth ?? 0) < 480)}>
        <DropdownMenuTrigger asChild>
          <Action label={t("bar.more")} icon={Ellipsis} show="rest" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {narrow && (
            <>
              <DropdownMenuItem onSelect={() => props.onCompose("risposta_tutti")}>
                <ReplyAll aria-hidden /> {t("act.replyAll")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => props.onCompose("inoltro")}>
                <Forward aria-hidden /> {t("act.forward")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => props.onOperation({ type: props.inJunk ? "notSpam" : "spam" })}>
                {props.inJunk ? <ShieldCheck aria-hidden /> : <ShieldAlert aria-hidden />}
                {props.inJunk ? t("act.notSpam") : t("act.spam")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={props.onUnread}>
            <Mail aria-hidden /> {t("act.markUnread")}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={props.emlHref} download>
              <Download aria-hidden /> {t("bar.downloadEml")}
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={props.onHeaders}>
            <Code aria-hidden /> {t("bar.showHeaders")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={props.onPrint}>
            <Printer aria-hidden /> {t("bar.print")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={props.onTask}>
            <ListTodo aria-hidden /> {t("bar.createTask")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
