// Accessibility audit: axe-core over public + authenticated pages against the
// production preview, plus basic keyboard checks (dialog focus containment,
// Escape closes, focus returns). Run: npx vite preview --port 6200, then
// node scripts/axe-audit.mjs. Exits non-zero if any critical/serious axe
// violations remain on audited pages.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:6200";
const axeSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "axe-core", "axe.min.js"),
  "utf8",
);

const report = [];
function log(name, ok, detail = "") {
  report.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function runAxe(page, label) {
  await page.addScriptTag({ content: axeSource });
  const results = await page.evaluate(async () => {
    return await window.axe.run(document, {
      resultTypes: ["violations"],
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
    });
  });
  const bad = results.violations.filter((v) => ["critical", "serious"].includes(v.impact));
  const summary = bad
    .map(
      (v) => `${v.id}(${v.impact},${v.nodes.length} nodes e.g. ${v.nodes[0]?.target?.join(" ")})`,
    )
    .join("; ");
  log(
    `axe ${label}`,
    bad.length === 0,
    bad.length ? `${bad.length} rules: ${summary.slice(0, 300)}` : "0 critical/serious",
  );
  return bad.length === 0;
}

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  for (const path of ["/", "/privacy", "/terms", "/security", "/accessibility", "/licenses"]) {
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" }).catch(() => {});
    await page.waitForTimeout(800);
    await runAxe(page, path);
  }

  // Auth page (signup form with labels + terms checkbox).
  await page.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  await page.locator('button:text-is("Create an account")').click();
  await page.waitForTimeout(800);
  await runAxe(page, "/auth (signup)");

  // Register a throwaway account for authenticated pages.
  await page.getByLabel("Name", { exact: true }).fill("Axe Audit");
  await page.getByLabel("Email", { exact: true }).fill("axe-audit@example.com");
  await page.getByLabel("Password", { exact: true }).fill("axe-audit-pass-123");
  await page.getByLabel("Confirm password").fill("axe-audit-pass-123");
  await page.locator("#agree-terms").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.locator("p.select-all").waitFor({ timeout: 30_000 });
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: /Continue to NextOnList/ }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });
  await page.waitForTimeout(1500);

  for (const path of [
    "/dashboard",
    "/tasks",
    "/board",
    "/calendar",
    "/habits",
    "/trash",
    "/labels",
  ]) {
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" }).catch(() => {});
    await page.waitForTimeout(1200);
    if (page.url().includes("/auth")) {
      // SPA navigation preferred after full reload re-locks the vault.
      await page.goBack().catch(() => {});
    }
    await runAxe(page, path);
  }

  // Settings (Preferences tab has the densest form surface).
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
  await runAxe(page, "/settings");

  // Keyboard: open New-task dialog from Tasks, focus must land inside it,
  // Escape must close it, and focus must not be lost to <body>.
  await page.goto(`${BASE}/tasks`, { waitUntil: "networkidle" }).catch(() => {});
  await page.waitForTimeout(1200);
  if (!page.url().includes("/tasks")) {
    await page.getByRole("link", { name: /Tasks/ }).first().click();
    await page.waitForTimeout(1000);
  }
  await page.keyboard.press("Tab");
  await page
    .locator("main")
    .getByRole("button", { name: /New task/ })
    .first()
    .click();
  await page.getByPlaceholder("What needs doing?").waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
  const focusInDialog = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    return !!d && d.contains(document.activeElement);
  });
  log("Dialog receives focus on open", focusInDialog);
  await runAxe(page, "task dialog");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  const closed = await page
    .getByPlaceholder("What needs doing?")
    .isHidden()
    .catch(() => true);
  const focusAfter = await page.evaluate(() => document.activeElement?.tagName ?? "?");
  log(
    "Escape closes dialog; focus returns to page controls",
    closed && focusAfter !== "BODY",
    `active=${focusAfter}`,
  );
} catch (err) {
  log("axe script completed", false, String(err).slice(0, 300));
} finally {
  await browser.close();
}

const passed = report.filter((r) => r.ok).length;
console.log(`\n${passed}/${report.length} checks passed`);
process.exit(passed === report.length ? 0 : 1);
