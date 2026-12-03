import type { Metadata } from "next";
import { PAGE_TITLES, withBrand } from "@/lib/page-titles";
import { fetchVenueMeta } from "@/lib/venue-metadata";

// `absolute`: the parent /venues layout sets a plain title, which ends the root title template.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const venue = await fetchVenueMeta(id);
  if (!venue) return { title: { absolute: withBrand(PAGE_TITLES.ru.venue) } };
  // og:title / og:description follow these; setting `openGraph` here would drop the root OG image.
  return {
    title: { absolute: withBrand(venue.name.ru) },
    description: venue.description.ru.trim() || PAGE_TITLES.ru.description,
  };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
