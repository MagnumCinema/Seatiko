import type { Metadata } from "next";
import { PAGE_TITLES } from "@/lib/page-titles";

export const metadata: Metadata = {
  title: PAGE_TITLES.ru.venues,
  description:
    "Каталог ресторанов, кафе и баров Бельц: свободные столы сейчас, кухня, средний чек и онлайн-бронь.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
