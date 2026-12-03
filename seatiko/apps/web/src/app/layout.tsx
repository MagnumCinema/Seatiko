import type { Metadata, Viewport } from "next";
import { Inter, Manrope, Fraunces } from "next/font/google";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import "./premium.css";
import "./buttons.css";
import "./modals.css";
import "./venue-floor.css";
import { CurrencyProvider } from "@/components/currency-provider";
import { LocaleProvider } from "@/components/locale-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { ToastProvider } from "@/components/ui/toast-provider";
import { BRAND, PAGE_TITLES, TITLE_TEMPLATE } from "@/lib/page-titles";

const sans = Manrope({
  variable: "--font-sans",
  subsets: ["latin", "cyrillic"],
});

const display = Fraunces({
  variable: "--font-display",
  subsets: ["latin"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "cyrillic"],
});

/** Absolute site URL for Open Graph links: explicit, else the Vercel production domain. */
function siteUrl(): URL | undefined {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return new URL(explicit);
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return vercel ? new URL(`https://${vercel}`) : undefined;
}

// Russian by default; pages switch the tab title to the visitor's language (lib/use-document-title.ts).
// Icons and the Open Graph image come from app/icon.svg, favicon.ico, apple-icon.png, opengraph-image.jpg.
export const metadata: Metadata = {
  metadataBase: siteUrl(),
  applicationName: BRAND,
  title: { default: PAGE_TITLES.ru.home, template: TITLE_TEMPLATE },
  description: PAGE_TITLES.ru.description,
  manifest: "/site.webmanifest",
  openGraph: {
    type: "website",
    siteName: BRAND,
    locale: "ru_RU",
    alternateLocale: ["en_US", "ro_RO"],
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0f1410",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="ru"
      className={`${sans.variable} ${display.variable} ${inter.variable} h-full`}
      data-theme="dark"
    >
      <body className="min-h-full flex flex-col antialiased site-body">
        <LocaleProvider>
          <CurrencyProvider>
            <ThemeProvider>
              <ToastProvider>{children}</ToastProvider>
            </ThemeProvider>
          </CurrencyProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
