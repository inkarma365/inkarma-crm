"use client";

import type { ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import common from "@/i18n/messages/common";
import { useT } from "@/i18n/client";

/** A destructive button that asks first, naming what happens. */
export function ConfirmDelete({
  trigger,
  triggerLabel,
  title,
  description,
  confirm,
  pending,
  onConfirm,
}: {
  trigger: ReactNode;
  /** Accessible name when the trigger's words are not enough. */
  triggerLabel?: string;
  title: string;
  description: ReactNode;
  confirm: string;
  pending?: boolean;
  onConfirm: () => void;
}) {
  const tc = useT(common);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="destructive" className="h-11 md:h-8" disabled={pending} aria-label={triggerLabel}>
          {trigger}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div>{description}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
