"use client";

import { useId, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from "@/components/ui/modal-shell";
import { useToast } from "@/components/ui/toast-provider";
import { GoogleConnectCard } from "@/components/google-connect-card";
import { ApiError, deleteAvatar, mediaUrl, updateEmail, updateMe, updatePassword, uploadAvatar, type User } from "@/lib/api";
import { getAccountCopy } from "@/lib/account-copy";
import { isValidPhone } from "@/lib/account-bookings";
import { CameraIcon, EyeIcon, LockIcon, MailIcon, PencilIcon, TrashIcon } from "@/components/account/account-icons";

type Draft = { first_name: string; last_name: string; display_name: string; phone: string };

const draftOf = (user: User): Draft => ({
  first_name: user.first_name ?? "",
  last_name: user.last_name ?? "",
  display_name: user.display_name ?? "",
  phone: user.phone ?? "",
});

export function initialsOf(user: User): string {
  const f = (user.first_name ?? "").trim().charAt(0);
  const l = (user.last_name ?? "").trim().charAt(0);
  if (f || l) return `${f}${l}`.toUpperCase();
  const d = (user.display_name ?? "").trim();
  if (d) return d.charAt(0).toUpperCase();
  return user.email.charAt(0).toUpperCase();
}

/** Upload / remove the profile photo (S3 via the API). */
export function useAvatar(user: User, onUserUpdated: (user: User) => void) {
  const { locale, t } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return void toast.show({ message: t("account.avatar_error_size"), tone: "error" });
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      return void toast.show({ message: t("account.avatar_error_type"), tone: "error" });
    }
    setBusy(true);
    try {
      onUserUpdated(await uploadAvatar(file));
      toast.show({ message: copy.photoUpdated, tone: "success" });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      toast.show({
        message:
          code === "file_too_large"
            ? t("account.avatar_error_size")
            : code === "unsupported_image"
              ? t("account.avatar_error_type")
              : t("account.avatar_error"),
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      onUserUpdated(await deleteAvatar());
      toast.show({ message: copy.photoRemoved });
    } catch {
      toast.show({ message: t("account.avatar_error"), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  const input = (
    <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void upload(e)} />
  );
  return { busy, input, pick: () => inputRef.current?.click(), remove, url: user.avatar_url ? mediaUrl(user.avatar_url) : null };
}

export function AccountProfile({ user, onUserUpdated }: { user: User; onUserUpdated: (user: User) => void }) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(() => draftOf(user));
  const [busy, setBusy] = useState(false);
  const [phoneError, setPhoneError] = useState(false);
  const [dialog, setDialog] = useState<"email" | "password" | null>(null);
  const avatar = useAvatar(user, onUserUpdated);
  const noPassword = user.has_password === false;
  const hasEmail = user.has_email !== false && Boolean(user.email);
  const saved = draftOf(user);
  const dirty = (Object.keys(draft) as (keyof Draft)[]).some((k) => draft[k].trim() !== saved[k].trim());

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!isValidPhone(draft.phone)) {
      setPhoneError(true);
      return;
    }
    setBusy(true);
    try {
      const next = await updateMe({
        first_name: draft.first_name.trim(),
        last_name: draft.last_name.trim(),
        display_name: draft.display_name.trim(),
        phone: draft.phone.trim(),
      });
      onUserUpdated(next);
      setDraft(draftOf(next));
      toast.show({ message: copy.saved, tone: "success" });
    } catch {
      toast.show({ message: copy.saveFailed, tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof Draft, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="field">
      <label htmlFor={`prof-${key}`}>{label}</label>
      <input
        id={`prof-${key}`}
        value={draft[key]}
        maxLength={80}
        onChange={(e) => {
          setDraft((p) => ({ ...p, [key]: e.target.value }));
          if (key === "phone") setPhoneError(false);
        }}
        {...extra}
      />
    </div>
  );

  return (
    <div className="guest-panel guest-personal-panel">
      <div className="guest-panel-header">
        <div>
          <h2>{copy.personalTitle}</h2>
          <p>{copy.personalLead}</p>
        </div>
      </div>

      <form className="guest-form" onSubmit={(e) => void save(e)} noValidate>
        <div className="guest-personal-avatar-strip">
          <div className="guest-personal-avatar-preview">
            {avatar.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatar.url} alt="" className="guest-avatar-img" />
            ) : (
              initialsOf(user)
            )}
          </div>
          <div className="guest-personal-avatar-info">
            <h4>{copy.photoTitle}</h4>
            <p>{copy.photoHint}</p>
            <div className="guest-personal-avatar-actions">
              {avatar.input}
              <Button variant="secondary" size="sm" leftIcon={<CameraIcon />} loading={avatar.busy} onClick={avatar.pick}>
                {copy.changeAvatar}
              </Button>
              {avatar.url ? (
                <Button variant="danger-outline" size="sm" leftIcon={<TrashIcon />} disabled={avatar.busy} onClick={() => void avatar.remove()}>
                  {copy.photoRemove}
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="guest-form-row">
          {field("first_name", copy.firstName, { autoComplete: "given-name" })}
          {field("last_name", copy.lastName, { autoComplete: "family-name" })}
        </div>
        <div className="guest-form-row">
          {field("display_name", copy.displayName, { placeholder: copy.displayNamePlaceholder, autoComplete: "nickname" })}
          <div className="field">
            <label htmlFor="prof-phone">{copy.phone}</label>
            <input
              id="prof-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+373 68 123 456"
              value={draft.phone}
              maxLength={24}
              aria-invalid={phoneError}
              aria-describedby="prof-phone-hint"
              onChange={(e) => {
                setDraft((p) => ({ ...p, phone: e.target.value }));
                setPhoneError(false);
              }}
            />
            <span id="prof-phone-hint" className={phoneError ? "acc-error" : "guest-field-hint"}>
              {phoneError ? copy.phoneInvalid : copy.phoneHint}
            </span>
          </div>
        </div>

        <div>
          <Button type="submit" variant="primary" size="md" loading={busy} disabled={!dirty}>
            {copy.saveProfile}
          </Button>
        </div>
      </form>

      <section className="acc-section" aria-labelledby="acc-security-title">
        <h3 id="acc-security-title" className="acc-section-title">
          {copy.securityTitle}
        </h3>
        <div className="acc-rows">
          <div className="guest-settings-row">
            <div className="guest-setting-meta">
              <strong>
                <MailIcon /> {copy.emailLabel}
              </strong>
              <span className="acc-ellipsis">{hasEmail ? user.email : copy.emailNone}</span>
            </div>
            <Button variant="secondary" size="md" leftIcon={<PencilIcon />} onClick={() => setDialog("email")}>
              {hasEmail ? copy.changeEmail : copy.addEmail}
            </Button>
          </div>
          <div className="guest-settings-row">
            <div className="guest-setting-meta">
              <strong>
                <LockIcon /> {copy.passwordLabel}
              </strong>
              <span>{noPassword ? copy.passwordNone : "••••••••"}</span>
            </div>
            <Button variant="secondary" size="md" leftIcon={<LockIcon />} onClick={() => setDialog("password")}>
              {noPassword ? copy.setPassword : copy.changePassword}
            </Button>
          </div>
          <GoogleConnectCard user={user} onUserUpdated={onUserUpdated} onToast={(message) => toast.show({ message })} />
        </div>
      </section>

      {dialog === "email" ? <EmailDialog user={user} onUserUpdated={onUserUpdated} onClose={() => setDialog(null)} /> : null}
      {dialog === "password" ? <PasswordDialog user={user} onUserUpdated={onUserUpdated} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function EmailDialog({ user, onUserUpdated, onClose }: { user: User; onUserUpdated: (u: User) => void; onClose: () => void }) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const titleId = useId();
  const [email, setEmail] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const next = email.trim();
    if (!next) return setError(copy.emailRequired);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)) return setError(copy.emailInvalid);
    if (next.toLowerCase() === user.email.toLowerCase()) return setError(copy.emailSame);
    if (next.toLowerCase() !== confirm.trim().toLowerCase()) return setError(copy.emailMismatch);
    setBusy(true);
    setError(null);
    try {
      onUserUpdated(await updateEmail(next));
      toast.show({ message: copy.emailChanged, tone: "success" });
      onClose();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(code === "email_already_registered" || code === "email_taken" ? copy.emailTaken : copy.errGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell open onClose={busy ? () => {} : onClose} size="sm" labelledBy={titleId} closeOnBackdrop={false}>
      <form onSubmit={(e) => void submit(e)} noValidate className="acc-dialog-form">
        <ModalHeader title={user.email ? copy.emailTitle : copy.addEmail} titleId={titleId} subtitle={copy.emailLead} onClose={busy ? undefined : onClose} />
        <ModalBody>
          <div className="acc-edit">
            {user.email ? (
              <p className="acc-hint">
                {copy.currentEmail}: <strong>{user.email}</strong>
              </p>
            ) : null}
            <div className="field">
              <label htmlFor={`${titleId}-new`}>{copy.newEmail}</label>
              <input
                id={`${titleId}-new`}
                type="email"
                autoComplete="email"
                data-autofocus
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError(null);
                }}
              />
            </div>
            <div className="field">
              <label htmlFor={`${titleId}-confirm`}>{copy.confirmEmail}</label>
              <input
                id={`${titleId}-confirm`}
                type="email"
                autoComplete="email"
                value={confirm}
                onChange={(e) => {
                  setConfirm(e.target.value);
                  setError(null);
                }}
              />
            </div>
            {error ? (
              <p className="acc-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="md" disabled={busy} onClick={onClose}>
            {copy.cancelAction}
          </Button>
          <Button type="submit" variant="primary" size="md" loading={busy} disabled={!email.trim() || !confirm.trim()}>
            {copy.save}
          </Button>
        </ModalFooter>
      </form>
    </ModalShell>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  hint?: string;
}) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const [shown, setShown] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="guest-password-input-wrap">
        <input id={id} type={shown ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} />
        <button
          type="button"
          className="btn btn--ghost btn--sm btn--icon guest-pass-toggle-btn"
          aria-label={shown ? copy.hidePassword : copy.showPassword}
          aria-pressed={shown}
          onClick={() => setShown((v) => !v)}
        >
          <EyeIcon off={shown} />
        </button>
      </div>
      {hint ? <span className="guest-field-hint">{hint}</span> : null}
    </div>
  );
}

function PasswordDialog({ user, onUserUpdated, onClose }: { user: User; onUserUpdated: (u: User) => void; onClose: () => void }) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const titleId = useId();
  const noPassword = user.has_password === false;
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!noPassword && !oldPw) return setError(copy.passwordOldRequired);
    if (newPw.length < 6) return setError(copy.passwordShort);
    if (newPw !== confirm) return setError(copy.passwordMismatch);
    setBusy(true);
    setError(null);
    try {
      await updatePassword({ old_password: noPassword ? undefined : oldPw, new_password: newPw });
      if (noPassword) onUserUpdated({ ...user, has_password: true });
      toast.show({ message: copy.passwordChanged, tone: "success" });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError && err.code === "invalid_old_password" ? copy.passwordWrong : copy.errGeneric);
    } finally {
      setBusy(false);
    }
  }

  const clear = (set: (v: string) => void) => (v: string) => {
    set(v);
    setError(null);
  };

  return (
    <ModalShell open onClose={busy ? () => {} : onClose} size="sm" labelledBy={titleId} closeOnBackdrop={false}>
      <form onSubmit={(e) => void submit(e)} noValidate className="acc-dialog-form">
        <ModalHeader title={noPassword ? copy.setPasswordTitle : copy.passwordTitle} titleId={titleId} onClose={busy ? undefined : onClose} />
        <ModalBody>
          <div className="acc-edit">
            {!noPassword ? (
              <PasswordField id={`${titleId}-old`} label={copy.oldPassword} value={oldPw} onChange={clear(setOldPw)} autoComplete="current-password" />
            ) : null}
            <PasswordField
              id={`${titleId}-new`}
              label={copy.newPassword}
              value={newPw}
              onChange={clear(setNewPw)}
              autoComplete="new-password"
              hint={copy.passwordMin}
            />
            <PasswordField id={`${titleId}-confirm`} label={copy.confirmPassword} value={confirm} onChange={clear(setConfirm)} autoComplete="new-password" />
            {error ? (
              <p className="acc-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="md" disabled={busy} onClick={onClose}>
            {copy.cancelAction}
          </Button>
          <Button type="submit" variant="primary" size="md" loading={busy} disabled={(!noPassword && !oldPw) || !newPw || !confirm}>
            {copy.save}
          </Button>
        </ModalFooter>
      </form>
    </ModalShell>
  );
}
