"use client";

import { CircleAlert, Loader2, Lock } from "lucide-react";
import { useActionState } from "react";
import { unlockShareAction, type UnlockState } from "@/app/t/[token]/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const IDLE: UnlockState = { kind: "idle" };

/** Password form of a protected link (a POST to this page: capped by the proxy like the other public forms). */
export function PasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(unlockShareAction, IDLE);
  return (
    <form action={action} className="mx-auto mt-4 max-w-xs space-y-3 text-left">
      <input type="hidden" name="token" value={token} />
      <div className="space-y-1.5">
        <Label htmlFor="share-password">Password</Label>
        <Input
          id="share-password"
          name="password"
          type="password"
          autoComplete="off"
          required
          maxLength={128}
          className="min-h-11"
          aria-invalid={state.kind === "error"}
          aria-describedby={state.kind === "error" ? "share-password-error" : undefined}
        />
      </div>
      {state.kind === "error" && (
        <p id="share-password-error" role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="min-h-11 w-full">
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Lock className="size-4" aria-hidden />}
        Apri i file
      </Button>
    </form>
  );
}
