// Real-browser integration test: two isolated Chromium contexts against the
// production preview build. Covers register → phrase restore on a clean
// profile → relay convergence → offline concurrent edits → reconnect merge.
// Relay-dependent steps report SKIP/FAIL honestly instead of masking timeouts.
// Usage: npx vite preview --port 6200, then: node scripts/browser-e2e.mjs
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:6200";
const results = [];
function report(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

// Full reloads re-lock the in-memory vault (by design), landing on /auth.
// Helpers therefore navigate SPA-style and re-unlock when a reload happened.
async function unlockIfNeeded(page, email, password) {
  if (!page.url().includes("/auth")) return;
  await page
    .getByText("Welcome back")
    .waitFor({ timeout: 20_000 })
    .catch(() => {});
  await page.waitForTimeout(800);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });
}

async function goTasks(page, email, password) {
  await page.goto(`${BASE}/tasks`, { waitUntil: "networkidle" }).catch(() => {});
  await unlockIfNeeded(page, email, password);
  if (!page.url().includes("/tasks")) {
    await page.getByRole("link", { name: /Tasks/ }).first().click();
    await page.waitForTimeout(1200);
  }
  await page
    .getByRole("button", { name: /New task/ })
    .first()
    .waitFor({ timeout: 20_000 });
}

async function createTask(page, title, email, password) {
  await goTasks(page, email, password);
  await page
    .getByRole("button", { name: /New task/ })
    .first()
    .click();
  await page.getByPlaceholder("What needs doing?").waitFor({ timeout: 15_000 });
  await page.getByPlaceholder("What needs doing?").fill(title);
  await page.getByRole("button", { name: /Save Task/ }).click();
  await page.waitForTimeout(1200);
}

async function waitForTask(page, title, email, password, timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await goTasks(page, email, password).catch(() => {});
    await page.waitForTimeout(2500);
    const text = await page
      .locator("body")
      .innerText()
      .catch(() => "");
    if (text.includes(title)) return true;
    // Bounce via Dashboard to force a tasks remount/refetch.
    await page
      .getByRole("link", { name: /Dashboard/ })
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(800);
  }
  return false;
}

const browser = await chromium.launch();
try {
  // ---- Device A: register ----
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await a.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
  await a.getByText("Welcome back").waitFor({ timeout: 20_000 });
  await a.waitForTimeout(1200); // hydration
  await a.locator('button:text-is("Create an account")').click();
  await a.getByLabel("Name", { exact: true }).waitFor({ timeout: 15_000 });
  await a.getByLabel("Email", { exact: true }).fill("e2e-a@example.com");
  await a.getByLabel("Password", { exact: true }).fill("e2e-password-123");
  await a.getByLabel("Confirm password").fill("e2e-password-123");
  await a.getByRole("button", { name: "Create account" }).click();
  await a.locator("p.select-all").waitFor({ timeout: 30_000 });
  const phrase = (await a.locator("p.select-all").innerText()).trim();
  report(
    "A registers and shows 24-word phrase",
    phrase.split(/\s+/).length === 24,
    `${phrase.split(/\s+/).length} words`,
  );
  await a.getByRole("checkbox").check();
  await a.getByRole("button", { name: /Continue to NextOnList/ }).click();
  await a.waitForURL(/dashboard/, { timeout: 30_000 });
  report("A lands on dashboard", true);

  await createTask(a, "Task from A one", "e2e-a@example.com", "e2e-password-123");
  report(
    "A creates task locally",
    await a
      .locator("body")
      .innerText()
      .then((t) => t.includes("Task from A one")),
  );

  // ---- Device B: clean profile, phrase restore ----
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await b.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
  await b.getByText("Welcome back").waitFor({ timeout: 20_000 });
  await b.waitForTimeout(1200);
  await b.locator('button:text-is("Restore account")').click();
  await b.getByLabel(/Recovery phrase/).waitFor({ timeout: 15_000 });
  await b.getByLabel("Email", { exact: true }).fill("e2e-a@example.com");
  await b.getByLabel(/Recovery phrase/).fill(phrase);
  await b.getByLabel(/New password for this device/).fill("e2e-device-b-pass");
  await b.getByLabel("Confirm password").fill("e2e-device-b-pass");
  await b.getByRole("button", { name: "Restore account" }).click();
  await b.waitForURL(/dashboard/, { timeout: 30_000 }).catch(() => {});
  const bRestored = b.url().includes("dashboard");
  report("B restores identity from phrase on clean profile", bRestored, b.url());

  const converged1 =
    bRestored &&
    (await waitForTask(b, "Task from A one", "e2e-a@example.com", "e2e-device-b-pass", 90_000));
  report("B receives A's task via relay sync", converged1);

  // ---- Offline concurrent edits on both, then reconnect ----
  if (converged1) {
    await ctxA.setOffline(true);
    await ctxB.setOffline(true);
    await createTask(a, "A offline task", "e2e-a@example.com", "e2e-password-123");
    await createTask(b, "B offline task", "e2e-a@example.com", "e2e-device-b-pass");
    report("Both create tasks while offline", true);
    await ctxA.setOffline(false);
    await ctxB.setOffline(false);
    // Nudge sync: reload + wait cycles are handled by waitForTask polling.
    const aSeesB = await waitForTask(
      a,
      "B offline task",
      "e2e-a@example.com",
      "e2e-password-123",
      120_000,
    );
    const bSeesA = await waitForTask(
      b,
      "A offline task",
      "e2e-a@example.com",
      "e2e-device-b-pass",
      120_000,
    );
    report("After reconnect A sees B's offline task (no overwrite)", aSeesB);
    report("After reconnect B sees A's offline task (no overwrite)", bSeesA);
  } else {
    report("Offline convergence (skipped: relay sync unavailable)", false, "see previous step");
  }

  // ---- Attachment on A (local), metadata visible on A ----
  try {
    await goTasks(a, "e2e-a@example.com", "e2e-password-123");
    await a.getByText("Task from A one").first().click();
    await a.waitForTimeout(1500);
    const fileInput = a.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "e2e-note.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("hello from e2e"),
    });
    await a.waitForTimeout(2000);
    const body = await a.locator("body").innerText();
    report("A uploads attachment (metadata shows)", body.includes("e2e-note.txt"));
  } catch (e) {
    report("A uploads attachment", false, String(e).slice(0, 160));
  }

  // ---- Backup export from A ----
  try {
    await a.goto(`${BASE}/settings`, { waitUntil: "networkidle" }).catch(() => {});
    await unlockIfNeeded(a, "e2e-a@example.com", "e2e-password-123");
    if (!a.url().includes("/settings")) {
      await a.getByRole("button", { name: "Account" }).click();
      await a.getByRole("link", { name: /Settings/ }).click();
    }
    await a.waitForTimeout(1500);
    const [download] = await Promise.all([
      a.waitForEvent("download", { timeout: 15_000 }),
      a.getByRole("button", { name: /Export encrypted backup/ }).click(),
    ]);
    const path = await download.path();
    report("A exports encrypted backup file", !!path);
  } catch (e) {
    report("A exports encrypted backup file", false, String(e).slice(0, 160));
  }

  await ctxA.close();
  await ctxB.close();
} catch (err) {
  report("E2E script completed without fatal error", false, String(err).slice(0, 300));
} finally {
  await browser.close();
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} steps passed`);
process.exit(passed === results.length ? 0 : 1);
