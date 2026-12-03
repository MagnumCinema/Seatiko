import { useLocale } from "@/components/locale-provider";
import { getSiteCopy } from "@/lib/site-copy";

export function StatusBadge({ status }: { status: string }) {
  const { locale } = useLocale();
  const labels = getSiteCopy(locale).admin.statuses as Record<string, string>;
  const key = String(status);
  const label = labels[key] ?? key;
  return (
    <span className={`status-badge status-${key.toLowerCase()}`}>
      {label}
    </span>
  );
}
