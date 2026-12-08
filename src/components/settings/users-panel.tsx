"use client";

import {
  KeyRound,
  Loader2,
  MoreHorizontal,
  ShieldCheck,
  ShieldOff,
  TriangleAlert,
  UserPlus,
  UserRoundCheck,
  UserRoundX,
} from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  changeRoleAction,
  createUserAction,
  resetPasswordAction,
  setUserActiveAction,
  setUserLocaleAction,
} from "@/app/(app)/impostazioni/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { generatePassword, newUserSchema, passwordSchema, type Role } from "@/domain/users";
import { useHydrated } from "@/hooks/use-hydrated";
import { initials } from "@/lib/format";
import { useT } from "@/i18n/client";
import { LOCALES, LOCALE_NAMES, type Locale } from "@/i18n/locales";
import profileLanguage from "@/i18n/messages/profile-language";
import settingsUsers from "@/i18n/messages/settings-users";
import labels from "@/i18n/messages/labels";
import { useLocale } from "@/i18n/client";
import { localizeZodIssue } from "@/i18n/zod";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./section";
import { UnsavedGuard } from "@/components/shell/unsaved-guard";
import { TempPasswordField } from "./temp-password-field";

/** What the client gets per user: no ban reason, sessions or timestamps. */
export type TeamRow = { id: string; name: string; email: string; role: Role; active: boolean; locale: Locale; isSelf: boolean };

type Pending =
  | { kind: "role"; user: TeamRow; role: Role }
  | { kind: "active"; user: TeamRow; active: boolean }
  | null;

