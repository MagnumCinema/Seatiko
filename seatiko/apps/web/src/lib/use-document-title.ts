"use client";

import { useEffect } from "react";
import { useLocale } from "@/components/locale-provider";
import { documentTitle, type PageId } from "@/lib/page-titles";

/**
 * Keeps the tab title at `title` while the page is mounted (null = leave the server title).
 * Next.js may (re)insert its own <title> after the page commits, e.g. streamed metadata, so the
 * title is re-applied whenever <head> changes.
 */
export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return;
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);
}

/** Tab title of a static page in the current language. */
export function usePageTitle(page: PageId | "home") {
  const { locale } = useLocale();
  useDocumentTitle(documentTitle(locale, page));
}
