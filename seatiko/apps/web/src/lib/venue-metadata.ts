import type { LocalizedString } from "@/lib/api";

/** Where server code reaches the API: the same target as the /api rewrite in next.config.ts. */
function serverApiBase(): string {
  const internal = process.env.API_INTERNAL_URL?.trim();
  if (internal) return internal.replace(/\/+$/, "");
  const pub = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (pub && /^https?:\/\//.test(pub)) return pub.replace(/\/+$/, "");
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:80";
}

export type VenueMeta = { name: LocalizedString; description: LocalizedString };

/** Venue name and description for <head>; null when the API is slow or the venue is missing. */
export async function fetchVenueMeta(id: string): Promise<VenueMeta | null> {
  try {
    const response = await fetch(`${serverApiBase()}/api/v1/venues/${encodeURIComponent(id)}`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { venue?: Partial<VenueMeta> };
    if (!data.venue?.name?.ru) return null;
    return {
      name: data.venue.name,
      description: data.venue.description ?? { ru: "", en: "", ro: "" },
    };
  } catch {
    return null;
  }
}