/** Settings → Utenti: team list, add, role, deactivate/reactivate, reset password. */
export function UsersPanel({ users }: { users: TeamRow[] }) {
  const t = useT(settingsUsers);
  const tl = useT(labels);
  const tLang = useT(profileLanguage);
  const hydrated = useHydrated();
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState<TeamRow | null>(null);
  const [confirm, setConfirm] = useState<Pending>(null);
  const [busy, start] = useTransition();

  function runConfirm() {
    const c = confirm;
    if (!c) return;
    start(async () => {
      const r =
        c.kind === "role" ? await changeRoleAction(c.user.id, c.role) : await setUserActiveAction(c.user.id, c.active);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setConfirm(null);
      toast.success(
        c.kind === "role"
          ? t("roleToast", { name: c.user.name, role: tl(`role.${c.role}`) })
          : c.active
            ? t("activeToast", { name: c.user.name })
            : t("inactiveToast", { name: c.user.name }),
      );
    });
  }

  function changeLocale(u: TeamRow, locale: Locale) {
    start(async () => {
      const r = await setUserLocaleAction(u.id, locale);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(tLang("changedFor", { name: u.name, language: LOCALE_NAMES[locale] }));
    });
  }

  const active = users.filter((u) => u.active).length;
  return (
    <SettingsCard
      id="utenti"
      title={t("users")}
      description={t(active === 1 ? "descriptionOne" : "descriptionMany", { count: active })}
      action={
        <Button className="h-11 md:h-8" onClick={() => setAdding(true)} disabled={!hydrated} data-hydrated={hydrated}>
          <UserPlus aria-hidden />
          {t("add")}
        </Button>
      }
    >
      <ul className="-mx-2 divide-y">
        {users.map((u) => (
          <li key={u.id} className={cn("flex items-center gap-3 px-2 py-3", !u.active && "text-muted-foreground")}>
            <Avatar className="hidden size-9 sm:flex">
              <AvatarFallback className={cn(!u.active && "opacity-60")}>{initials(u.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 font-medium">
                <span className="truncate">{u.name}</span>
                {u.isSelf && <Badge variant="secondary">{t("self")}</Badge>}
              </p>
              <p className="truncate text-sm text-muted-foreground">{u.email}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5 sm:hidden">
                <RoleBadge role={u.role} />
                <LocaleBadge locale={u.locale} />
                <StatusBadge active={u.active} />
              </div>
            </div>
            <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
              <RoleBadge role={u.role} />
              <LocaleBadge locale={u.locale} />
              <StatusBadge active={u.active} />
            </div>
            <UserMenu
              user={u}
              disabled={!hydrated}
              onRole={(role) => setConfirm({ kind: "role", user: u, role })}
              onActive={(a) => setConfirm({ kind: "active", user: u, active: a })}
              onReset={() => setResetFor(u)}
              onLocale={(locale) => changeLocale(u, locale)}
            />
          </li>
        ))}
      </ul>

      <NewUserDialog open={adding} onOpenChange={setAdding} />
      <ResetPasswordDialog user={resetFor} onClose={() => setResetFor(null)} />

      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && !busy && setConfirm(null)}>
        <AlertDialogContent>
          {confirm && <ConfirmText c={confirm} />}
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-8" disabled={busy}>
              {t("cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-11 md:h-8"
              variant={confirm?.kind === "active" && !confirm.active ? "destructive" : "default"}
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                runConfirm();
              }}
            >
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              {confirm?.kind === "role"
                ? confirm.role === "admin"
                  ? t("makeAdmin")
                  : t("makeUser")
                : confirm?.active
                  ? t("reactivate")
                  : t("deactivate")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}

function RoleBadge({ role }: { role: Role }) {
  const tl = useT(labels);
  return <Badge variant={role === "admin" ? "default" : "outline"}>{tl(`role.${role}`)}</Badge>;
}

function LocaleBadge({ locale }: { locale: Locale }) {
  return <Badge variant="outline">{LOCALE_NAMES[locale]}</Badge>;
}

function StatusBadge({ active }: { active: boolean }) {
  const t = useT(settingsUsers);
  return active ? (
    <Badge variant="outline" className="border-emerald-600/30 text-emerald-700 dark:text-emerald-400">
      {t("active")}
    </Badge>
  ) : (
    <Badge variant="secondary">{t("inactive")}</Badge>
  );
}

function ConfirmText({ c }: { c: NonNullable<Pending> }) {
  const t = useT(settingsUsers);
  const name = c.user.name;
  const [title, text] =
    c.kind === "role"
      ? c.role === "admin"
        ? [t("confirmAdmin", { name }), t("roleAdminHint")]
        : [t("confirmUser", { name }), t("roleUserHint")]
      : c.active
        ? [t("confirmActive", { name }), t("reactivateHint")]
        : [
            t("confirmInactive", { name }),
            t("deactivateHint"),
          ];
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{text}</AlertDialogDescription>
    </AlertDialogHeader>
  );
}

function UserMenu({
  user,
  disabled,
  onRole,
  onActive,
  onReset,
  onLocale,
}: {
  user: TeamRow;
  disabled: boolean;
  onRole: (r: Role) => void;
  onActive: (a: boolean) => void;
  onReset: () => void;
  onLocale: (l: Locale) => void;
}) {
  const tLang = useT(profileLanguage);
  const t = useT(settingsUsers);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="size-11 shrink-0 md:size-8" aria-label={t("actions", { name: user.name })} disabled={disabled}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {user.isSelf ? (
          <>
            <DropdownMenuLabel className="font-normal text-muted-foreground">
              {t("selfHint")}
            </DropdownMenuLabel>
            <DropdownMenuItem asChild className="min-h-11 md:min-h-8">
              <Link href="/profilo">
                <KeyRound aria-hidden />
                {t("openProfile")}
              </Link>
            </DropdownMenuItem>
          </>
        ) : (
          <>
            {user.role === "admin" ? (
              <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => onRole("user")}>
                <ShieldOff aria-hidden />
                {t("makeUser")}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => onRole("admin")}>
                <ShieldCheck aria-hidden />
                {t("makeAdmin")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={onReset}>
              <KeyRound aria-hidden />
              {t("resetPassword")}
            </DropdownMenuItem>
            {LOCALES.filter((l) => l !== user.locale).map((l) => (
              <DropdownMenuItem key={l} className="min-h-11 md:min-h-8" onSelect={() => onLocale(l)}>
                {tLang("changeFor")}: {LOCALE_NAMES[l]}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            {user.active ? (
              <DropdownMenuItem variant="destructive" className="min-h-11 md:min-h-8" onSelect={() => onActive(false)}>
                <UserRoundX aria-hidden />
                {t("deactivate")}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => onActive(true)}>
                <UserRoundCheck aria-hidden />
                {t("reactivate")}
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type NewUserErrors = Partial<Record<"name" | "email" | "password" | "role" | "locale", string>>;

/** Credentials to hand over in person: kept only in the dialog's state, never sent back by the server. */
type Handover = { name: string; email: string; password: string };

/** On the final credentials step an outside click or Escape must not lose the temporary password. */
function holdOpen(e: Event) {
  e.preventDefault();
}

function NewUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT(settingsUsers);
  const [created, setCreated] = useState<Handover | null>(null);
  function change(o: boolean) {
    if (!o) setCreated(null); // the password leaves memory with the dialog
    onOpenChange(o);
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!created}
        onInteractOutside={created ? holdOpen : undefined}
        onEscapeKeyDown={created ? holdOpen : undefined}
      >
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("created")}</DialogTitle>
              <DialogDescription>{t("createdHint", { name: created.name })}</DialogDescription>
            </DialogHeader>
            <HandoverStep handover={created} showEmail onDone={() => change(false)} />
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("newUser")}</DialogTitle>
              <DialogDescription>
                {t("handoverIntro")}
              </DialogDescription>
            </DialogHeader>
            {/* remounted at each opening: fresh fields and a new generated password */}
            {open && <NewUserForm onCreated={setCreated} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Final step after create / reset: the temporary password, shown this once, with Copia and "Fatto". */
function HandoverStep({
  handover,
  showEmail,
  onDone,
}: {
  handover: Handover;
  showEmail?: boolean;
  onDone: () => void;
}) {
  const t = useT(settingsUsers);
  return (
    <div>
      {/* Back / reload / any navigation would lose the password for good: ask first */}
      <UnsavedGuard
        dirty
        title={t("handoverTitle")}
        description={t("handoverWarning")}
      />
      <FieldGroup>
        {showEmail && (
          <Field>
            <FieldLabel htmlFor="handover-email">{t("email")}</FieldLabel>
            <Input id="handover-email" className="h-11 md:h-9" readOnly value={handover.email} />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="handover-password">{t("tempPassword")}</FieldLabel>
          <TempPasswordField id="handover-password" value={handover.password} readOnly />
        </Field>
      </FieldGroup>
      <p
        role="note"
        className="mt-4 flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200"
      >
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {t("handoverNote", { name: handover.name })}
        </span>
      </p>
      <DialogFooter className="mt-6">
        <Button type="button" className="h-11 md:h-8" onClick={onDone} autoFocus>
          {t("done")}
        </Button>
      </DialogFooter>
    </div>
  );
}

function NewUserForm({ onCreated }: { onCreated: (h: Handover) => void }) {
  const t = useT(settingsUsers);
  const localeUi = useLocale();
  const tl = useT(labels);
  const tLang = useT(profileLanguage);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(() => generatePassword());
  const [role, setRole] = useState<Role>("user");
  const [locale, setLocale] = useState<Locale>("it");
  const [errors, setErrors] = useState<NewUserErrors>({});
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = newUserSchema.safeParse({ name, email, password, role, locale });
    if (!v.success) {
      const next: NewUserErrors = {};
      for (const i of v.error.issues) next[i.path[0] as keyof NewUserErrors] ??= localizeZodIssue(i, localeUi);
      setErrors(next);
      document.getElementById(`new-user-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    start(async () => {
      const r = await createUserAction(v.data);
      if (!r.ok) {
        const key = r.path as keyof NewUserErrors | undefined;
        if (key && ["name", "email", "password", "role", "locale"].includes(key)) setErrors({ [key]: r.error });
        else toast.error(r.error);
        return;
      }
      // the password shown next is the one generated or typed here: the server never sends it back
      onCreated({ name: r.member.name, email: r.member.email, password: v.data.password });
    });
  }

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup>
        <Field data-invalid={!!errors.name}>
          <FieldLabel htmlFor="new-user-name">{t("name")}</FieldLabel>
          <Input
            id="new-user-name"
            className="h-11 md:h-9"
            autoComplete="off"
            value={name}
            aria-invalid={!!errors.name}
            onChange={(e) => {
              setName(e.target.value);
              setErrors((x) => ({ ...x, name: undefined }));
            }}
          />
          {errors.name && <FieldError>{errors.name}</FieldError>}
        </Field>
        <Field data-invalid={!!errors.email}>
          <FieldLabel htmlFor="new-user-email">{t("email")}</FieldLabel>
          <Input
            id="new-user-email"
            className="h-11 md:h-9"
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            aria-invalid={!!errors.email}
            onChange={(e) => {
              setEmail(e.target.value);
              setErrors((x) => ({ ...x, email: undefined }));
            }}
          />
          {errors.email && <FieldError>{errors.email}</FieldError>}
        </Field>
        <Field data-invalid={!!errors.password}>
          <FieldLabel htmlFor="new-user-password">{t("tempPassword")}</FieldLabel>
          <TempPasswordField
            id="new-user-password"
            value={password}
            invalid={!!errors.password}
            onChange={(v) => {
              setPassword(v);
              setErrors((x) => ({ ...x, password: undefined }));
            }}
          />
          {errors.password ? <FieldError>{errors.password}</FieldError> : <FieldDescription>{t("passwordHint")}</FieldDescription>}
        </Field>
        <Field>
          <FieldLabel id="new-user-role-label">{t("role")}</FieldLabel>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-labelledby="new-user-role-label"
            value={role}
            onValueChange={(v) => v && setRole(v as Role)}
            className="w-full"
          >
            <ToggleGroupItem value="user" className="h-11 flex-1 md:h-9">
              {tl("role.user")}
            </ToggleGroupItem>
            <ToggleGroupItem value="admin" className="h-11 flex-1 md:h-9">
              {tl("role.admin")}
            </ToggleGroupItem>
          </ToggleGroup>
          <FieldDescription>
            {role === "admin" ? t("adminHint") : t("userHint")}
          </FieldDescription>
        </Field>
        <Field data-invalid={!!errors.locale}>
          <FieldLabel htmlFor="new-user-locale">{tLang("userLabel")}</FieldLabel>
          <select
            id="new-user-locale"
            className="h-11 w-full rounded-md border bg-background px-3 text-sm md:h-9"
            value={locale}
            onChange={(e) => setLocale(e.target.value as Locale)}
          >
            {LOCALES.map((value) => (
              <option key={value} value={value}>
                {LOCALE_NAMES[value]}
              </option>
            ))}
          </select>
          {errors.locale ? <FieldError>{errors.locale}</FieldError> : <FieldDescription>{tLang("userHint")}</FieldDescription>}
        </Field>
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={pending}>
            {t("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-8" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("create")}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: TeamRow | null; onClose: () => void }) {
  const t = useT(settingsUsers);
  const [done, setDone] = useState<Handover | null>(null);
  function close() {
    setDone(null); // the password leaves memory with the dialog
    onClose();
  }
  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && close()}>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!done}
        onInteractOutside={done ? holdOpen : undefined}
        onEscapeKeyDown={done ? holdOpen : undefined}
      >
        {done ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("resetDone")}</DialogTitle>
              <DialogDescription>
                {t("resetDoneHint", { name: done.name })}
              </DialogDescription>
            </DialogHeader>
            <HandoverStep handover={done} onDone={close} />
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("resetPassword")}</DialogTitle>
              <DialogDescription>
                {t("resetHint", { name: user?.name ?? "" })}
              </DialogDescription>
            </DialogHeader>
            {user && <ResetPasswordForm user={user} onReset={setDone} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordForm({ user, onReset }: { user: TeamRow; onReset: (h: Handover) => void }) {
  const t = useT(settingsUsers);
  const localeUi = useLocale();
  const [password, setPassword] = useState(() => generatePassword());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = passwordSchema.safeParse(password);
    if (!v.success) {
      setError(localizeZodIssue(v.error.issues[0], localeUi));
      return;
    }
    start(async () => {
      const r = await resetPasswordAction(user.id, v.data);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onReset({ name: user.name, email: user.email, password: v.data });
    });
  }
  return (
    <form onSubmit={submit} noValidate>
      <Field data-invalid={!!error}>
        <FieldLabel htmlFor="reset-password">{t("newPassword")}</FieldLabel>
        <TempPasswordField
          id="reset-password"
          value={password}
          invalid={!!error}
          onChange={(v) => {
            setPassword(v);
            setError(null);
          }}
        />
        {error && <FieldError>{error}</FieldError>}
      </Field>
      <DialogFooter className="mt-6">
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={pending}>
            {t("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-8" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("reset")}
        </Button>
      </DialogFooter>
    </form>
  );
}
