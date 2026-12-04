import type { Locale } from "@/components/locale-provider";

/**
 * Browser tab titles. The server renders the Russian one (the site's default language, see
 * app/layout.tsx `title.template`); pages re-apply the title in the visitor's language on the client
 * with `useDocumentTitle` (the language lives in localStorage, the server can't see it).
 */

export const BRAND = "Seatiko";
export const TITLE_TEMPLATE = `%s · ${BRAND}`;

export type PageId =
  | "venues"
  | "venue"
  | "discover"
  | "book"
  | "business"
  | "login"
  | "register"
  | "account"
  | "cabinet"
  | "staff"
  | "admin"
  | "support"
  | "googleAuth"
  | "resetPassword"
  | "verifyEmail"
  | "staffJoin";

type PageCopy = Record<PageId, string> & {
  /** Full title of the home page (no template). */
  home: string;
  /** "{venue}" is replaced with the venue name. */
  venueMenu: string;
  description: string;
};

export const PAGE_TITLES: Record<Locale, PageCopy> = {
  ru: {
    home: "Seatiko — бронирование столиков в Бельцах",
    description: "Свободные столы в реальном времени, живой план зала и онлайн-бронь в ресторанах Бельц.",
    venues: "Каталог",
    venue: "Заведение",
    venueMenu: "{venue}: меню",
    discover: "Подбор",
    book: "Быстрая бронь",
    business: "Для ресторанов",
    login: "Вход",
    register: "Подключить ресторан",
    account: "Профиль",
    cabinet: "Кабинет владельца",
    staff: "Панель персонала",
    admin: "Админка",
    support: "Поддержка",
    googleAuth: "Вход через Google",
    resetPassword: "Восстановление пароля",
    verifyEmail: "Подтверждение почты",
    staffJoin: "Приглашение в команду",
  },
  en: {
    home: "Seatiko — table booking in Bălți",
    description: "Free tables in real time, live floor plans and online table booking in Bălți restaurants.",
    venues: "Catalog",
    venue: "Venue",
    venueMenu: "{venue}: menu",
    discover: "Discover",
    book: "Quick booking",
    business: "For restaurants",
    login: "Log in",
    register: "Connect a restaurant",
    account: "Account",
    cabinet: "Owner workspace",
    staff: "Staff panel",
    admin: "Admin",
    support: "Support",
    googleAuth: "Google sign-in",
    resetPassword: "Reset password",
    verifyEmail: "Email confirmation",
    staffJoin: "Team invitation",
  },
  ro: {
    home: "Seatiko — rezervări de mese în Bălți",
    description: "Mese libere în timp real, planul sălii și rezervări online în restaurantele din Bălți.",
    venues: "Catalog",
    venue: "Local",
    venueMenu: "{venue}: meniu",
    discover: "Descoperă",
    book: "Rezervare rapidă",
    business: "Pentru restaurante",
    login: "Autentificare",
    register: "Conectează restaurantul",
    account: "Profil",
    cabinet: "Cabinetul proprietarului",
    staff: "Panoul personalului",
    admin: "Admin",
    support: "Asistență",
    googleAuth: "Autentificare Google",
    resetPassword: "Resetarea parolei",
    verifyEmail: "Confirmarea e-mailului",
    staffJoin: "Invitație în echipă",
  },
};

/** Full tab title: "<Page> · Seatiko", or the home title. */
export function documentTitle(locale: Locale, page: PageId | "home"): string {
  const copy = PAGE_TITLES[locale];
  return page === "home" ? copy.home : withBrand(copy[page]);
}

export function venueDocumentTitle(venueName: string): string {
  return withBrand(venueName.trim() || PAGE_TITLES.ru.venue);
}

export function venueMenuDocumentTitle(locale: Locale, venueName: string): string {
  return withBrand(PAGE_TITLES[locale].venueMenu.split("{venue}").join(venueName.trim()));
}

export function withBrand(title: string): string {
  return TITLE_TEMPLATE.replace("%s", title);
}
