"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useOptimistic, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/mailset-rules";
import { cn } from "@/lib/utils";
import { moved, type ActionState } from "./logic";

function Row({
  id,
  name,
  sortable,
  first,
  last,
  move,
  children,
}: {
  id: string;
  name: string;
  sortable: boolean;
  first: boolean;
  last: boolean;
  move: (delta: number) => void;
  children: ReactNode;
}) {
  const t = useT(messages);
  const hydrated = useHydrated();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !sortable,
    attributes: { roleDescription: t("sort.roleDescription") },
  });
  const arrow = "size-9 md:size-7";
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("flex items-start gap-1 border-b bg-card p-2 last:border-b-0 sm:gap-2", isDragging && "relative z-10 shadow-lg")}
    >
      {sortable && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          disabled={!hydrated}
          aria-label={t("sort.drag", { name })}
          className="flex min-h-11 w-7 shrink-0 cursor-grab touch-none items-center justify-center self-stretch rounded-md text-muted-foreground/60 select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset active:cursor-grabbing"
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {sortable && (
        <div className="flex shrink-0 flex-col">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={arrow}
            aria-label={t("sort.up", { name })}
            disabled={!hydrated}
            aria-disabled={first || undefined}
            onClick={() => !first && move(-1)}
          >
            <ArrowUp aria-hidden className={cn(first && "opacity-30")} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={arrow}
            aria-label={t("sort.down", { name })}
            disabled={!hydrated}
            aria-disabled={last || undefined}
            onClick={() => !last && move(1)}
          >
            <ArrowDown aria-hidden className={cn(last && "opacity-30")} />
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * A list put in order by the grip (mouse, touch or keyboard) or by its arrow buttons. The new order
 * shows at once; if saving fails the server's order comes back.
 */
export function SortableRows<T extends { id: string }>({
  items,
  label,
  nameOf,
  onReorder,
  children,
}: {
  items: T[];
  label: string;
  nameOf: (item: T) => string;
  onReorder: (ids: string[]) => Promise<ActionState>;
  children: (item: T) => ReactNode;
}) {
  const t = useT(messages);
  const router = useRouter();
  const dndId = useId();
  const [, start] = useTransition();
  const [shown, setShown] = useOptimistic(items);
  const [announcement, setAnnouncement] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const index = (id: UniqueIdentifier) => shown.findIndex((x) => x.id === id);
  const name = (id: UniqueIdentifier) => (index(id) === -1 ? t("sort.unknownItem") : nameOf(shown[index(id)]));
  const at = (id: UniqueIdentifier) => ({ position: index(id) + 1, total: shown.length });
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("sort.picked", { name: name(active.id), ...at(active.id) }),
    onDragOver: ({ active, over }) => (over ? t("sort.over", { name: name(active.id), ...at(over.id) }) : undefined),
    onDragEnd: ({ active, over }) => t("sort.dropped", { name: name(active.id), ...at(over?.id ?? active.id) }),
    onDragCancel: ({ active }) => t("sort.cancelled", { name: name(active.id), ...at(active.id) }),
  };

  function move(from: number, to: number) {
    const next = moved(shown, from, to);
    if (next === shown) return;
    start(async () => {
      setShown(next);
      const r = await onReorder(next.map((x) => x.id)).catch(() => ({ ok: false as const, error: t("sort.notSaved") }));
      if (!r.ok) toast.error(r.error);
      router.refresh();
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (over) move(index(active.id), index(over.id));
  }

  return (
    <>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t("sort.instructions") } }}
      >
        <SortableContext items={shown.map((x) => x.id)} strategy={verticalListSortingStrategy}>
          <ul aria-label={label} className="overflow-hidden rounded-xl border bg-card">
            {shown.map((item, i) => (
              <Row
                key={item.id}
                id={item.id}
                name={nameOf(item)}
                sortable={shown.length > 1}
                first={i === 0}
                last={i === shown.length - 1}
                move={(delta) => {
                  setAnnouncement(t("sort.over", { name: nameOf(item), position: i + delta + 1, total: shown.length }));
                  move(i, i + delta);
                }}
              >
                {children(item)}
              </Row>
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </>
  );
}
