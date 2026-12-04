// Screenshots for /account leave-review (№61). Mocks me + reservations.
// PLAYWRIGHT_DIR=/tmp/pw E2E_BASE_URL=http://localhost:3000 node e2e/account-review-shots.e2e.mjs [out-dir]
import { mkdirSync } from "node:fs";
import path from "node:path";
import { BASE, launch, newPage, runSteps } from "./lib.mjs";

const SHOTS = process.argv[2] || path.resolve("../../docs/screenshots");
mkdirSync(SHOTS, { recursive: true });

const past = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
const user = {
  id: "user-shot",
  email: "guest@seatiko.local",
  first_name: "Анна",
  last_name: "Гость",
  display_name: "Анна Гость",
  role: "guest",
  locale: "ru",
};

const reviewable = {
  id: "res-reviewable",
  user_id: user.id,
  venue_id: "venue-1",
  table_id: "t1",
  guests: 2,
  reserved_for: past,
  duration_min: 90,
  status: "CHECKED_IN",
  created_at: past,
  venue_name: { ru: "La Plăcinte", en: "La Plăcinte", ro: "La Plăcinte" },
  table_number: 4,
};

const reviewed = {
  ...reviewable,
  id: "res-reviewed",
  review: {
    id: "rev-1",
    venue_id: "venue-1",
    rating: 5,
    text: "Всё понравилось, вернёмся!",
    lang: "ru",
    published_at: past,
    verified_visit: true,
    source: "seatiko",
  },
};

async function mockAccount(page, reservations) {
  await page.route(/\/api\/v1\//, async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (url.includes("/api/v1/me") && method === "GET" && !/\/me\//.test(new URL(url).pathname.replace(/\/$/, ""))) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user }) });
    }
    if (url.includes("/api/v1/me/") && method === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ favorites: [], offers: [], identities: [] }) });
    }
    if (url.includes("/api/v1/reservations") && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ reservations }),
      });
    }
    if (url.includes("/event-inquiries")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ inquiries: [] }) });
    }
    if (url.includes("/api/v1/venues") && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          venues: [
            {
              id: "venue-1",
              name: { ru: "La Plăcinte", en: "La Plăcinte", ro: "La Plăcinte" },
              city_id: "city-balti",
            },
          ],
        }),
      });
    }
    if (url.includes("/api/v1/cities")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ cities: [] }) });
    }
    if (url.includes("/favorites")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ favorites: [] }) });
    }
    if (url.includes("/ownership") || url.includes("/offers")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ offers: [] }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
}

async function openHistory(page) {
  await page.goto(`${BASE}/account`, { waitUntil: "networkidle" });
  await page.locator(".guest-bookings-panel").first().waitFor({ timeout: 20_000 });
  await page.locator(".acc-skeleton").first().waitFor({ state: "detached", timeout: 15_000 }).catch(() => {});
  const history = page.locator(".guest-booking-subtab").nth(1);
  await history.click();
  await page.locator(".acc-booking.is-history").first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(400);
}

const browser = await launch();
const ok = await runSteps([
  [
    "desktop leave-review button",
    async () => {
      const page = await newPage(browser, { locale: "ru", theme: "light", token: "shot-token", width: 1440, height: 900 });
      await mockAccount(page, [reviewable]);
      await openHistory(page);
      await page.locator("text=Оставить отзыв").first().waitFor();
      await page.screenshot({ path: path.join(SHOTS, "account-review-leave-1440-ru-light.png"), fullPage: false });
      await page.close();
    },
  ],
  [
    "desktop review dialog",
    async () => {
      const page = await newPage(browser, { locale: "ru", theme: "dark", token: "shot-token", width: 1440, height: 900 });
      await mockAccount(page, [reviewable]);
      await openHistory(page);
      await page.locator("text=Оставить отзыв").first().click();
      await page.locator(".acc-star-row").first().waitFor();
      await page.locator('.acc-star[aria-label*="4"]').click();
      await page.locator(".acc-review-text").fill("Отличный вечер");
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(SHOTS, "account-review-dialog-1440-ru-dark.png"), fullPage: false });
      await page.close();
    },
  ],
  [
    "phone leave-review",
    async () => {
      const page = await newPage(browser, { locale: "en", theme: "light", token: "shot-token", width: 390, height: 844 });
      await mockAccount(page, [reviewable]);
      await openHistory(page);
      await page.locator("text=Leave a review").first().waitFor();
      await page.screenshot({ path: path.join(SHOTS, "account-review-leave-360-en.png"), fullPage: false });
      await page.close();
    },
  ],
  [
    "phone after review",
    async () => {
      const page = await newPage(browser, { locale: "ro", theme: "light", token: "shot-token", width: 390, height: 844 });
      await mockAccount(page, [reviewed]);
      await openHistory(page);
      await page.locator(".acc-review-card").first().waitFor();
      await page.screenshot({ path: path.join(SHOTS, "account-review-shown-360-ro.png"), fullPage: false });
      await page.close();
    },
  ],
]);

await browser.close();
process.exit(ok ? 0 : 1);
