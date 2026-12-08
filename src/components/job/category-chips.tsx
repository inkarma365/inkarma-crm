import { categoryColorClass, chipsWithOverflow, type CategoryRef } from "@/domain/categories";
import { cn } from "@/lib/utils";

/**
 * Categories as small chips (coloured dot + label), at most `max` then "+N" (the full list is in the tooltip).
 */
export function CategoryChips({ categories, max = 2, className }: { categories: readonly CategoryRef[]; max?: number; className?: string }) {
  const { shown, more } = chipsWithOverflow(categories, max);
  if (shown.length === 0) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1.5", className)} title={more > 0 ? categories.map((c) => c.label).join(", ") : undefined}>
      {shown.map((c) => (
        <span key={c.id} className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs text-foreground">
          <span className={cn("size-2 rounded-full", categoryColorClass(c.color).dot)} aria-hidden />
          {c.label}
        </span>
      ))}
      {more > 0 && <span className="text-xs text-muted-foreground">+{more}</span>}
    </span>
  );
}
