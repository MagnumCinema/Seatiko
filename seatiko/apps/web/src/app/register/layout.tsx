import type { Metadata } from "next";
import { PAGE_TITLES } from "@/lib/page-titles";

export const metadata: Metadata = {
  title: PAGE_TITLES.ru.register,
  description:
    "Подключите ресторан к Seatiko: аккаунт владельца, профиль заведения и проверка платформой.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
