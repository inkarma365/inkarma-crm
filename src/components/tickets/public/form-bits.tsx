import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Error text under a field; the field points at it with `aria-describedby`. */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-sm text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{message}</span>
    </p>
  );
}

/** Label + control + hint + error, wired with ids: the control gets `describedBy` and `invalid`. */
export function Field({
  id,
  label,
  optional,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  error?: string;
  className?: string;
  children: (a: { describedBy: string | undefined; invalid: boolean }) => ReactNode;
}) {
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const describedBy = [hint ? hintId : "", error ? errId : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className="text-sm">
        {label}
        {optional && <span className="font-normal text-muted-foreground"> (facoltativo)</span>}
      </Label>
      {children({ describedBy, invalid: !!error })}
      {hint && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      <FieldError id={errId} message={error} />
    </div>
  );
}

/** Banner for form-level messages. */
export function Banner({ tone, children, ...rest }: { tone: "error" | "info"; children: ReactNode } & React.ComponentProps<"div">) {
  return (
    <div
      {...rest}
      className={cn(
        "rounded-lg border p-3 text-sm",
        tone === "error" ? "border-destructive/30 bg-destructive/8 text-destructive" : "border-border bg-muted/60 text-foreground",
      )}
    >
      {children}
    </div>
  );
}

/** Off-screen trap for bots: a real input humans never see or reach. */
export function Honeypot() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
      <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
    </div>
  );
}
