import type { Metadata } from "next";
import { PAGE_TITLES } from "@/lib/page-titles";

export const metadata: Metadata = {
  title: PAGE_TITLES.ru.business,
  description:
    "Seatiko для ресторанов: живой план зала, онлайн-брони, команда и смены в одном кабинете.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
