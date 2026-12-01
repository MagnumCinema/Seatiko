"use client";

import { useEffect, useId, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { ApiError, getToken, listMySupportRequests, sendSupportRequest, type SupportRequest, type SupportTopic } from "@/lib/api";
import { getSiteCopy } from "@/lib/site-copy";

const TOPICS: SupportTopic[] = ["BOOKING", "COMPLAINT", "VENUE", "ACCOUNT", "OTHER"];
const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

export type SupportContext = { topic?: SupportTopic; venueId?: string; reservationId?: string; venueName?: string };

/**
 * The support form (TWENTY_PLAN T4) instead of mailto links: the request goes to the team's CRM, the
 * answer comes by e-mail, and a signed-in person sees the status under "Мои обращения".
 */
export function SupportForm({ context = {} }: { context?: SupportContext }) {
  const { locale } = useLocale();
  const t = getSiteCopy(locale).support;
  const ids = useId();
  const [signedIn, setSignedIn] = useState(false);
  const [topic, setTopic] = useState<SupportTopic>(context.topic ?? "OTHER");
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<SupportRequest | null>(null);
  const [mine, setMine] = useState<SupportRequest[]>([]);

  useEffect(() => {
    if (!getToken()) return;
    let alive = true;
    queueMicrotask(() => alive && setSignedIn(true));
    listMySupportRequests()
      .then((list) => alive && setMine(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sent]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const created = await sendSupportRequest({
        topic,
        message: message.trim(),
        venue_id: context.venueId,
        reservation_id: context.reservationId,
        page_url: typeof window !== "undefined" ? window.location.pathname + window.location.search : undefined,
        locale,
        email: email.trim(),
        name: name.trim(),
      });
      setSent(created);
      setMessage("");
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setError((t.errors as Record<string, string>)[code] ?? t.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  const dateFormat = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="support">
      <header className="support-head">
        <h1>{t.title}</h1>
        <p>{t.lead}</p>
        {context.venueName && context.reservationId ? <p className="support-context">{fill(t.aboutBooking, { venue: context.venueName })}</p> : null}
      </header>

      {sent ? (
        <div className="support-sent" role="status">
          <p>{fill(t.sent, { email: sent.email })}</p>
          <button type="button" className="btn btn--ghost btn--md" onClick={() => setSent(null)}>
            {t.another}
          </button>
        </div>
      ) : (
        <form className="support-form" onSubmit={submit} noValidate>
          <div className="guest-modal-field">
            <label htmlFor={`${ids}-topic`}>{t.topic}</label>
            <select id={`${ids}-topic`} value={topic} onChange={(e) => setTopic(e.target.value as SupportTopic)} disabled={busy}>
              {TOPICS.map((value) => (
                <option key={value} value={value}>
                  {t.topics[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="guest-modal-field">
            <label htmlFor={`${ids}-message`}>
              {t.message} <span className="req">*</span>
            </label>
            <textarea id={`${ids}-message`} value={message} onChange={(e) => setMessage(e.target.value)} rows={6} maxLength={4000} placeholder={t.messageHint} disabled={busy} required />
          </div>
          {!signedIn && (
            <div className="support-row">
              <div className="guest-modal-field">
                <label htmlFor={`${ids}-email`}>
                  {t.email} <span className="req">*</span>
                </label>
                <input id={`${ids}-email`} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} required />
              </div>
              <div className="guest-modal-field">
                <label htmlFor={`${ids}-name`}>{t.name}</label>
                <input id={`${ids}-name`} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
              </div>
            </div>
          )}
          {error ? (
            <p className="support-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn btn--primary btn--md" disabled={busy || message.trim().length < 10 || (!signedIn && !email.trim())}>
            {busy ? t.sending : t.send}
          </button>
        </form>
      )}

      {signedIn && (
        <section className="support-mine" aria-labelledby={`${ids}-mine`}>
          <h2 id={`${ids}-mine`}>{t.mine}</h2>
          {mine.length ? (
            <ul>
              {mine.map((r) => (
                <li key={r.id}>
                  <div className="support-mine-top">
                    <span>{t.topics[r.topic]}</span>
                    <span className={`support-status support-status--${r.status.toLowerCase()}`}>{t.statuses[r.status]}</span>
                  </div>
                  <p>{r.message}</p>
                  <time dateTime={r.created_at}>{dateFormat.format(new Date(r.created_at))}</time>
                </li>
              ))}
            </ul>
          ) : (
            <p className="support-empty">{t.mineEmpty}</p>
          )}
        </section>
      )}
    </div>
  );
}
