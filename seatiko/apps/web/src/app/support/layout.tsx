import type { Metadata } from "next";
import { PAGE_TITLES } from "@/lib/page-titles";

export const metadata: Metadata = {
  title: PAGE_TITLES.ru.support,
  description:
    "Напишите в поддержку Seatiko: вопрос по брони, жалоба или заведение.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
