import type { Metadata } from "next";
import { PAGE_TITLES } from "@/lib/page-titles";

export const metadata: Metadata = {
  title: PAGE_TITLES.ru.book,
  description:
    "Быстрая бронь: свободные столы в ресторанах Бельц на нужное время и число гостей.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
