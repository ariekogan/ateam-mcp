// One person in the REAL web app (headless Chromium) on Maya's own page: Home → "Your email" → Connect (the stand-in Google opens) →
// Start. Or DO=send: Replies → the first waiting reply → Send (the owner's own press). WHO, ACCOUNT, DO. Pictures: /pw/shots/sec-<who>-<n>.png
import { createRequire } from "node:module";
import fs from "node:fs";
const { chromium } = createRequire("/pw/")("playwright");
const { APP, WHO, ACCOUNT, WORLD, DO = "connect" } = process.env;
const tok = JSON.parse(fs.readFileSync("/oi/people.json", "utf8"))[WHO].token, tenant = JSON.parse(Buffer.from(tok.split(".")[1], "base64url").toString()).tenant;
const flat = (s) => String(s || "").replace(/\s+/g, " ").trim(), log = (...a) => console.log(`[${WHO}]`, ...a);
const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP accounts.google.com ${WORLD}`] });
const PHONE = DO === "phone";
const ctx = await browser.newContext({ viewport: PHONE ? { width: 390, height: 844 } : { width: 1280, height: 800 }, ...(PHONE ? { isMobile: true, hasTouch: true } : {}), deviceScaleFactor: 1, ignoreHTTPSErrors: true, colorScheme: "light" });
// The shared sign-in return address of the test boxes does not know this box's sign-in (no public certificate): hand the return
// straight to this box's own app, exactly as the shared address would have.
await ctx.route(/^https:\/\/oauth\.dev-n\.ateam-ai\.com\//, (r) => r.fulfill({ status: 302, headers: { location: r.request().url().replace(/^https:\/\/oauth\.dev-n\.ateam-ai\.com/, APP) } }));
const page = await ctx.newPage(); fs.mkdirSync("/pw/shots", { recursive: true }); let n = 0;
const shot = (p = page) => p.screenshot({ path: `/pw/shots/sec-${WHO}-${DO}-${++n}.png` });
const t0 = Date.now();
await page.goto(APP + "/", { waitUntil: "domcontentloaded" });
await page.goto(`${APP}/auth/callback#token=${encodeURIComponent(tok)}&tenant=${encodeURIComponent(tenant)}&new=false`);
await page.waitForURL((u) => !/auth\/callback/.test(String(u)), { timeout: 30000 }); await page.waitForLoadState("networkidle").catch(() => {});
const frame = async () => { for (const end = Date.now() + 90000; Date.now() < end; await page.waitForTimeout(500)) { const f = page.frames().find((x) => /\/mcp-ui\/.*secretary/.test(x.url())); if (f) return f; } throw new Error("Maya's page did not open by itself"); };
if (PHONE) {
  const found = () => page.frames().find((x) => /\/mcp-ui\/.*secretary/.test(x.url()));
  await page.waitForTimeout(8000); await shot();
  log("390 wide, after sign-in, Maya's page there by itself:", !!found(), "| the screen shows:", flat(await page.locator("body").innerText()).slice(0, 300));
  if (!found()) {
    for (const name of [/^Apps$/i, /My Secretary/i]) {
      const el = page.getByText(name).first();
      if (await el.count()) { await el.click({ timeout: 5000 }).catch((e) => log("could not tap", String(name), String(e).slice(0, 120))); log("tapped", String(name)); await page.waitForTimeout(3000); await shot(); }
      else log("nothing named", String(name), "on the screen");
    }
  }
  const t1 = Date.now(); let f = null;
  for (let i = 0; i < 40 && !(f = found()); i++) await page.waitForTimeout(500);
  if (!f) log("no Maya page after 20 s; the screen shows:", flat(await page.locator("body").innerText()).slice(0, 300));
  else { await f.locator("#main .card").first().waitFor({ timeout: 60000 }).catch(() => {}); log(`Maya's page at 390 wide, content ${Date.now() - t1} ms after the tap:`, flat(await f.locator("#main").innerText().catch(() => "")).slice(0, 200)); }
  await shot(); await browser.close(); process.exit(0);
}
try {
  const f = await frame(); await f.locator("#main .card").first().waitFor({ timeout: 60000 });
  log(`Maya's page opened by itself, content after ${Date.now() - t0} ms:`, flat(await f.locator("#main").innerText()).slice(0, 160)); await shot();
  if (DO === "connect") {
    const row = f.locator(".item", { hasText: /Your email/ }).first(), btn = row.locator("button");
    log("email row:", flat(await row.innerText()));
    for (let i = 0; i < 20 && !/Connect|Start/.test(await row.innerText().catch(() => "")); i++) await page.waitForTimeout(1000);
    if (/Start/.test(await row.innerText())) { await row.locator("button", { hasText: "Start" }).click(); await page.waitForTimeout(4000); log("pressed Start:", flat(await row.innerText()), "| header:", flat(await f.locator("#status").innerText())); await shot(); }
    else {
    const [popup] = await Promise.all([ctx.waitForEvent("page", { timeout: 30000 }), btn.click()]);
    await popup.waitForSelector(`[data-account="${ACCOUNT}"]`, { timeout: 40000 }); log("a sign-in window opened:", new URL(popup.url()).host); await shot(popup);
    await popup.click(`[data-account="${ACCOUNT}"]`);
    await popup.waitForEvent("close", { timeout: 40000 }).catch(async () => { log("the window did not close by itself; it is at", popup.url().replace(/code=[^&]+/, "code=…"), "| it shows:", flat(await popup.locator("body").innerText().catch(() => "")).slice(0, 300)); await shot(popup); });
    for (let i = 0; i < 30 && !/Start/.test(await row.innerText().catch(() => "")); i++) await page.waitForTimeout(1000);
    log("after signing in:", flat(await row.innerText())); await shot();
    await row.locator("button", { hasText: "Start" }).click();
    for (let i = 0; i < 30 && !/Working for you/.test(await f.locator("#status").innerText().catch(() => "")); i++) await page.waitForTimeout(1000);
    log("after Start, the header says:", flat(await f.locator("#status").innerText())); await shot();
    }
  } else if (DO === "look") {
    await f.locator("#tabs button").nth(1).click(); await page.waitForTimeout(2500);
    const cards = f.locator(".card", { has: f.locator("button", { hasText: /^Send$/ }) });
    for (let i = 0; i < await cards.count(); i++) log(`waiting reply ${i + 1} as the page shows it:`, flat(await cards.nth(i).innerText()).slice(0, 260));
    await shot();
  } else if (DO === "notes") {
    await page.waitForTimeout(3000);
    const body = flat(await page.locator("body").innerText());
    log("notes on this person's side:", (body.match(/[^📬]*PEEK-NOTE[^📬]*/g) || ["none with PEEK-NOTE"]).join(" | ").slice(0, 400)); await shot();
  } else if (DO === "changesend") {
    await f.locator("#tabs button").nth(1).click(); await page.waitForTimeout(2500);
    const card = f.locator(".card", { has: f.locator("button", { hasText: /^Send$/ }) }).first();
    log("before change:", flat(await card.innerText()).slice(0, 200));
    await card.locator("button", { hasText: /^Change$/ }).click(); await card.locator("textarea").fill("CHANGED-TEXT: we come on Thursday at 9:00.");
    await card.locator("button", { hasText: /^Send$/ }).click(); await page.waitForTimeout(5000);
    log("after Send:", flat(await f.locator("#main").innerText()).slice(0, 200)); await shot();
  } else if (DO === "send") {
    await f.locator("#tabs button").nth(1).click(); await page.waitForTimeout(2500);
    const card = f.locator(".card", { has: f.locator("button", { hasText: /^Send$/ }) }).first();
    log("first waiting reply:", flat(await card.innerText()).slice(0, 200)); await shot();
    await card.locator("button", { hasText: /^Send$/ }).click(); await page.waitForTimeout(4000);
    log("after Send:", flat(await f.locator("#main").innerText()).slice(0, 200)); await shot();
  }
} catch (e) { log("STOPPED:", e.message.split("\n")[0], "| the app shows:", flat(await page.locator("body").innerText().catch(() => "")).slice(0, 400)); await shot(); process.exitCode = 1; }
await browser.close();
