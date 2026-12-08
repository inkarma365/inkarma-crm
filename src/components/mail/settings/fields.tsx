import { useId, type ComponentProps, type ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

/** Height of the controls: 44 px under the finger, the CRM's 36 px from md up. */
export const CONTROL = "h-11 md:h-9";

/** Label, control (given the id and the description's id) and an optional hint. */
export function FormField({
  label,
  hint,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  className?: string;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A native select with the look of the CRM's inputs. */
export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "w-full min-w-0 rounded-lg border border-input bg-background px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm dark:bg-input/30 dark:[&>option]:bg-popover",
        CONTROL,
        className,
      )}
      {...props}
    />
  );
}

/** A checkbox with its words beside it; the whole row is the target. */
export function CheckRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
  children,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Decoration before the words (a stamp). */
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-3 md:min-h-9">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onCheckedChange={(v) => onChange(v === true)}
      />
      {children}
      <div className="min-w-0">
        <label htmlFor={id} className="block cursor-pointer text-sm">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

/** A validation or server error next to the form that caused it. */
export function FormError({ error }: { error: string | null }) {
  return (
    <p role="alert" className={cn("text-sm text-destructive", !error && "sr-only")}>
      {error}
    </p>
  );
}
