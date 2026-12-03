"use client";

import { Suspense } from "react";
import { DiscoverWizard } from "@/components/discover/discover-wizard";
import { usePageTitle } from "@/lib/use-document-title";

export default function DiscoverPage() {
  usePageTitle("discover");
  return (
    <Suspense fallback={null}>
      <DiscoverWizard />
    </Suspense>
  );
}
