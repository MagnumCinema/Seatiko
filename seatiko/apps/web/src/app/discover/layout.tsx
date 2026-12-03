import type { Metadata } from "next";
import { PAGE_TITLES } from "@/lib/page-titles";

export const metadata: Metadata = {
  title: PAGE_TITLES.ru.discover,
  description:
    "Подбор заведения в Бельцах по поводу, компании, бюджету и кухне.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
