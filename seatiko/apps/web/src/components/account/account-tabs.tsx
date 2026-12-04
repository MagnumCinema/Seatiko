"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, type Locale } from "@/components/locale-provider";
import { useTheme } from "@/components/theme-provider";
import { Button, ButtonLink } from "@/components/ui/button";
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from "@/components/ui/modal-shell";
import { useToast } from "@/components/ui/toast-provider";
import { CatalogCard, CatalogCardSkeleton } from "@/components/catalog/catalog-card";
import { ApiError, deleteAccount, fetchPaymentMethods, updateMe, VENUE_ONLY_PAYMENTS, type PaymentMethods, type User, type Venue } from "@/lib/api";
import { DIET_TAG_KEYS, dietKeyOf, dietStoredValue, getAccountCopy } from "@/lib/account-copy";
import { venueBookingHref } from "@/lib/booking-link";
import type { FavoriteTarget, FavoriteToastCopy } from "@/lib/use-venue-favorites";
import { pickLocale } from "@/lib/api";
import { HeartIcon, LogOutIcon } from "@/components/account/account-icons";

/* ---------- Diet ---------- */

function splitDiet(values: readonly string[]) {
  const keys: string[] = [];
  const other: string[] = [];
  for (const raw of values) {
    for (const part of raw.split(",")) {
      const v = part.trim();
      if (!v) continue;
      const key = dietKeyOf(v);
      if (key) {
        if (!keys.includes(key)) keys.push(key);
      } else if (!other.includes(v)) other.push(v);
    }
  }
  return { keys, other: other.join(", ") };
}

