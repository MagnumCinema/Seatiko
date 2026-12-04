"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { useLocale, type MessageKey } from "@/components/locale-provider";
import {
  acceptStaffInvite,
  acceptStaffInviteById,
  ApiError,
  declineStaffInvite,
  declineStaffInviteById,
  fetchMe,
  fetchMyStaffInvites,
  getToken,
  logout,
  pickLocale,
  previewStaffInvite,
  registerByStaffInvite,
  requestStaffJoin,
  type StaffInvite,
  type User,
} from "@/lib/api";
import { apiErrorKey, apiErrorParams } from "@/lib/api-error-message";
import { intlLocale, VENUE_TIME_ZONE } from "@/lib/cabinet-bookings";
import { getSiteCopy } from "@/lib/site-copy";
import {
  deadLinkOf,
  forgetInvite,
  inviteRoleName,
  joinReturnPath,
  joinScreen,
  qrProblemOf,
  recallInvite,
  rememberInvite,
  signInPath,
  type DeadLink,
  type QrProblem,
} from "@/lib/staff-join";
import { usePageTitle } from "@/lib/use-document-title";
import "../../login/login.css";
import "./join.css";

// /staff/join (BACKEND_TASKS №15): the page an invitation email links to (?invite=), the list of
// one's open invitations (no link: the app notice leads here) and the shift QR (?qr=). Nobody joins a
// team without saying yes here; signing up from the link counts as the yes.

/** undefined while the session is being checked. */
type Me = User | null | undefined;

type Outcome = { kind: "joined" | "declined"; venue: string };

const PASSWORD_MAX = 72;

const DEAD: Record<DeadLink, { title: MessageKey; body: MessageKey }> = {
  not_found: { title: "staff_join.dead_not_found_title", body: "staff_join.dead_not_found" },
  expired: { title: "staff_join.dead_expired_title", body: "staff_join.dead_expired" },
  used: { title: "staff_join.dead_used_title", body: "staff_join.dead_used" },
  declined: { title: "staff_join.dead_declined_title", body: "staff_join.dead_declined" },
};

const QR_PROBLEM: Record<QrProblem, MessageKey> = {
  invalid: "staff_join.qr_invalid",
  expired: "staff_join.qr_expired",
  member: "staff_join.qr_member",
  inactive: "staff_join.qr_inactive",
};

function useSession(): [Me, (me: Me) => void] {
  const [me, setMe] = useState<Me>(undefined);
  useEffect(() => {
    let alive = true;
    if (!getToken()) {
      queueMicrotask(() => alive && setMe(null));
    } else {
      fetchMe()
        .then((u) => alive && setMe(u))
        .catch(() => alive && setMe(null));
    }
    return () => {
      alive = false;
    };
  }, []);
  return [me, setMe];
}

function JoinPage() {
  const params = useSearchParams();
  const qr = params.get("qr") ?? "";
  // Read once: the link's secret leaves the address bar and waits in this tab while the person signs in.
  const [link] = useState(() => {
    const fromUrl = params.get("invite") ?? "";
    const token = fromUrl || recallInvite();
    return { token, kept: token ? rememberInvite(token) : false };
  });
  const [me, setMe] = useSession();

  useEffect(() => {
    if (params.get("invite") && link.kept) window.history.replaceState(null, "", "/staff/join");
  }, [params, link.kept]);

  if (qr) return <QrJoin qr={qr} me={me} />;
  if (link.token) return <LinkJoin token={link.token} kept={link.kept} me={me} setMe={setMe} />;
  return <MyInvites me={me} />;
}

/** The card frame of every state. */
function Card({ title, lead, children, busy }: { title: string; lead?: React.ReactNode; children?: React.ReactNode; busy?: boolean }) {
  return (
    <div className="auth-card login-card sj-card" aria-busy={busy || undefined}>
      <div className="login-header">
        <h1>{title}</h1>
        {lead ? <p>{lead}</p> : null}
      </div>
      {children}
    </div>
  );
}

function Loading() {
  const { t } = useLocale();
  return (
    <div className="auth-card login-card login-card-loading" role="status">
      <span>{t("staff_join.checking")}</span>
    </div>
  );
}

