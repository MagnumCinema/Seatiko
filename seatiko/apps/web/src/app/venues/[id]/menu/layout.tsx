import type { Metadata } from "next";
import { PAGE_TITLES, withBrand } from "@/lib/page-titles";
import { fetchVenueMeta } from "@/lib/venue-metadata";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const venue = await fetchVenueMeta(id);
  const name = venue?.name.ru ?? PAGE_TITLES.ru.venue;
  return { title: { absolute: withBrand(PAGE_TITLES.ru.venueMenu.split("{venue}").join(name)) } };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