export function AccountDiet({ user, onUserUpdated }: { user: User; onUserUpdated: (u: User) => void }) {
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const toast = useToast();
  const initial = splitDiet(user.diet_preferences ?? []);
  const [keys, setKeys] = useState<string[]>(initial.keys);
  const [other, setOther] = useState(initial.other);
  const [busy, setBusy] = useState(false);
  const stored = (k: string[], o: string) => [
    ...k.map(dietStoredValue),
    ...o
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ];
  const dirty = stored(keys, other).join("|") !== stored(initial.keys, initial.other).join("|");

  async function save() {
    setBusy(true);
    try {
      onUserUpdated(await updateMe({ diet_preferences: stored(keys, other) }));
      toast.show({ message: copy.dietSaved, tone: "success" });
    } catch {
      toast.show({ message: copy.saveFailed, tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="guest-panel guest-diet-panel">
      <div className="guest-panel-header">
        <div>
          <h2>{copy.dietTitle}</h2>
          <p>{copy.dietLead}</p>
        </div>
      </div>
      <div className="guest-diet-chips" role="group" aria-label={copy.dietChipsLabel}>
        {DIET_TAG_KEYS.map((key) => {
          const on = keys.includes(key);
          return (
            <button
              key={key}
              type="button"
              className={`chip guest-diet-chip${on ? " is-active" : ""}`}
              aria-pressed={on}
              onClick={() => setKeys((prev) => (on ? prev.filter((k) => k !== key) : [...prev, key]))}
            >
              {copy.dietTags[key]}
            </button>
          );
        })}
      </div>
      <div className="field">
        <label htmlFor="prof-diet-other">{copy.dietOther}</label>
        <textarea
          id="prof-diet-other"
          rows={2}
          maxLength={300}
          className="guest-textarea"
          placeholder={copy.dietOtherPlaceholder}
          value={other}
          onChange={(e) => setOther(e.target.value)}
        />
        <span className="guest-field-hint">{copy.dietOtherHint}</span>
      </div>
      <div>
        <Button variant="primary" size="md" loading={busy} disabled={!dirty} onClick={() => void save()}>
          {copy.dietSave}
        </Button>
      </div>
    </div>
  );
}

/* ---------- Favorites ---------- */

export function AccountFavorites({
  ids,
  venues,
  loading,
  cityName,
  onToggle,
}: {
  ids: readonly string[];
  venues: Map<string, Venue>;
  loading: boolean;
  cityName: (cityId: string) => string | null;
  onToggle: (venue: FavoriteTarget, copy: FavoriteToastCopy) => void;
}) {
  const router = useRouter();
  const { locale } = useLocale();
  const copy = getAccountCopy(locale);
  const toastCopy = { added: copy.favAdded, removed: copy.favRemoved };
  const known = ids.map((id) => venues.get(id)).filter((v): v is Venue => Boolean(v));
  const missing = loading ? [] : ids.filter((id) => !venues.has(id));

  return (
    <div className="guest-panel guest-favorites-panel">
      <div className="guest-panel-header">
        <div>
          <h2>{copy.favoritesTitle}</h2>
          <p>{copy.favoritesLead}</p>
        </div>
      </div>
      {loading && ids.length > 0 ? (
        <div className="acc-fav-grid">
          {ids.slice(0, 3).map((id) => (
            <CatalogCardSkeleton key={id} />
          ))}
        </div>
      ) : ids.length === 0 ? (
        <div className="guest-empty-state">
          <div className="guest-empty-icon">
            <HeartIcon />
          </div>
          <h3>{copy.noFavorites}</h3>
          <p>{copy.noFavoritesHint}</p>
          <ButtonLink href="/venues" variant="primary" size="md">
            {copy.browseVenues}
          </ButtonLink>
        </div>
      ) : (
        <div className="acc-fav-grid">
          {known.map((venue) => (
            <CatalogCard
              key={venue.id}
              venue={venue}
              bookable={venue.bookable ?? (venue.table_count === undefined || venue.table_count > 0)}
              favorite
              cityName={cityName(venue.city_id)}
              onToggleFavorite={(v) => onToggle({ id: v.id, name: pickLocale(v.name, locale) }, toastCopy)}
              onQuickBook={(v) => router.push(venueBookingHref(v.id))}
            />
          ))}
          {missing.map((id) => (
            <article key={id} className="guest-booking-card acc-fav-missing">
              <p className="acc-hint">{copy.favUnavailable}</p>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<HeartIcon filled />}
                onClick={() => onToggle({ id, name: id }, toastCopy)}
              >
                {copy.favRemove}
              </Button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Settings ---------- */

export function AccountSettings({
  user,
  onUserUpdated,
  onLogout,
}: {
  user: User;
  onUserUpdated: (u: User) => void;
  onLogout: () => void;
}) {
  const { locale, setLocale, t } = useLocale();
  const { theme, toggleTheme } = useTheme();
  const copy = getAccountCopy(locale);
  const [deleting, setDeleting] = useState(false);
  // Payment at the venue until the API says an online provider is connected (BACKEND_TASKS №6); no cards are shown.
  const [payments, setPayments] = useState<PaymentMethods>(VENUE_ONLY_PAYMENTS);
  useEffect(() => {
    let alive = true;
    fetchPaymentMethods()
      .then((m) => alive && setPayments(m))
      .catch(() => {
        /* keep "pay at the venue" */
      });
    return () => {
      alive = false;
    };
  }, []);
  const online = payments.online_payments;

  async function changeLocale(next: Locale) {
    setLocale(next);
    try {
      onUserUpdated(await updateMe({ locale: next }));
    } catch {
      /* the site language already changed; the account copy syncs next time */
    }
  }

  const verified = user.adult_preorder_allowed && user.adult_verification;

  return (
    <div className="guest-panel guest-settings-panel">
      <div className="guest-panel-header">
        <div>
          <h2>{copy.settingsTitle}</h2>
        </div>
      </div>
      <div className="guest-settings-list">
        <div className="guest-settings-row">
          <div className="guest-setting-meta">
            <strong>{copy.language}</strong>
            <span>{copy.languageHint}</span>
          </div>
          <div className="seg guest-lang-switch" role="group" aria-label={copy.language}>
            {(["ru", "en", "ro"] as Locale[]).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={locale === l}
                className={`seg-item guest-lang-btn${locale === l ? " is-active" : ""}`}
                onClick={() => void changeLocale(l)}
              >
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="guest-settings-row">
          <div className="guest-setting-meta">
            <strong>{copy.theme}</strong>
            <span>{copy.themeHint}</span>
          </div>
          <div className="seg guest-lang-switch" role="group" aria-label={copy.theme}>
            {(["light", "dark"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={theme === mode}
                className={`seg-item guest-lang-btn${theme === mode ? " is-active" : ""}`}
                onClick={() => theme !== mode && toggleTheme()}
              >
                {mode === "light" ? copy.themeLight : copy.themeDark}
              </button>
            ))}
          </div>
        </div>
        <div className="guest-settings-row">
          <div className="guest-setting-meta">
            <strong>{copy.age}</strong>
            <span>{copy.ageHint}</span>
          </div>
          <span className={`guest-age-status-badge${verified ? " is-verified" : ""}`}>
            {verified
              ? t("profile.age18_verified", { date: new Date(user.adult_verification!.verified_at).toLocaleDateString(locale) })
              : t("profile.age18_unverified")}
          </span>
        </div>
        {user.role === "guest" || !user.role ? (
          <div className="guest-settings-row">
            <div className="guest-setting-meta">
              <strong>{t("account.reliability_title")}</strong>
              <span>
                {user.reliability?.warning || (user.reliability?.no_shows ?? 0) > 0
                  ? t("account.reliability_warn", { n: user.reliability?.no_shows ?? 0 })
                  : t("account.reliability_ok")}
                {(user.reliability?.late_cancellations ?? 0) > 0
                  ? ` ${t("account.reliability_late", { n: user.reliability!.late_cancellations })}`
                  : ""}
              </span>
            </div>
          </div>
        ) : null}
        <div className="guest-settings-row">
          <div className="guest-setting-meta">
            <strong>{copy.payment}</strong>
            <span>{online ? copy.paymentHintOnline : copy.paymentHintVenue}</span>
          </div>
          <span className="guest-age-status-badge guest-payment-badge">{online ? copy.paymentOnline : copy.paymentAtVenue}</span>
        </div>
        <div className="guest-settings-row">
          <div className="guest-setting-meta">
            <strong>{copy.logout}</strong>
            <span>{copy.logoutHint}</span>
          </div>
          <Button variant="secondary" size="md" leftIcon={<LogOutIcon />} onClick={onLogout}>
            {copy.logout}
          </Button>
        </div>
        {user.role === "guest" || !user.role ? (
          <div className="guest-settings-row guest-delete-row">
            <div className="guest-setting-meta">
              <strong>{t("account.delete_title")}</strong>
              <span>{t("account.delete_hint")}</span>
            </div>
            <Button variant="danger-outline" size="md" onClick={() => setDeleting(true)}>
              {t("account.delete_button")}
            </Button>
          </div>
        ) : null}
      </div>
      {deleting ? <DeleteAccountDialog user={user} onClose={() => setDeleting(false)} onDeleted={onLogout} /> : null}
    </div>
  );
}

function DeleteAccountDialog({ user, onClose, onDeleted }: { user: User; onClose: () => void; onDeleted: () => void }) {
  const { t } = useLocale();
  const toast = useToast();
  const titleId = useId();
  const noPassword = user.has_password === false;
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!noPassword && !password) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(password);
      toast.show({ message: t("account.delete_done") });
      onClose();
      onDeleted();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(
        code === "wrong_password"
          ? t("account.delete_wrong_password")
          : code === "role_not_allowed"
            ? t("account.delete_not_guest")
            : t("account.delete_error"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell open onClose={busy ? () => {} : onClose} size="sm" role="alertdialog" labelledBy={titleId} closeOnBackdrop={false}>
      <form onSubmit={(e) => void submit(e)} noValidate className="acc-dialog-form">
        <ModalHeader title={t("account.delete_confirm_title")} titleId={titleId} onClose={busy ? undefined : onClose} />
        <ModalBody>
          <div className="acc-edit">
            <p className="acc-hint">{t("account.delete_confirm_body")}</p>
            {!noPassword ? (
              <div className="field">
                <label htmlFor={`${titleId}-pw`}>{t("account.delete_password")}</label>
                <input
                  id={`${titleId}-pw`}
                  type="password"
                  autoComplete="current-password"
                  data-autofocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            ) : null}
            {error ? (
              <p className="acc-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="md" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="danger" size="md" loading={busy} disabled={!noPassword && !password}>
            {t("account.delete_submit")}
          </Button>
        </ModalFooter>
      </form>
    </ModalShell>
  );
}
