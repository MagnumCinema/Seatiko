"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SupportForm, type SupportContext } from "@/components/support-form";
import type { SupportTopic } from "@/lib/api";
import { usePageTitle } from "@/lib/use-document-title";

const TOPICS = new Set(["BOOKING", "COMPLAINT", "VENUE", "ACCOUNT", "OTHER"]);

/** /support?topic=VENUE&venue=…&reservation=…&name=… — links from the cabinet, a booking or the footer. */
function SupportPageBody() {
  const params = useSearchParams();
  const topic = params.get("topic") ?? "";
  const context: SupportContext = {
    topic: TOPICS.has(topic) ? (topic as SupportTopic) : undefined,
    venueId: params.get("venue") ?? undefined,
    reservationId: params.get("reservation") ?? undefined,
    venueName: params.get("name") ?? undefined,
  };
  return <SupportForm context={context} />;
}

export default function SupportPage() {
  usePageTitle("support");
  return (
    <div className="account-page">
      <SiteHeader />
      <main className="account-main">
        <Suspense fallback={null}>
          <SupportPageBody />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}
