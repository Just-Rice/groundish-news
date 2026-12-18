/* Regression checks for the December 2026 bug audit. Needs Playwright.

     BASE=http://127.0.0.1:8000/ node tests/regressions.cjs     # server.py
     BASE=http://127.0.0.1:8001/ node tests/regressions.cjs     # docs/ served statically

   Runs at phone and desktop sizes and exits non-zero on any failure. GDELT is
   stubbed, so the "Add story" check never touches the real API. */
const { chromium } = require("playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8000/";

const added = {
  id: "qtest", title: "Injected story added by search", title_source: "example.com",
  summary: "", consensus: null, added_by: "injected query", article_count: 1,
  outlet_count: 1, rated_count: 0, unrated_count: 1, bar: { unrated: 1 }, shares: {},
  camp_rates: { left: 0, center: 0, right: 0 }, skew: 0, blindspot: null,
  factuality: null, owner_top: "example.com", owner_top_count: 1, owner_concentration: 1,
  owner_flag: false, owners: [["example.com", 1]], countries: ["?"],
  first_published: null, last_published: null, first_outlet: "example.com", rank: 1,
  framing: [{ lean_slug: "unrated", lean_label: "Unrated", count: 1,
    article: { title: "Injected story added by search", source: "example.com", url: "https://example.com/" } }],
  articles: [{ source_id: "gdelt:example.com", source: "example.com", title: "Injected story added by search",
    url: "https://example.com/", lean: null, lean_slug: "unrated", lean_label: "Unrated", country: "?" }],
};

const failures = [];
const check = (label, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : " — " + detail}`);
  if (!ok) failures.push(label);
};

(async () => {
  const browser = await chromium.launch();
  for (const [size, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    const page = await (await browser.newContext({ viewport })).newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("https://api.gdeltproject.org/**", (route) => route.fulfill({
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ articles: [
        { url: "https://www.foxnews.com/a", title: "A stubbed headline from a rated outlet", domain: "foxnews.com", seendate: "20261218T050000Z" },
        { url: "https://apnews.com/b", title: "Another stubbed headline from a rated outlet", domain: "apnews.com", seendate: "20261218T050000Z" },
      ] }),
    }));
    await page.goto(BASE);
    await page.waitForSelector("article.story");
    const cards = () => page.$$eval("article.story h2", (hs) => hs.map((h) => h.textContent));
    const go = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(1200); };

    // A search typed on Stories must not empty the Blindspots view, where the box is hidden.
    await go("blindspots");
    const before = (await cards()).length;
    await go("stories");
    await page.fill("#q", "zzz-no-such-story");
    await page.waitForTimeout(800);
    await go("blindspots");
    check(`${size}: hidden search box does not filter Blindspots`, (await cards()).length === before,
      `${before} blindspots before the search, ${(await cards()).length} after`);

    // A story added by search obeys the search box and the Blindspots filter.
    await go("stories");
    await page.evaluate((s) => localStorage.setItem("groundish.added.v1", JSON.stringify([s])), added);
    await page.fill("#q", "zzz-no-such-story");
    await page.waitForTimeout(1000);
    const leaked = (await cards()).filter((t) => t.includes("Injected"));
    check(`${size}: added story respects the search box`, !leaked.length, "it was still listed");
    await page.fill("#q", "");
    await go("blindspots");
    check(`${size}: added story stays out of Blindspots`,
      !(await cards()).some((t) => t.includes("Injected")), "it was listed as a blindspot");
    await page.evaluate(() => localStorage.removeItem("groundish.added.v1"));

    // Add story rates outlets that are in the registry, whichever mode is serving.
    await go("stories");
    await page.click("#addbtn");
    await page.fill("#addinput", "stubbed query");
    await page.click("#addgo");
    await page.waitForSelector("#addresult .hit", { timeout: 15000 });
    const summary = await page.textContent("#addresult .hit");
    check(`${size}: Add story rates registry outlets`, /2 with a bias rating/.test(summary), summary);
    await page.evaluate(() => localStorage.removeItem("groundish.added.v1"));

    check(`${size}: no page errors`, !errors.length, errors.join("; "));
    await page.context().close();
  }
  await browser.close();
  process.exit(failures.length ? 1 : 0);
})();