/** Venue, role, who invited, the address and until when: what the person says yes or no to. */
function InviteFacts({ invite }: { invite: StaffInvite }) {
  const { t, locale } = useLocale();
  const presets = getSiteCopy(locale).cabinet.roles.presets as Record<string, string>;
  const until = useMemo(() => {
    if (!invite.expires_at || !Number.isFinite(Date.parse(invite.expires_at))) return "";
    return new Intl.DateTimeFormat(intlLocale(locale), { day: "numeric", month: "long", timeZone: VENUE_TIME_ZONE }).format(new Date(invite.expires_at));
  }, [invite.expires_at, locale]);
  return (
    <dl className="sj-facts">
      <div>
        <dt>{t("staff_join.venue")}</dt>
        <dd>{pickLocale(invite.venue_name, locale)}</dd>
      </div>
      <div>
        <dt>{t("staff_join.role")}</dt>
        <dd>
          <span className="sj-role" style={{ "--role-color": invite.role_color || "#64748b" } as React.CSSProperties}>
            {inviteRoleName(invite, presets)}
          </span>
        </dd>
      </div>
      {invite.invited_by_name ? (
        <div>
          <dt>{t("staff_join.inviter")}</dt>
          <dd>{invite.invited_by_name}</dd>
        </div>
      ) : null}
      <div>
        <dt>{t("staff_join.email")}</dt>
        <dd className="sj-email">{invite.email}</dd>
      </div>
      {until ? (
        <div>
          <dt>{t("staff_join.until")}</dt>
          <dd>{until}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function leadOf(invite: StaffInvite, t: ReturnType<typeof useLocale>["t"], locale: ReturnType<typeof useLocale>["locale"]) {
  const venue = pickLocale(invite.venue_name, locale);
  return invite.invited_by_name ? t("staff_join.lead", { inviter: invite.invited_by_name, venue }) : t("staff_join.lead_anon", { venue });
}

function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="auth-error" role="alert">
      <span>{text}</span>
    </div>
  );
}

/** What happened once the person answered: in the team, or declined. */
function Done({ outcome }: { outcome: Outcome }) {
  const { t } = useLocale();
  if (outcome.kind === "joined") {
    return (
      <Card title={t("staff_join.joined_title")} lead={t("staff_join.joined_body", { venue: outcome.venue })}>
        <Link href="/staff" className="btn btn--primary btn--md btn--block">
          {t("staff_join.open_panel")}
        </Link>
      </Card>
    );
  }
  return (
    <Card title={t("staff_join.declined_title")} lead={t("staff_join.declined_body", { venue: outcome.venue })}>
      <Link href="/" className="btn btn--secondary btn--md btn--block">
        {t("staff_join.to_home")}
      </Link>
    </Card>
  );
}

/** The link no longer works: why, and the way on. */
function DeadCard({ dead, me }: { dead: DeadLink; me: Me }) {
  const { t } = useLocale();
  const copy = DEAD[dead];
  return (
    <Card title={t(copy.title)} lead={t(copy.body)}>
      {dead === "used" ? (
        <Link href={me ? "/staff" : signInPath("/staff")} className="btn btn--primary btn--md btn--block">
          {me ? t("staff_join.open_panel") : t("staff_join.signin")}
        </Link>
      ) : (
        <Link href="/" className="btn btn--secondary btn--md btn--block">
          {t("staff_join.to_home")}
        </Link>
      )}
    </Card>
  );
}

function LinkJoin({ token, kept, me, setMe }: { token: string; kept: boolean; me: Me; setMe: (me: Me) => void }) {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [invite, setInvite] = useState<StaffInvite | null>(null);
  const [dead, setDead] = useState<DeadLink | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<"accept" | "decline" | "signup" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [accountFound, setAccountFound] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    previewStaffInvite(token)
      .then((inv) => setInvite(inv))
      .catch((err: unknown) => {
        const reason = deadLinkOf(err);
        if (reason) {
          setDead(reason);
          forgetInvite();
        } else setFailed(true);
      });
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const finish = (kind: Outcome["kind"]) => {
    forgetInvite();
    setOutcome({ kind, venue: invite ? pickLocale(invite.venue_name, locale) : "" });
  };

  /** A refusal of the answer: a dead link gets its own card, anything else a line under the buttons. */
  const refused = (err: unknown) => {
    const reason = deadLinkOf(err);
    if (reason) {
      forgetInvite();
      setDead(reason);
      return;
    }
    setError(t(apiErrorKey(err), apiErrorParams(err)));
  };

  async function answer(kind: "accept" | "decline") {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "accept") await acceptStaffInvite(token);
      else await declineStaffInvite(token);
      finish(kind === "accept" ? "joined" : "declined");
    } catch (err) {
      refused(err);
    } finally {
      setBusy(null);
    }
  }

  const returnPath = joinReturnPath(token, kept);

  if (outcome) return <Done outcome={outcome} />;
  if (dead) return <DeadCard dead={dead} me={me} />;
  if (failed) {
    return (
      <Card title={t("staff_join.title")} lead={t("staff_join.failed")}>
        <button type="button" className="btn btn--primary btn--md btn--block" onClick={load}>
          {t("staff_join.retry")}
        </button>
      </Card>
    );
  }
  if (!invite || me === undefined) return <Loading />;

  const screen = accountFound && !me ? { kind: "signin" as const } : joinScreen(invite, me);
  const declineLink = (
    <button type="button" className="btn btn--link btn--sm sj-decline-link" disabled={busy !== null} onClick={() => void answer("decline")}>
      {busy === "decline" ? t("staff_join.declining") : t("staff_join.decline_link")}
    </button>
  );

  return (
    <Card title={t("staff_join.title")} lead={leadOf(invite, t, locale)} busy={busy !== null}>
      <InviteFacts invite={invite} />

      {screen.kind === "confirm" ? (
        <>
          <p className="sj-note">{t("staff_join.consent")}</p>
          <ErrorLine text={error} />
          <div className="sj-actions">
            <button type="button" className="btn btn--primary btn--md" disabled={busy !== null} onClick={() => void answer("accept")}>
              {busy === "accept" ? t("staff_join.accepting") : t("staff_join.accept")}
            </button>
            <button type="button" className="btn btn--secondary btn--md" disabled={busy !== null} onClick={() => void answer("decline")}>
              {busy === "decline" ? t("staff_join.declining") : t("staff_join.decline")}
            </button>
          </div>
        </>
      ) : screen.kind === "signin" ? (
        <>
          <p className="sj-note">{accountFound ? t("staff_join.account_exists") : t("staff_join.signin_body", { email: invite.email })}</p>
          <ErrorLine text={error} />
          <Link href={signInPath(returnPath)} className="btn btn--primary btn--md btn--block">
            {t("staff_join.signin")}
          </Link>
          <div className="sj-secondary">{declineLink}</div>
        </>
      ) : screen.kind === "mismatch" ? (
        <>
          <p className="sj-note sj-warn">{t("staff_join.mismatch", { email: invite.email, me: screen.me })}</p>
          <button
            type="button"
            className="btn btn--primary btn--md btn--block"
            onClick={() => {
              logout();
              setMe(null);
              router.push(signInPath(returnPath));
            }}
          >
            {t("staff_join.switch_account")}
          </button>
        </>
      ) : (
        <SignUp
          invite={invite}
          token={token}
          busy={busy}
          setBusy={setBusy}
          onJoined={(user) => {
            setMe(user);
            finish("joined");
          }}
          onAccountExists={() => setAccountFound(true)}
          onRefused={refused}
          declineLink={declineLink}
          error={error}
          setError={setError}
        />
      )}
    </Card>
  );
}

