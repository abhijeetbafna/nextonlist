// Relay connectivity + sync-status probe (diagnostic utility).
// Usage: node scripts/relay-probe.mjs [baseUrl]
import { SimplePool } from "nostr-tools";
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://127.0.0.1:6200";
const RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.nostr.band"];

const pool = new SimplePool();
for (const url of RELAYS) {
  const t0 = Date.now();
  try {
    const events = await Promise.race([
      pool.querySync([url], { kinds: [30078], limit: 1 }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("15s timeout")), 15_000)),
    ]);
    console.log(`RELAY OK   ${url} — ${events.length} event(s) in ${Date.now() - t0}ms`);
  } catch (e) {
    console.log(`RELAY FAIL ${url} — ${String(e).slice(0, 80)} after ${Date.now() - t0}ms`);
  }
}
pool.close(RELAYS);

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning")
    console.log(`[console.${m.type()}] ${m.text().slice(0, 200)}`);
});
await page.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
await page.getByText("Welcome back").waitFor({ timeout: 20_000 });
await page.waitForTimeout(1000);
await page.locator('button:text-is("Create an account")').click();
await page.getByLabel("Name", { exact: true }).waitFor({ timeout: 15_000 });
await page.getByLabel("Email", { exact: true }).fill("probe@example.com");
await page.getByLabel("Password", { exact: true }).fill("probe-password-123");
await page.getByLabel("Confirm password").fill("probe-password-123");
await page.locator("#agree-terms").check();
await page.getByRole("button", { name: "Create account" }).click();
await page.locator("p.select-all").waitFor({ timeout: 30_000 });
await page.getByRole("checkbox").check();
await page.getByRole("button", { name: /Continue to NextOnList/ }).click();
await page.waitForURL(/dashboard/, { timeout: 30_000 });
await page.getByRole("link", { name: /Tasks/ }).first().click();
await page.waitForTimeout(1200);
await page
  .locator("main")
  .getByRole("button", { name: /New task/ })
  .first()
  .click();
await page.getByPlaceholder("What needs doing?").waitFor({ timeout: 15_000 });
await page.getByPlaceholder("What needs doing?").fill("probe task");
await page.getByRole("button", { name: /Skip Sub-tasks & Create/ }).click();
await page.waitForTimeout(12000); // debounce + publish window
// Sync status lives in Settings → Preferences → Devices & Synchronization.
await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find(
    (x) => x.textContent?.trim() === "Account",
  );
  b?.click();
});
await page.waitForTimeout(800);
await page
  .getByRole("link", { name: /Settings/ })
  .click()
  .catch(() => {});
await page.waitForTimeout(1200);
await page
  .getByRole("button", { name: /Preferences/ })
  .click()
  .catch(() => {});
await page.waitForTimeout(2500);
const body = await page.locator("body").innerText();
const lines = body
  .split("\n")
  .filter((l) => /Published|Sync|relay|offline|error|Synchron/i.test(l));
console.log("\n--- sync status lines ---");
for (const l of lines.slice(0, 20)) console.log(l.trim());
await browser.close();
process.exit(0);
