"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CabinetConfirmDialog } from "@/components/cabinet-confirm-dialog";
import { useLocale } from "@/components/locale-provider";
import { answerOwnershipTransfer, getToken, listMyOwnershipTransfers, pickLocale, type OwnershipTransfer } from "@/lib/api";
import { getSiteCopy } from "@/lib/site-copy";

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

/**
 * Offers of venues to the signed-in account (BACKEND_TASKS №21), on top of the profile page: accepting
 * makes them the owner and opens the cabinet.
 */
export function OwnershipOffers({ onToast }: { onToast: (text: string) => void }) {
  const router = useRouter();
  const { locale } = useLocale();
  const site = getSiteCopy(locale);
  const t = site.ownership;
  const roleNames = site.cabinet.roles.presets as Record<string, string>;
  const [offers, setOffers] = useState<OwnershipTransfer[]>([]);
  const [accepting, setAccepting] = useState<OwnershipTransfer | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!getToken()) return;
    let alive = true;
    listMyOwnershipTransfers()
      .then((list) => {
        if (alive) setOffers(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!offers.length) return null;

  const venue = (offer: OwnershipTransfer) => pickLocale(offer.application_name, locale) || pickLocale(offer.application_name, "ru");
  const keepText = (offer: OwnershipTransfer) =>
    offer.keep_role === "co_owner"
      ? t.inKeepCoOwner
      : offer.keep_role
        ? fill(t.inKeepRole, { role: roleNames[offer.keep_role] ?? offer.keep_role })
        : t.inKeepLeave;

  async function answer(offer: OwnershipTransfer, choice: "accept" | "decline") {
    if (busy) return;
    setBusy(true);
    try {
      await answerOwnershipTransfer(offer.id, choice);
      setOffers((current) => current.filter((item) => item.id !== offer.id));
      if (choice === "accept") {
        onToast(t.acceptDone);
        // The account is an owner now: the cabinet reads the new role when it opens.
        router.push("/cabinet");
        return;
      }
      onToast(t.declineDone);
    } catch {
      onToast(t.answerFailed);
    } finally {
      setBusy(false);
      setAccepting(null);
    }
  }

  return (
    <section className="ownership-offers" id="ownership" aria-label={t.inTitle}>
      {offers.map((offer) => (
        <article key={offer.id} className="ownership-offer">
          <div>
            <strong>{t.inTitle}</strong>
            <p>{fill(t.inText, { from: `${offer.from.name} (${offer.from.email})`, venue: venue(offer) })}</p>
            <p className="ownership-offer-note">{keepText(offer)}</p>
          </div>
          <div className="ownership-offer-actions">
            <button type="button" className="btn btn--ghost btn--md" disabled={busy} onClick={() => void answer(offer, "decline")}>
              {t.decline}
            </button>
            <button type="button" className="btn btn--primary btn--md" disabled={busy} onClick={() => setAccepting(offer)}>
              {t.accept}
            </button>
          </div>
        </article>
      ))}
      <CabinetConfirmDialog
        open={accepting !== null}
        title={accepting ? fill(t.acceptTitle, { venue: venue(accepting) }) : ""}
        text={t.acceptText}
        confirmLabel={t.accept}
        cancelLabel={t.cancel}
        busy={busy}
        onConfirm={() => accepting && void answer(accepting, "accept")}
        onCancel={() => setAccepting(null)}
      />
    </section>
  );
}