/** No account with the invited address yet: signing up from the link joins the team. */
function SignUp({
  invite,
  token,
  busy,
  setBusy,
  onJoined,
  onAccountExists,
  onRefused,
  declineLink,
  error,
  setError,
}: {
  invite: StaffInvite;
  token: string;
  busy: string | null;
  setBusy: (b: "signup" | null) => void;
  onJoined: (user: User) => void;
  onAccountExists: () => void;
  onRefused: (err: unknown) => void;
  declineLink: React.ReactNode;
  error: string | null;
  setError: (e: string | null) => void;
}) {
  const { t, locale } = useLocale();
  const [firstName, setFirstName] = useState(() => invite.name?.split(/\s+/)[0] ?? "");
  const [lastName, setLastName] = useState(() => invite.name?.split(/\s+/).slice(1).join(" ") ?? "");
  const [password, setPassword] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!firstName.trim()) return setError(t("staff_join.first_name_required"));
    if (password.length < 6) return setError(t("staff_join.password_short"));
    setBusy("signup");
    setError(null);
    try {
      const res = await registerByStaffInvite({ token, first_name: firstName.trim(), last_name: lastName.trim(), password, locale });
      onJoined(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.code === "account_exists") onAccountExists();
      else if (err instanceof ApiError && err.code === "first_name_required") setError(t("staff_join.first_name_required"));
      else if (err instanceof ApiError && err.code === "password_too_short") setError(t("staff_join.password_short"));
      else onRefused(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <form className="auth-form sj-form" onSubmit={submit} noValidate>
      <p className="sj-note">{t("staff_join.signup_body", { email: invite.email })}</p>
      <div className="sj-name-row">
        <div className="field">
          <label htmlFor="sj-first">{t("staff_join.first_name")}</label>
          <input id="sj-first" autoComplete="given-name" maxLength={80} value={firstName} onChange={(e) => setFirstName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="sj-last">{t("staff_join.last_name")}</label>
          <input id="sj-last" autoComplete="family-name" maxLength={80} value={lastName} onChange={(e) => setLastName(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="sj-password">{t("staff_join.password")}</label>
        <input
          id="sj-password"
          type="password"
          autoComplete="new-password"
          maxLength={PASSWORD_MAX}
          value={password}
          aria-describedby="sj-password-hint"
          onChange={(e) => setPassword(e.target.value)}
        />
        <small id="sj-password-hint" className="sj-hint">
          {t("staff_join.password_hint")}
        </small>
      </div>
      {/* The address is the invited one: the browser's password manager keeps it with the password. */}
      <input type="email" name="email" autoComplete="username" value={invite.email} readOnly hidden />
      <ErrorLine text={error} />
      <button type="submit" className="btn btn--primary btn--md btn--block" disabled={busy !== null}>
        {busy === "signup" ? t("staff_join.signing_up") : t("staff_join.signup")}
      </button>
      <div className="sj-secondary">{declineLink}</div>
    </form>
  );
}

/** No link: the signed-in person's open invitations (the app notice leads here). */
function MyInvites({ me }: { me: Me }) {
  const { t, locale } = useLocale();
  const [invites, setInvites] = useState<StaffInvite[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    fetchMyStaffInvites()
      .then(setInvites)
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    if (!me) return;
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [me, load]);

  async function answer(invite: StaffInvite, kind: "accept" | "decline") {
    setBusy(`${kind}:${invite.id}`);
    setError(null);
    try {
      if (kind === "accept") await acceptStaffInviteById(invite.id);
      else await declineStaffInviteById(invite.id);
      setOutcome({ kind: kind === "accept" ? "joined" : "declined", venue: pickLocale(invite.venue_name, locale) });
    } catch (err) {
      const reason = deadLinkOf(err);
      if (reason) setInvites((list) => (list ?? []).filter((i) => i.id !== invite.id));
      setError({ id: invite.id, text: reason ? t(DEAD[reason].title) : t(apiErrorKey(err), apiErrorParams(err)) });
    } finally {
      setBusy(null);
    }
  }

  if (outcome) return <Done outcome={outcome} />;
  if (me === undefined) return <Loading />;
  if (me === null) {
    return (
      <Card title={t("staff_join.title")} lead={t("staff_join.no_link")}>
        <Link href={signInPath("/staff/join")} className="btn btn--primary btn--md btn--block">
          {t("staff_join.signin")}
        </Link>
      </Card>
    );
  }
  if (failed) {
    return (
      <Card title={t("staff_join.list_title")} lead={t("staff_join.failed")}>
        <button type="button" className="btn btn--primary btn--md btn--block" onClick={load}>
          {t("staff_join.retry")}
        </button>
      </Card>
    );
  }
  if (!invites) return <Loading />;
  if (!invites.length) {
    return (
      <Card title={t("staff_join.list_title")} lead={error?.text ?? t("staff_join.list_empty")}>
        <Link href="/" className="btn btn--secondary btn--md btn--block">
          {t("staff_join.to_home")}
        </Link>
      </Card>
    );
  }
  return (
    <Card title={t("staff_join.list_title")} lead={t("staff_join.consent")} busy={busy !== null}>
      <ul className="sj-list">
        {invites.map((invite) => (
          <li key={invite.id}>
            <p className="sj-list-lead">{leadOf(invite, t, locale)}</p>
            <InviteFacts invite={invite} />
            <ErrorLine text={error?.id === invite.id ? error.text : null} />
            <div className="sj-actions">
              <button type="button" className="btn btn--primary btn--md" disabled={busy !== null} onClick={() => void answer(invite, "accept")}>
                {busy === `accept:${invite.id}` ? t("staff_join.accepting") : t("staff_join.accept")}
              </button>
              <button type="button" className="btn btn--secondary btn--md" disabled={busy !== null} onClick={() => void answer(invite, "decline")}>
                {busy === `decline:${invite.id}` ? t("staff_join.declining") : t("staff_join.decline")}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The shift QR: a request the owner approves. */
function QrJoin({ qr, me }: { qr: string; me: Me }) {
  const { t } = useLocale();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<QrProblem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const here = `/staff/join?qr=${encodeURIComponent(qr)}`;

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const staff = await requestStaffJoin(qr, name.trim() || undefined);
      if (staff.status === "ACTIVE") setProblem("member");
      else setSent(true);
    } catch (err) {
      const p = qrProblemOf(err);
      if (p) setProblem(p);
      else setError(t(apiErrorKey(err), apiErrorParams(err)));
    } finally {
      setBusy(false);
    }
  }

  if (me === undefined) return <Loading />;
  if (sent) {
    return (
      <Card title={t("staff_join.qr_sent_title")} lead={t("staff_join.qr_sent")}>
        <Link href="/" className="btn btn--secondary btn--md btn--block">
          {t("staff_join.to_home")}
        </Link>
      </Card>
    );
  }
  if (problem) {
    return (
      <Card title={t("staff_join.qr_title")} lead={t(QR_PROBLEM[problem])}>
        <Link href={problem === "member" ? "/staff" : "/"} className="btn btn--secondary btn--md btn--block">
          {problem === "member" ? t("staff_join.open_panel") : t("staff_join.to_home")}
        </Link>
      </Card>
    );
  }
  if (!me) {
    return (
      <Card title={t("staff_join.qr_title")} lead={t("staff_join.qr_signin")}>
        <Link href={signInPath(here)} className="btn btn--primary btn--md btn--block">
          {t("staff_join.signin")}
        </Link>
      </Card>
    );
  }
  return (
    <Card title={t("staff_join.qr_title")} lead={t("staff_join.qr_body")} busy={busy}>
      <form className="auth-form sj-form" onSubmit={send} noValidate>
        <div className="field">
          <label htmlFor="sj-qr-name">{t("staff_join.qr_name")}</label>
          <input
            id="sj-qr-name"
            autoComplete="name"
            maxLength={120}
            value={name}
            placeholder={[me.first_name, me.last_name].filter(Boolean).join(" ")}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <ErrorLine text={error} />
        <button type="submit" className="btn btn--primary btn--md btn--block" disabled={busy}>
          {busy ? t("staff_join.qr_sending") : t("staff_join.qr_send")}
        </button>
      </form>
    </Card>
  );
}

export default function StaffJoinPage() {
  usePageTitle("staffJoin");
  return (
    <div className="auth-page login-page">
      <SiteHeader />
      <main className="login-shell">
        <Suspense fallback={null}>
          <JoinPage />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}
