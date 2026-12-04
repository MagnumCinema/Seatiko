// /venues catalog: favorites (guest and account), a venue without tables, currency, combined
// filters, the remembered view, "Show more", the map view, the phone filter sheet and the
// clickable card, against a running site + API.
// PLAYWRIGHT_DIR=/path/with/playwright E2E_BASE_URL=http://localhost:3000 node e2e/catalog.e2e.mjs [screens-dir]
import { mkdirSync } from "node:fs";
import path from "node:path";
import { BASE, api, assert, launch, messages, newPage, registerGuest, runSteps, uniqueEmail } from "./lib.mjs";

const ru = messages.ru;
const NO_TABLES = process.env.E2E_VENUE_EMPTY || "venue-9";
const BOOKABLE = process.env.E2E_VENUE || "venue-12";
const PAGE_SIZE = 8;
const SHOTS = process.argv[2] || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await launch();

/** The catalog shows 8 cards at first: open every page so any venue can be found. */
async function showAll(page) {
  for (let i = 0; i < 10 && (await page.locator(".cat-more .btn").count()); i += 1) {
    const before = await page.locator(".cat-card:not(.is-skeleton)").count();
    await page.locator(".cat-more .btn").click();
    // Server cursor page (№73): wait until more cards land or the button goes away.
    await page.waitForFunction(
      (prev) => {
        const cards = document.querySelectorAll(".cat-card:not(.is-skeleton)").length;
        const more = document.querySelector(".cat-more .btn");
        return cards > prev || !more;
      },
      before,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(150);
  }
}

async function openCatalog(page, query = "", { all = true } = {}) {
  await page.goto(`${BASE}/venues${query}`, { waitUntil: "domcontentloaded" });
  await page.locator(".cat-card:not(.is-skeleton), .cat-empty, .cat-map").first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(300);
  if (all) await showAll(page);
}

const card = (page, id) => page.locator(`.cat-card[data-venue-id="${id}"]:visible`);
// Next keeps a previous visit of /venues hidden in the DOM, so look only at what is shown.
const chip = (page, text) => page.locator(".cat-chips:visible .chip", { hasText: text }).first();
const viewBtn = (page, view) => page.locator(`.cat-view.is-desktop:visible .cat-view-btn[data-view="${view}"]`);

function hm(iso) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Quick booking popup: next day, third free time, then the main button. Returns the time. */
async function pickSlot(modal) {
  await modal.locator(".day-picker-cards .chip").nth(1).click();
  const slot = modal.locator(".booking-slot-times .chip:not([disabled])").nth(2);
  const time = (await slot.textContent()).trim();
  await slot.click();
  await modal.locator(".bk-cta").click();
  return time;
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

const ok = await runSteps([
  [
    "guest favorites stay in this browser, removal toast has Undo",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      const heart = card(page, BOOKABLE).locator(".cat-fav");
      await heart.click();
      assert((await heart.getAttribute("aria-pressed")) === "true", "heart on");
      assert(!page.url().includes(`/venues/${BOOKABLE}`), "heart does not open the venue");
      await page.locator(".toast-region .toast").first().waitFor();
      const stored = await page.evaluate(() => localStorage.getItem("fa-guest-prefs:guest-local"));
      assert(stored && stored.includes(BOOKABLE), "saved in the browser list");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".cat-card:not(.is-skeleton)").first().waitFor();
      await showAll(page);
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
      const heart = card(page, BOOKABLE).locator(".cat-fav");
      const other = card(page, "venue-1").locator(".cat-fav");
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
      assert((await card(fresh, BOOKABLE).locator(".cat-fav").getAttribute("aria-pressed")) === "true", "account list shown on a new browser");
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
      assert((await card(page, BOOKABLE).locator(".cat-fav").getAttribute("aria-pressed")) === "true", "catalog shows it");
      await page.context().close();
    },
  ],
  [
    "venue without tables: no booking action, 'online booking soon'",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      const empty = card(page, NO_TABLES);
      await empty.scrollIntoViewIfNeeded();
      assert((await empty.locator('a[href*="book="], .cat-card-quick').count()) === 0, "no booking action");
      assert((await empty.locator(".cat-card-actions .cat-card-soon").textContent()).includes("Бронь скоро"), "'soon' in the booking slot");
      assert((await empty.locator(".cat-pill.is-soon").textContent()).includes(ru["venue.booking_soon_badge"]), "soon pill on the photo");
      assert((await empty.locator(".cat-card-more").getAttribute("href")) === `/venues/${NO_TABLES}`, "'Details' opens the venue");
      await shot(page, "no-tables-card");
      // "Free tables" never lists it.
      await openCatalog(page, "?free=1");
      assert((await card(page, NO_TABLES).count()) === 0, "not under free tables");
      // Every card under "free tables" can be booked: quick booking + details.
      const freeCard = page.locator(".cat-card:visible").first();
      const freeId = await freeCard.getAttribute("data-venue-id");
      assert((await freeCard.locator(".cat-card-quick").count()) === 1, "bookable card has quick booking");
      assert((await freeCard.locator(".cat-card-more").getAttribute("href")) === `/venues/${freeId}`, "and 'Details'");
      await page.context().close();
    },
  ],
  [
    "quick booking from a card while signed out: popup on /venues, inline sign-up, booked",
    async () => {
      const page = await newPage(browser, { pickerMode: "cards" });
      await openCatalog(page);
      await card(page, BOOKABLE).locator(".cat-card-quick").click();
      const modal = page.locator(".mshell.booking-modal:visible");
      await modal.waitFor({ timeout: 15_000 });
      assert(new URL(page.url()).pathname === "/venues", "stays on /venues");
      const time = await pickSlot(modal);
      await modal.locator(".bk-slot-pill").waitFor();
      await shot(page, "quick-book-sign-in");
      await modal.locator('input[autocomplete="given-name"]').fill("E2E");
      await modal.locator('input[autocomplete="family-name"]').fill("Catalog");
      await modal.locator('input[type="email"]').fill(uniqueEmail("catalog-quick"));
      await modal.locator('input[type="password"]').fill("Passw0rd!e2e");
      await modal.locator("form.booking-popup-auth button[type=submit]").click();
      await modal.locator(".booking-done").waitFor({ timeout: 20_000 });
      const token = await page.evaluate(() => localStorage.getItem("fa_token"));
      const { reservations } = await api("/api/v1/reservations", { token });
      const booked = reservations.find((r) => r.status !== "CANCELLED");
      assert(booked && booked.venue_id === BOOKABLE, `booked at ${BOOKABLE}`);
      assert(hm(booked.reserved_for) === time.slice(0, 5), `at ${time} (got ${hm(booked.reserved_for)})`);
      await page.keyboard.press("Escape");
      await modal.waitFor({ state: "detached" });
      assert(new URL(page.url()).pathname === "/venues" && !page.url().includes("book="), "back on the catalog");
      assert(page.errors.length === 0, page.errors.join("; "));
      await page.context().close();
    },
  ],
  [
    "quick booking from the catalog while signed in (card and map card)",
    async () => {
      const guest = await registerGuest("catalog-quick-in");
      const page = await newPage(browser, { token: guest.token, pickerMode: "cards" });
      await openCatalog(page);
      await card(page, BOOKABLE).locator(".cat-card-quick").click();
      const modal = page.locator(".mshell.booking-modal:visible");
      await modal.waitFor({ timeout: 15_000 });
      await shot(page, "quick-book-popup");
      const time = await pickSlot(modal);
      await modal.locator(".booking-done").waitFor({ timeout: 20_000 });
      const { reservations } = await api("/api/v1/reservations", { token: guest.token });
      const booked = reservations.find((r) => r.status !== "CANCELLED");
      assert(booked && booked.venue_id === BOOKABLE && hm(booked.reserved_for) === time.slice(0, 5), "booked from the card");
      await page.keyboard.press("Escape");
      await modal.waitFor({ state: "detached" });
      // Map view: the selected venue card has the same quick booking (popup opens, no navigation).
      await viewBtn(page, "map").click();
      await page.locator(".cat-map .vmap-dock").waitFor({ timeout: 20_000 });
      const quick = page.locator(".cat-map .vmap-dock .vmap-actions button", { hasText: ru["venue.quick_book"] });
      await quick.click();
      await modal.waitFor({ timeout: 15_000 });
      assert(new URL(page.url()).pathname === "/venues", "map quick booking stays on /venues");
      await page.keyboard.press("Escape");
      await modal.waitFor({ state: "detached" });
      await viewBtn(page, "grid").click();
      assert(page.errors.length === 0, page.errors.join("; "));
      await page.context().close();
    },
  ],
  [
    "the whole card opens the venue page",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      await card(page, "venue-1").scrollIntoViewIfNeeded();
      const box = await card(page, "venue-1").locator(".cat-card-media").boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height - 20);
      await page.waitForURL("**/venues/venue-1", { timeout: 10_000 });
      await page.context().close();
    },
  ],
  [
    "average check follows the header currency",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      const price = card(page, BOOKABLE).locator(".cat-card-price");
      assert((await price.textContent()).includes("MDL"), "MDL by default");
      const mdl = Number((await price.textContent()).match(/~\s*(\d+)/)[1]);
      // Switch in the header: the cards follow at once, without a reload.
      await page.locator('.site-pref-trigger[aria-label="Валюта"]').click();
      await page.locator(".site-pref-menu button", { hasText: "EUR" }).click();
      await page.waitForTimeout(200);
      const text = await price.textContent();
      assert(text.includes("EUR"), `EUR shown (got ${text})`);
      assert(Number(text.match(/~\s*(\d+)/)[1]) === Math.max(1, Math.round(mdl / 20)), "converted amount");
      await shot(page, "currency-eur");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".cat-card:not(.is-skeleton)").first().waitFor();
      await showAll(page);
      await page.waitForTimeout(300);
      assert((await price.textContent()).includes("EUR"), "currency kept after reload");
      await page.context().close();
    },
  ],
  [
    "free tables combine with cuisines and price; URL keeps them",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      await chip(page, "Свободные столы").click();
      await chip(page, "Молдавская").click();
      await chip(page, "Гриль & Мясо").click();
      await page.waitForTimeout(600);
      let url = new URL(page.url());
      assert(url.searchParams.get("free") === "1", "free in the URL");
      assert(url.searchParams.get("cuisine") === "moldovan,grill", `cuisines in the URL (got ${url.searchParams.get("cuisine")})`);
      assert((await chip(page, "Все кухни").getAttribute("aria-pressed")) === "false", "all cuisines off");
      const { venues } = await api("/api/v1/venues?city_id=all");
      const groups = ["moldovan", "grill", "meat", "pub", "steak"];
      const expected = venues.filter((v) => v.free_tables > 0 && v.id !== NO_TABLES && v.cuisine.some((c) => groups.includes(c)));
      await showAll(page);
      assert((await page.locator(".cat-card:visible").count()) === expected.length, `combined filter shows ${expected.length}`);
      // Price from the toolbar select: €€ only.
      await page.locator(".cat-select.is-desktop").nth(0).locator("button").first().click();
      await page.locator('[role="option"]', { hasText: /^€€$/ }).click();
      await page.waitForTimeout(600);
      url = new URL(page.url());
      assert(url.searchParams.get("price") === "2", `price in the URL (${url.search})`);
      await showAll(page);
      const withPrice = expected.filter((v) => (v.price_level || 1) === 2).length;
      const shown = await page.locator(".cat-card:visible").count();
      assert(shown === withPrice, `price narrows to ${withPrice} (got ${shown})`);
      await shot(page, "filters-combined");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".cat-card:not(.is-skeleton), .cat-empty").first().waitFor();
      assert((await chip(page, "Свободные столы").getAttribute("aria-pressed")) === "true", "filters restored from the URL");
      await chip(page, "Все кухни").click();
      assert((await chip(page, "Свободные столы").getAttribute("aria-pressed")) === "true", "All cuisines keeps free tables");
      await page.context().close();
    },
  ],
  [
    "8 cards at first, 'Show N more' adds the rest",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page, "", { all: false });
      const { venues } = await api("/api/v1/venues?city_id=all");
      if (venues.length <= PAGE_SIZE) return;
      assert((await page.locator(".cat-card:visible").count()) === PAGE_SIZE, "first page");
      const more = page.locator(".cat-more .btn");
      const rest = Math.min(PAGE_SIZE, venues.length - PAGE_SIZE);
      assert((await more.textContent()).includes(String(rest)), `'Show ${rest} more'`);
      assert((await page.locator(".cat-count").textContent()).includes(`${PAGE_SIZE}`), "shown of total");
      await more.click();
      assert((await page.locator(".cat-card:visible").count()) === Math.min(venues.length, PAGE_SIZE * 2), "next page added");
      await page.context().close();
    },
  ],
  [
    "list and map views are remembered; the map shows the catalog's results",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page);
      await viewBtn(page, "list").click();
      assert((await viewBtn(page, "list").getAttribute("aria-pressed")) === "true", "list pressed");
      await card(page, BOOKABLE).locator(".cat-card-link").click();
      await page.waitForURL(`**/venues/${BOOKABLE}`);
      await page.goBack();
      await page.locator(".cat-grid.is-list").waitFor({ timeout: 10_000 });
      // Map view inside /venues (no jump to the home map), with the current filters.
      await chip(page, "Молдавская").click();
      await viewBtn(page, "map").click();
      await page.locator(".cat-map .vmap-canvas").waitFor({ timeout: 20_000 });
      assert(new URL(page.url()).pathname === "/venues", "stays on /venues");
      await page.locator(".cat-map .vmap-row-wrap").first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(800);
      const rows = await page.locator(".cat-map .vmap-row-wrap").count();
      const { venues } = await api("/api/v1/venues?city_id=all");
      const moldovan = venues.filter((v) => v.cuisine.includes("moldovan")).length;
      assert(rows === moldovan, `map rail lists the ${moldovan} filtered venues (got ${rows})`);
      await shot(page, "map-view");
      await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
      await page.goto(`${BASE}/venues`, { waitUntil: "domcontentloaded" });
      await page.locator(".cat-map").waitFor({ timeout: 20_000 });
      assert((await viewBtn(page, "map").getAttribute("aria-pressed")) === "true", "map after a fresh visit");
      await viewBtn(page, "grid").click();
      await page.context().close();
    },
  ],
  [
    "nothing found: reset, or open the map",
    async () => {
      const page = await newPage(browser);
      await openCatalog(page, "?q=zzzzqqq");
      await page.locator(".cat-empty").waitFor();
      await page.locator(".cat-empty .btn", { hasText: "Открыть карту" }).click();
      await page.locator(".cat-map .vmap-canvas").waitFor({ timeout: 20_000 });
      assert((await page.locator(".cat-search input").inputValue()) === "", "search cleared for the full map");
      await viewBtn(page, "grid").click();
      await page.context().close();
    },
  ],
  [
    "phone: one search row, filters sheet with city / price / sort",
    async () => {
      const page = await newPage(browser, { width: 390, height: 844 });
      await openCatalog(page, "", { all: false });
      assert(await page.locator(".cat-filters-btn").isVisible(), "Filters button");
      assert(!(await page.locator(".cat-select").first().isVisible()), "no desktop selects");
      // The first card's photo starts on the first screen.
      const first = await page.locator(".cat-card").first().boundingBox();
      assert(first.y < 500, `first card on the first screen (y=${Math.round(first.y)})`);
      await page.locator(".cat-filters-btn").click();
      const sheet = page.locator(".mshell.cat-sheet");
      await sheet.waitFor();
      await sheet.locator(".chip", { hasText: /^€€€$/ }).click();
      await sheet.locator(".chip", { hasText: "По рейтингу" }).click();
      const apply = sheet.locator(".mshell-foot .btn").last();
      // Sheet count comes from GET /venues `total` (cursor pages, №73).
      await page.waitForFunction(
        (sel) => {
          const text = document.querySelector(sel)?.textContent ?? "";
          return /\d+/.test(text) && !text.includes("…");
        },
        ".mshell.cat-sheet .mshell-foot .btn:last-child",
        { timeout: 10_000 },
      );
      const count = Number((await apply.textContent()).match(/\d+/)[0]);
      await shot(page, "phone-filter-sheet");
      await apply.click();
      await sheet.waitFor({ state: "detached" });
      await page.waitForTimeout(600);
      const url = new URL(page.url());
      assert(url.searchParams.get("price") === "3" && url.searchParams.get("sort") === "rating", "applied to the URL");
      assert((await page.locator(".cat-filters-count").textContent()) === "2", "badge counts sheet filters");
      await showAll(page);
      assert((await page.locator(".cat-card:visible").count()) === count, `sheet count matches (${count})`);
      // Closing without "Show" changes nothing.
      await page.locator(".cat-filters-btn").click();
      await sheet.waitFor();
      await sheet.locator(".chip", { hasText: "Любой чек" }).click();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      assert(new URL(page.url()).searchParams.get("price") === "3", "draft discarded");
      await page.context().close();
    },
  ],
  [
    "eyebrow names the city or the country; chips row fades instead of clipping",
    async () => {
      const { venues } = await api("/api/v1/venues?city_id=all");
      const cityCount = new Set(venues.map((v) => v.city_id)).size;
      for (const locale of ["ru", "en", "ro"]) {
        const page = await newPage(browser, { locale, width: 390, height: 844 });
        await openCatalog(page, "", { all: false });
        const eyebrow = await page.locator(".cat-eyebrow").textContent();
        if (cityCount > 1) assert(!/Бельц|Bălți/.test(eyebrow), `${locale}: no Bălți for several cities (${eyebrow})`);
        assert(!/Бельц|Bălți/.test(await page.locator(".cat-title").textContent()), `${locale}: neutral title`);
        const fade = page.locator(".cat-chips.sfade");
        assert((await fade.getAttribute("class")).includes("can-forward"), `${locale}: fade shows more chips`);
        if (locale === "ru") await shot(page, "phone-ru");
        await page.context().close();
      }
    },
  ],
]);

await browser.close();
process.exit(ok ? 0 : 1);
