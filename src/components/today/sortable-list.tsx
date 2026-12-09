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
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import { reorderTodoAction } from "@/app/(app)/todo/actions";
import { itemKey, type Ranked, type ReorderList } from "@/domain/priority";
import { useT } from "@/i18n/client";
import shellToday from "@/i18n/messages/shell-today";
import type { Translator } from "@/i18n/translate";
import { useHydrated } from "@/hooks/use-hydrated";
import type { RowMove } from "./row-menu";
import { LIST, TodoRow } from "./todo-row";

const keyOf = (x: Ranked) => itemKey(x.kind, x.id);
const nameOf = (x: Ranked) => (x.kind === "job" ? x.code : x.title);

type ShellTodoT = Translator<typeof shellToday.it>;

/** Screen reader messages: item names and 1-based positions instead of internal ids. */
function announcements(items: Ranked[], t: ShellTodoT): Announcements {
  const index = (id: UniqueIdentifier) => items.findIndex((x) => keyOf(x) === id);
  const name = (id: UniqueIdentifier) => (index(id) === -1 ? t("sortable.unnamed") : nameOf(items[index(id)]));
  const at = (id: UniqueIdentifier) => t("sortable.position", { index: index(id) + 1, total: items.length });
  return {
    onDragStart: ({ active }) => t("sortable.dragStart", { name: name(active.id), at: at(active.id) }),
    onDragOver: ({ active, over }) => (over ? t("sortable.dragOver", { name: name(active.id), at: at(over.id) }) : undefined),
    onDragEnd: ({ active, over }) => t("sortable.dragEnd", { name: name(active.id), at: at(over?.id ?? active.id) }),
    onDragCancel: ({ active }) => t("sortable.dragCancel", { name: name(active.id), at: at(active.id) }),
  };
}

function SortableRow({ item, pinned, move, sortable }: { item: Ranked; pinned: boolean; move: RowMove | null; sortable: boolean }) {
  const t = useT(shellToday);
  const hydrated = useHydrated();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: keyOf(item),
    disabled: !sortable,
    attributes: { roleDescription: t("sortable.roleDescription") },
  });
  const handle = (
    // touch-none only on the grip: swiping anywhere else on the row still scrolls the page
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      disabled={!hydrated}
      aria-label={t("sortable.handle", { name: nameOf(item) })}
      className="relative z-10 -my-1 flex min-h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center self-stretch rounded-md text-muted-foreground/60 transition-colors select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset active:cursor-grabbing md:w-8"
    >
      <GripVertical className="size-4" aria-hidden />
    </button>
  );
  return (
    <TodoRow
      item={item}
      pinned={pinned}
      move={move}
      drag={sortable ? { ref: setNodeRef, style: { transform: CSS.Translate.toString(transform), transition }, dragging: isDragging, handle } : undefined}
    />
  );
}

/**
 * "In cima" or "Da fare", reorderable by the grip (mouse, touch or keyboard) and from the "⋯" menu.
 * The new order shows at once and is saved for this user; on failure the server's order comes back.
 */
export function SortableList({ list, items }: { list: ReorderList; items: Ranked[] }) {
  const t = useT(shellToday);
  const router = useRouter();
  const dndId = useId(); // stable aria ids between server and client render
  const [, start] = useTransition();
  const [shown, setShown] = useOptimistic(items);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function move(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || to >= shown.length) return;
    const next = arrayMove(shown, from, to);
    start(async () => {
      setShown(next);
      const r = await reorderTodoAction(list, next.map((x) => ({ kind: x.kind, refId: x.id })));
      if (!r.ok) {
        toast.error(r.error);
        router.refresh();
      }
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over) return;
    const index = (id: UniqueIdentifier) => shown.findIndex((x) => keyOf(x) === id);
    move(index(active.id), index(over.id));
  }

  const sortable = shown.length > 1;
  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragEnd={onDragEnd}
      accessibility={{ announcements: announcements(shown, t), screenReaderInstructions: { draggable: t("sortable.instructions") } }}
    >
      <SortableContext items={shown.map(keyOf)} strategy={verticalListSortingStrategy}>
        <ul className={LIST}>
          {shown.map((item, i) => (
            <SortableRow
              key={keyOf(item)}
              item={item}
              pinned={list === "pinned"}
              sortable={sortable}
              move={sortable ? { first: i === 0, last: i === shown.length - 1, by: (d) => move(i, i + d) } : null}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
