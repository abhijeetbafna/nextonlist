// Focused diagnostic: A creates task → wait for A's sync status → B phrase
// restore → scrape B sync status + console. Temporary debugging utility.
import { chromium } from "playwright";
const BASE = "http://127.0.0.1:6200";
const browser = await chromium.launch();

async function statusLines(page) {
  await page
    .evaluate(() => {
      const b = [...document.querySelectorAll("button")].find(
        (x) => x.textContent?.trim() === "Account",
      );
      b?.click();
    })
    .catch(() => {});
  await page.waitForTimeout(700);
  await page
    .getByRole("link", { name: /Settings/ })
    .click()
    .catch(() => {});
  await page.waitForTimeout(1000);
  await page
    .getByRole("button", { name: /Preferences/ })
    .click()
    .catch(() => {});
  await page.waitForTimeout(1500);
  const body = await page
    .locator("body")
    .innerText()
    .catch(() => "");
  return body
    .split("\n")
    .filter((l) =>
      /Status:|last published|No device cert|Published|Pull failed|unreachable/i.test(l),
    )
    .slice(0, 6)
    .map((l) => l.trim());
}

async function wireLogs(ctx, tag) {
  const p = await ctx.newPage();
  p.on("console", (m) => {
    if (["error", "warning"].includes(m.type()))
      console.log(`[${tag}.${m.type()}] ${m.text().slice(0, 180)}`);
  });
  p.on("pageerror", (e) => console.log(`[${tag}.pageerror] ${String(e).slice(0, 200)}`));
  return p;
}

const ctxA = await browser.newContext();
const a = await wireLogs(ctxA, "A");
await a.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
await a.getByText("Welcome back").waitFor({ timeout: 20_000 });
await a.waitForTimeout(1000);
await a.locator('button:text-is("Create an account")').click();
await a.getByLabel("Email", { exact: true }).fill("probe2@example.com");
await a.getByLabel("Password", { exact: true }).fill("probe2-password-1");
await a.getByLabel("Confirm password").fill("probe2-password-1");
await a.locator("#agree-terms").check();
await a.getByRole("button", { name: "Create account" }).click();
await a.locator("p.select-all").waitFor({ timeout: 30_000 });
const phrase = (await a.locator("p.select-all").innerText()).trim();
await a.getByRole("checkbox").check();
await a.getByRole("button", { name: /Continue to NextOnList/ }).click();
await a.waitForURL(/dashboard/, { timeout: 30_000 });
await a.getByRole("link", { name: /Tasks/ }).first().click();
await a.waitForTimeout(1200);
await a
  .locator("main")
  .getByRole("button", { name: /New task/ })
  .first()
  .click();
await a.getByPlaceholder("What needs doing?").waitFor({ timeout: 15_000 });
await a.getByPlaceholder("What needs doing?").fill("probe2 task");
await a.getByRole("button", { name: /Skip Sub-tasks & Create/ }).click();
console.log("A: task created, waiting 45s for publish...");
await a.waitForTimeout(45_000);
console.log("A status:", await statusLines(a));

const ctxB = await browser.newContext();
const b = await wireLogs(ctxB, "B");
await b.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
await b.getByText("Welcome back").waitFor({ timeout: 20_000 });
await b.waitForTimeout(1000);
await b.locator('button:text-is("Restore account")').click();
await b.getByLabel("Email", { exact: true }).fill("probe2@example.com");
await b.getByLabel(/Recovery phrase/).fill(phrase);
await b.getByLabel(/New password for this device/).fill("probe2-device-b-1");
await b.getByLabel("Confirm password").fill("probe2-device-b-1");
await b.getByRole("button", { name: "Restore account" }).click();
await b.waitForURL(/dashboard/, { timeout: 30_000 });
console.log("B: restored, waiting 45s...");
await b.waitForTimeout(45_000);
console.log("B status:", await statusLines(b));
await b
  .getByRole("link", { name: /Tasks/ })
  .first()
  .click()
  .catch(() => {});
await b.waitForTimeout(2000);
const body = await b
  .locator("body")
  .innerText()
  .catch(() => "");
console.log("B sees probe2 task:", body.includes("probe2 task"));
await browser.close();
process.exit(0);
