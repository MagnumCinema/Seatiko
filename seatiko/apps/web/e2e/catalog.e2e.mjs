// /venues catalog: favorites (guest and account), a venue without tables, currency, combined
// filters and the remembered grid/list view, against a running site + API.
// PLAYWRIGHT_DIR=/path/with/playwright E2E_BASE_URL=http://localhost:3000 node e2e/catalog.e2e.mjs [screens-dir]
import { mkdirSync } from "node:fs";
import path from "node:path";
import { BASE, api, assert, launch, messages, newPage, registerGuest, runSteps } from "./lib.mjs";

const ru = messages.ru;
const NO_TABLES = process.env.E2E_VENUE_EMPTY || "venue-9";
const BOOKABLE = process.env.E2E_VENUE || "venue-12";
const SHOTS = process.argv[2] || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await launch();

async function openCatalog(page, query = "") {
  await page.goto(`${BASE}/venues${query}`, { waitUntil: "domcontentloaded" });
  await page.locator(".catalog-card").first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(300);
}

const card = (page, id) => page.locator(`.catalog-card[data-venue-id="${id}"]`);

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

const ok = await runSteps([
  [
    "guest favorites stay in this browser, removal toast has Undo",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      const heart = card(page, BOOKABLE).locator(".catalog-card-fav-btn");
      await heart.click();
      assert((await heart.getAttribute("aria-pressed")) === "true", "heart on");
      await page.locator(".toast-region .toast").first().waitFor();
      const stored = await page.evaluate(() => localStorage.getItem("fa-guest-prefs:guest-local"));
      assert(stored && stored.includes(BOOKABLE), "saved in the browser list");
      await page.reload({ waitUntil: "domcontentloaded" });
      await card(page, BOOKABLE).waitFor();
      await page.waitForTimeout(300);
      assert((await heart.getAttribute("aria-pressed")) === "true", "still on after reload");
      await heart.click();
      assert((await heart.getAttribute("aria-pressed")) === "false", "heart off");
      const undo = page.locator(".toast .toast-action", { hasText: ru["booking.undo"] });
      await undo.waitFor();
      await shot(page, "favorite-removed-toast-desktop");
      await undo.click();
      assert((await heart.getAttribute("aria-pressed")) === "true", "Undo brings it back");
      const after = await page.evaluate(() => localStorage.getItem("fa-guest-prefs:guest-local"));
      assert(after.includes(BOOKABLE), "Undo restores the browser list");
      assert(page.errors.length === 0, page.errors.join("; "));
      await page.context().close();
    },
  ],
  [
    "signed-in favorites are saved on the account (PATCH /me), toggle on and off",
    async () => {
      const guest = await registerGuest("catalog-fav");
      const page = await newPage(browser, { token: guest.token });
      await openCatalog(page);
      const heart = card(page, BOOKABLE).locator(".catalog-card-fav-btn");
      const other = card(page, "venue-1").locator(".catalog-card-fav-btn");
      // Two quick taps on different cards: both must land on the account.
      await heart.click();
      await other.click();
      await page.waitForTimeout(1200);
      let me = (await api("/api/v1/me", { token: guest.token })).user;
      assert(me.favorite_venues?.includes(BOOKABLE) && me.favorite_venues?.includes("venue-1"), `both saved (got ${me.favorite_venues})`);
      // Another device: the list comes from the account, not this browser.
      const fresh = await newPage(browser, { token: guest.token });
      await openCatalog(fresh);
      await fresh.waitForTimeout(500);
      assert((await card(fresh, BOOKABLE).locator(".catalog-card-fav-btn").getAttribute("aria-pressed")) === "true", "account list shown on a new browser");
      await fresh.context().close();
      await heart.click();
      await page.locator(".toast .toast-action").first().waitFor();
      await page.waitForTimeout(800);
      me = (await api("/api/v1/me", { token: guest.token })).user;
      assert(!me.favorite_venues?.includes(BOOKABLE), "removed on the account");
      await page.locator(".toast .toast-action").first().click();
      await page.waitForTimeout(800);
      me = (await api("/api/v1/me", { token: guest.token })).user;
      assert(me.favorite_venues?.includes(BOOKABLE), "Undo saves it back on the account");
      assert(page.errors.length === 0, page.errors.join("; "));
      await page.context().close();
    },
  ],
  [
    "/venues/[id] heart shares the list with the catalog; Undo restores it",
    async () => {
      const page = await newPage(browser);
      await page.goto(`${BASE}/venues/${BOOKABLE}`, { waitUntil: "domcontentloaded" });
      const heart = page.locator(".venue-fav-btn").first();
      await heart.waitFor();
      await page.waitForTimeout(500);
      await heart.click();
      assert((await heart.getAttribute("aria-pressed")) === "true", "on");
      await heart.click();
      assert((await heart.getAttribute("aria-pressed")) === "false", "off");
      await page.locator(".toast .toast-action").first().click();
      assert((await heart.getAttribute("aria-pressed")) === "true", "Undo turns it back on");
      await openCatalog(page);
      assert((await card(page, BOOKABLE).locator(".catalog-card-fav-btn").getAttribute("aria-pressed")) === "true", "catalog shows it");
      await page.context().close();
    },
  ],
  [
    "venue without tables: no active booking, 'online booking soon'",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      const empty = card(page, NO_TABLES);
      await empty.scrollIntoViewIfNeeded();
      assert((await empty.locator('a[href*="book="]').count()) === 0, "no booking link");
      assert((await empty.locator(".catalog-card-soon").textContent()).includes(ru["venue.booking_soon_badge"]), "soon status");
      assert((await empty.locator(".catalog-tables-badge.soon").count()) === 1, "soon badge on the photo");
      await shot(page, "no-tables-card");
      // "Free tables" never lists it.
      await openCatalog(page, "?free=1");
      assert((await card(page, NO_TABLES).count()) === 0, "not under free tables");
      assert((await card(page, BOOKABLE).locator(".btn--primary").count()) === 1, "bookable card keeps its button");
      await page.context().close();
    },
  ],
  [
    "average check follows the header currency",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      const price = card(page, BOOKABLE).locator(".catalog-price-badge");
      assert((await price.textContent()).includes("MDL"), "MDL by default");
      const mdl = Number((await price.textContent()).match(/~\s*(\d+)/)[1]);
      // Switch in the header: the cards follow at once, without a reload.
      await page.locator(`.site-pref-trigger[aria-label="Валюта"]`).click();
      await page.locator(".site-pref-menu button", { hasText: "EUR" }).click();
      await page.waitForTimeout(200);
      const text = await price.textContent();
      assert(text.includes("EUR"), `EUR shown (got ${text})`);
      assert(Number(text.match(/~\s*(\d+)/)[1]) === Math.max(1, Math.round(mdl / 20)), "converted amount");
      await shot(page, "currency-eur");
      await page.reload({ waitUntil: "domcontentloaded" });
      await card(page, BOOKABLE).waitFor();
      await page.waitForTimeout(300);
      assert((await price.textContent()).includes("EUR"), "currency kept after reload");
      await page.context().close();
    },
  ],
  [
    "free tables combine with cuisines; URL keeps them",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      await page.locator(".catalog-chip", { hasText: "Свободные столы" }).click();
      await page.locator(".catalog-chip", { hasText: "Молдавская" }).click();
      await page.locator(".catalog-chip", { hasText: "Гриль" }).click();
      await page.waitForTimeout(600);
      const url = new URL(page.url());
      assert(url.searchParams.get("free") === "1", "free in the URL");
      assert(url.searchParams.get("cuisine") === "moldovan,grill", `cuisines in the URL (got ${url.searchParams.get("cuisine")})`);
      assert((await page.locator(".catalog-chip", { hasText: "Все кухни" }).getAttribute("aria-pressed")) === "false", "all cuisines off");
      const shown = await page.locator(".catalog-card").count();
      const { venues } = await api("/api/v1/venues?city_id=all");
      const expected = venues.filter(
        (v) => v.free_tables > 0 && v.id !== NO_TABLES && v.cuisine.some((c) => ["moldovan", "grill", "meat", "pub", "steak"].includes(c)),
      ).length;
      assert(shown === expected, `combined filter shows ${expected} (got ${shown})`);
      await shot(page, "filters-combined");
      // Sort stays independent of the filters.
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".catalog-card, .catalog-empty-card").first().waitFor();
      assert((await page.locator(".catalog-chip", { hasText: "Свободные столы" }).getAttribute("aria-pressed")) === "true", "filters restored from the URL");
      await page.locator(".catalog-chip", { hasText: "Все кухни" }).click();
      assert((await page.locator(".catalog-chip", { hasText: "Свободные столы" }).getAttribute("aria-pressed")) === "true", "All cuisines keeps free tables");
      await page.context().close();
    },
  ],
  [
    "list view is remembered across navigation",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      await page.locator(".catalog-view-btn").nth(1).click();
      assert((await page.locator(".catalog-view-btn").nth(1).getAttribute("aria-pressed")) === "true", "list pressed");
      await card(page, BOOKABLE).locator(".catalog-card-title a").click();
      await page.waitForURL(`**/venues/${BOOKABLE}`);
      await page.goBack();
      await page.locator(".catalog-venues-grid.list-view").waitFor({ timeout: 10_000 });
      await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
      await openCatalog(page);
      assert((await page.locator(".catalog-venues-grid.list-view").count()) === 1, "list after a fresh visit");
      await page.locator(".catalog-view-btn").nth(0).click();
      await page.context().close();
    },
  ],
  [
    "city line does not claim Bălți for the whole country; chips row has no clipped chip",
    async () => {
      for (const locale of ["ru", "en", "ro"]) {
        const page = await newPage(browser, { locale, width: 390, height: 844 });
        await openCatalog(page);
        const pill = await page.locator(".catalog-city-pill").textContent();
        const { venues } = await api("/api/v1/venues?city_id=all");
        const cityCount = new Set(venues.map((v) => v.city_id)).size;
        if (cityCount > 1) assert(!/Бельц|Bălți/.test(pill), `${locale}: no Bălți for several cities (${pill})`);
        assert(!/Бельц|Bălți/.test(await page.locator(".catalog-title").textContent()), `${locale}: neutral title`);
        const fade = page.locator(".catalog-chips.sfade");
        assert((await fade.getAttribute("class")).includes("can-forward"), `${locale}: fade shows more chips`);
        if (locale === "ru") await shot(page, "phone-ru-chips");
        await page.context().close();
      }
    },
  ],
]);

await browser.close();
process.exit(ok ? 0 : 1);
