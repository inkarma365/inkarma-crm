"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n/client";
import shellAuth from "@/i18n/messages/shell-auth";
import { signIn } from "@/lib/auth-client";
import { safeNext } from "@/lib/safe-next";

export default function LoginPage() {
  const t = useT(shellAuth);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Submittable only once hydrated: a native pre-hydration submit would leak the password in the URL.
  const ready = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError(null);
    setPending(true);
    const { error } = await signIn.email({
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    });
    setPending(false);
    if (error) {
      setError(
        error.status === 429
          ? t("tooManyAttempts")
          : error.code === "BANNED_USER"
            ? t("banned")
            : t("invalid"),
      );
      return;
    }
    // back to the QR/deep-link target (same-site paths only), else the home page
    router.replace(safeNext(new URLSearchParams(window.location.search).get("next")));
    router.refresh();
  }

  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <form method="post" onSubmit={onSubmit} className="flex flex-col gap-6">
          <CardHeader className="items-center text-center">
            <CardTitle className="mb-1 flex items-center justify-center gap-3 text-xl">
              {/* eslint-disable-next-line @next/next/no-img-element -- static SVG mark */}
              <img src="/icons/mark.svg" alt="" width={33} height={36} className="h-9 w-auto" />
              <Wordmark className="h-[27px] w-auto text-brand-ink" />
              <span className="mb-0.5 self-end text-sm leading-none font-medium text-muted-foreground">CRM</span>
            </CardTitle>
            <CardDescription>{t("subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="email">{t("email")}</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                required
                className="h-11"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">{t("password")}</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                enterKeyHint="go"
                required
                className="h-11"
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </CardContent>
          <CardFooter>
            <Button type="submit" className="h-11 w-full" disabled={pending || !ready}>
              {t("submit")}
            </Button>
          </CardFooter>
        </form>
        <p className="-mt-2 text-center text-xs text-muted-foreground">
          <Link href="/health" className="inline-block px-2 py-1 underline underline-offset-4 hover:text-foreground">
            health
          </Link>
        </p>
      </Card>
    </main>
  );
}
