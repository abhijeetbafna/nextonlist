// Real-browser integration test: independent Chromium contexts against the
// production preview build. Covers register → phrase restore on a clean
// profile → relay convergence → offline concurrent edits → reconnect merge →
// attachment transfer → encrypted backup restore on a fresh profile → QR-code
// pairing (pasted invite) + approval → device revocation with key rotation
// (revoked device must NOT see post-revocation data) → delete-local-data +
// phrase recovery → mobile-viewport smoke.
// Relay/WebRTC-dependent steps report FAIL honestly instead of masking
// timeouts; unit tests (key-rotation.test.ts) cover the crypto adversarially.
// Usage: npx vite preview --port 6200, then: node scripts/browser-e2e.mjs
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:6200";
const results = [];
function report(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const EMAIL_A = "e2e-a@example.com";
const PASS_A = "e2e-password-123";
const PASS_B = "e2e-device-b-pass";
const PASS_C = "e2e-device-c-pass";
const PASS_P = "e2e-paired-pass-1";

// Full reloads re-lock the in-memory vault (by design), landing on /auth.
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
  // NB: two "New task" buttons exist (sidebar → QuickAdd, page header →
  // TaskDialog). Scope to <main> so we hit the header button that opens the
  // full dialog with the "What needs doing?" title field.
  await page
    .locator("main")
    .getByRole("button", { name: /New task/ })
    .first()
    .waitFor({ timeout: 20_000 });
}

async function clickFirst(page, patterns) {
  for (const re of patterns) {
    const loc = page.getByRole("button", { name: re }).first();
    if (await loc.isVisible().catch(() => false)) {
      await loc.click();
      return true;
    }
  }
  // Last resort: wait for the first pattern to appear.
  await page.getByRole("button", { name: patterns[0] }).first().click();
  return true;
}

async function createTask(page, title, email, password) {
  await goTasks(page, email, password);
  await page
    .locator("main")
    .getByRole("button", { name: /New task/ })
    .first()
    .click();
  await page.getByPlaceholder("What needs doing?").waitFor({ timeout: 15_000 });
  await page.getByPlaceholder("What needs doing?").fill(title);
  // New parent tasks start on step 1: "Skip Sub-tasks & Create" submits
  // directly ("Save Task" only exists on step 2).
  await clickFirst(page, [/Skip Sub-tasks & Create/, /Save Task/]);
  await page.waitForTimeout(1500);
}

async function bodyText(page) {
  return page
    .locator("body")
    .innerText()
    .catch(() => "");
}

async function waitForTask(page, title, email, password, timeoutMs = 180_000) {
  // One reload+unlock at the start (triggers the initial pull), then poll
  // in-SPA: reload-thrashing re-locks the vault and aborts in-flight syncs
  // before slow relays answer. Focus events trigger scheduled pulls.
  await goTasks(page, email, password).catch(() => {});
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await page.waitForTimeout(5000);
    if ((await bodyText(page)).includes(title)) return true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus"))).catch(() => {});
    await page
      .getByRole("link", { name: /Dashboard/ })
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(1500);
    await page
      .getByRole("link", { name: /Tasks/ })
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(1500);
    if ((await bodyText(page)).includes(title)) return true;
  }
  return false;
}

// Task rows navigate to the detail page; editing (incl. attachments) happens
// in the TaskDialog opened by its Edit button.
async function openTaskEditor(page, titleSubstring, email, password) {
  await goTasks(page, email, password);
  await page.getByText(titleSubstring).first().click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: /^Edit$/ }).click();
  await page.getByPlaceholder("What needs doing?").waitFor({ timeout: 15_000 });
}

async function dumpTail(page, label, n = 500) {
  const text = await bodyText(page).catch(() => "");
  console.log(`--- ${label} (tail) ---\n${text.slice(-n)}`);
}

async function goSettings(page, email, password) {
  await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" }).catch(() => {});
  await unlockIfNeeded(page, email, password);
  if (!page.url().includes("/settings")) {
    await page
      .getByRole("button", { name: "Account" })
      .click()
      .catch(() => {});
    await page.getByRole("link", { name: /Settings/ }).click();
  }
  await page.waitForTimeout(1200);
  // Settings rail: "Sync & devices" holds status/pairing/relays/backup.
  await page
    .getByRole("button", { name: /Sync & devices/ })
    .click()
    .catch(() => {});
  await page.waitForTimeout(800);
}

async function phraseRestore(page, phrase, email, password) {
  await page.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
  await page.getByText("Welcome back").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1000);
  await page.locator('button:text-is("Restore account")').click();
  await page.getByLabel(/Recovery phrase/).waitFor({ timeout: 15_000 });
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel(/Recovery phrase/).fill(phrase);
  await page.getByLabel(/New password for this device/).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Restore account" }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });
}

const browser = await chromium.launch();
let ctxA, ctxB, ctxC, ctxP;
try {
  // ---- Device A: register (terms acceptance gates creation) ----
  ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await a.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
  await a.getByText("Welcome back").waitFor({ timeout: 20_000 });
  await a.waitForTimeout(1200);
  await a.locator('button:text-is("Create an account")').click();
  await a.getByLabel("Name", { exact: true }).waitFor({ timeout: 15_000 });
  await a.getByLabel("Email", { exact: true }).fill(EMAIL_A);
  await a.getByLabel("Password", { exact: true }).fill(PASS_A);
  await a.getByLabel("Confirm password").fill(PASS_A);
  await a.locator("#agree-terms").check();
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

  // ---- A creates + edits a task ----
  await createTask(a, "Task from A one", EMAIL_A, PASS_A);
  report("A creates task locally", (await bodyText(a)).includes("Task from A one"));
  try {
    await openTaskEditor(a, "Task from A one", EMAIL_A, PASS_A);
    await a.getByPlaceholder("What needs doing?").fill("Task from A one edited");
    await clickFirst(a, [/Save changes/, /Save Task/]);
    await a.waitForTimeout(1500);
    report("A edits task title", (await bodyText(a)).includes("Task from A one edited"));
  } catch (e) {
    report("A edits task title", false, String(e).slice(0, 160));
    await dumpTail(a, "A after edit attempt");
  }

  // ---- Device B: clean profile, phrase restore (recovery acceptance) ----
  ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await phraseRestore(b, phrase, EMAIL_A, PASS_B);
  report("B restores identity from phrase on clean profile", true);

  const converged1 = await waitForTask(b, "Task from A one", EMAIL_A, PASS_B, 120_000);
  report("B receives A's task via relay sync", converged1);

  // ---- Offline concurrent edits on both, then reconnect ----
  if (converged1) {
    await ctxA.setOffline(true);
    await ctxB.setOffline(true);
    await createTask(a, "A offline task", EMAIL_A, PASS_A);
    await createTask(b, "B offline task", EMAIL_A, PASS_B);
    report("Both create tasks while offline", true);
    await ctxA.setOffline(false);
    await ctxB.setOffline(false);
    const aSeesB = await waitForTask(a, "B offline task", EMAIL_A, PASS_A, 150_000);
    const bSeesA = await waitForTask(b, "A offline task", EMAIL_A, PASS_B, 150_000);
    report("After reconnect A sees B's offline task (no overwrite)", aSeesB);
    report("After reconnect B sees A's offline task (no overwrite)", bSeesA);
  } else {
    report("Offline convergence (skipped: relay sync unavailable)", false, "see previous step");
  }

  // ---- Attachment on A; metadata (and blob via sync) visible on B ----
  try {
    await openTaskEditor(a, /Task from A one/, EMAIL_A, PASS_A);
    await a
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "e2e-note.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("hello from e2e"),
      });
    await a.waitForTimeout(2000);
    report("A uploads attachment (metadata shows)", (await bodyText(a)).includes("e2e-note.txt"));
    await a.keyboard.press("Escape").catch(() => {});
    // B: poll (reloading triggers pulls) until the task editor shows the
    // attachment metadata synced from A.
    let bDetail = false;
    for (let attempt = 0; attempt < 6 && !bDetail; attempt++) {
      try {
        await openTaskEditor(b, /Task from A one/, EMAIL_A, PASS_B);
        await b.waitForTimeout(1500);
        bDetail = (await bodyText(b)).includes("e2e-note.txt");
        await b.keyboard.press("Escape").catch(() => {});
      } catch {
        bDetail = false;
      }
      if (!bDetail) await b.waitForTimeout(15_000);
    }
    report("B sees A's attachment after sync", bDetail);
  } catch (e) {
    report("A uploads attachment", false, String(e).slice(0, 160));
    await dumpTail(a, "A after attachment attempt");
  }

  // ---- Encrypted backup: export from A, restore on fresh profile C ----
  let backupPath = null;
  try {
    await goSettings(a, EMAIL_A, PASS_A);
    const [download] = await Promise.all([
      a.waitForEvent("download", { timeout: 20_000 }),
      a.getByRole("button", { name: /Export encrypted backup/ }).click(),
    ]);
    backupPath = await download.path();
    report("A exports encrypted backup file", !!backupPath);
  } catch (e) {
    report("A exports encrypted backup file", false, String(e).slice(0, 160));
  }

  if (backupPath) {
    try {
      ctxC = await browser.newContext();
      const c = await ctxC.newPage();
      await phraseRestore(c, phrase, EMAIL_A, PASS_C);
      await goSettings(c, EMAIL_A, PASS_C);
      await c
        .locator('input[type="file"][accept="application/json"]')
        .first()
        .setInputFiles(backupPath);
      await c.waitForTimeout(3000);
      await unlockIfNeeded(c, EMAIL_A, PASS_C); // import reloads the page
      const ok = await waitForTask(c, "Task from A one", EMAIL_A, PASS_C, 90_000);
      report("C (fresh profile) imports A's backup and sees tasks", ok);
    } catch (e) {
      report("C imports A's encrypted backup", false, String(e).slice(0, 200));
      await dumpTail(ctxC?.pages()[0], "C after backup import attempt");
    }
  }

  // ---- QR pairing: invite from A, paste on fresh profile P, approve on A ----
  let paired = false;
  try {
    await goSettings(a, EMAIL_A, PASS_A);
    await a.getByRole("button", { name: /Show pairing invite/ }).click();
    await a.waitForTimeout(1500);
    const inviteCode = await a
      .locator('img[alt="Pairing QR code"] ~ textarea')
      .first()
      .inputValue();
    if (!inviteCode) throw new Error("invite textarea empty");

    ctxP = await browser.newContext();
    const p = await ctxP.newPage();
    await p.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
    await p.getByText("Welcome back").waitFor({ timeout: 20_000 });
    await p.waitForTimeout(1000);
    await p.getByRole("button", { name: "Pair this device" }).click();
    await p.locator("#invite-code").fill(inviteCode);
    await p.getByRole("button", { name: "Continue pairing" }).click();
    await p.getByText(/Offer sent/).waitFor({ timeout: 20_000 });
    report("P sends pairing offer", true);

    // A polls relay offers until P's appears, then approves.
    let approved = false;
    for (let i = 0; i < 12 && !approved; i++) {
      await a
        .getByRole("button", { name: /Check for pairing requests/ })
        .click()
        .catch(() => {});
      await a.waitForTimeout(4000);
      const btn = a.getByRole("button", { name: /Approve & enroll/ }).first();
      if (await btn.isVisible().catch(() => false)) {
        await btn.click();
        approved = true;
      }
    }
    if (!approved) throw new Error("No pairing request reached A via relays");
    await a.waitForTimeout(3000);
    console.log(
      "A after approve:",
      (await bodyText(a)).match(/Answer[^\n]*/)?.[0] ?? "(no answer toast)",
    );

    // P either auto-connects via relay-delivered answer or we paste A's
    // answer code (settings shows it when relay delivery fails).
    for (let i = 0; i < 18; i++) {
      if (
        await p
          .getByLabel(/Password for this device/)
          .isVisible()
          .catch(() => false)
      )
        break;
      const answerVal = await a
        .locator("textarea")
        .evaluateAll((els) => els.map((el) => el.value).filter((v) => v.length > 100))
        .catch(() => []);
      const code = answerVal.find((v) => v && v !== inviteCode);
      if (code) {
        await p
          .locator("#answer-code")
          .fill(code)
          .catch(() => {});
        await p
          .getByRole("button", { name: "Use answer code" })
          .click()
          .catch(() => {});
      }
      await p.waitForTimeout(5000);
    }
    await p.getByLabel(/Password for this device/).waitFor({ timeout: 60_000 });
    await p.getByLabel("Email", { exact: true }).fill(EMAIL_A);
    await p.getByLabel(/Password for this device/).fill(PASS_P);
    await p.getByLabel("Confirm password").fill(PASS_P);
    await p.getByRole("button", { name: "Finish pairing" }).click();
    await p.waitForURL(/dashboard/, { timeout: 30_000 });
    paired = true;
    report("P pairs (data-key handoff, no root seed) and lands on dashboard", true);
    const pSees = await waitForTask(p, "Task from A one", EMAIL_A, PASS_P, 90_000);
    report("P receives account data after pairing", pSees);
  } catch (e) {
    report("QR pairing + approval between two profiles", false, String(e).slice(0, 200));
    console.log(
      "P page tail:\n",
      (
        await ctxP
          ?.pages()[0]
          ?.locator("body")
          .innerText()
          .catch(() => "")
      ).slice(-600),
    );
  }

  // ---- Revocation + key rotation: revoked P must not read new data ----
  if (paired) {
    try {
      const p = ctxP.pages()[0];
      await goSettings(a, EMAIL_A, PASS_A);
      const row = a.locator("div[data-device-pub]").filter({ hasText: "Paired device" }).first();
      await row.getByRole("button", { name: /Revoke/ }).click();
      await a.waitForTimeout(3000);
      const revokedToast = (await bodyText(a)).includes("revoked");
      report("A revokes paired device P (rotation announced)", revokedToast);

      await createTask(a, "post-revocation secret", EMAIL_A, PASS_A);
      report(
        "A creates post-revocation task locally",
        (await bodyText(a)).includes("post-revocation secret"),
      );

      // P syncs repeatedly; the new task must never appear, old tasks remain.
      let leaked = false;
      const start = Date.now();
      while (Date.now() - start < 75_000) {
        await goTasks(p, EMAIL_A, PASS_P).catch(() => {});
        await p.waitForTimeout(3000);
        if ((await bodyText(p)).includes("post-revocation secret")) leaked = true;
        if (leaked) break;
      }
      report("Revoked P cannot read post-revocation data (key rotated)", !leaked);
      report(
        "Revoked P retains pre-revocation data (honest limit)",
        (await bodyText(p)).includes("Task from A one"),
      );
    } catch (e) {
      report("Revocation/key-rotation browser check", false, String(e).slice(0, 200));
    }
  } else {
    report("Revocation browser check (skipped: pairing unavailable)", false, "see pairing step");
  }

  // ---- Delete local data on B, then recover by phrase + resync ----
  try {
    await goSettings(b, EMAIL_A, PASS_B);
    // Erasure lives under the "Security & data" rail section now.
    await b
      .getByRole("button", { name: /Security & data/ })
      .click()
      .catch(() => {});
    await b.waitForTimeout(800);
    await b
      .getByLabel(/Type DELETE/)
      .first()
      .fill("DELETE");
    await b.getByRole("button", { name: /Delete everything on this device/ }).click();
    await b.waitForURL(/auth/, { timeout: 20_000 });
    report("B deletes local account & data", true);
    await phraseRestore(b, phrase, EMAIL_A, PASS_B);
    const recovered = await waitForTask(b, "A offline task", EMAIL_A, PASS_B, 120_000);
    report("B recovers by phrase after deletion and resyncs tasks", recovered);
  } catch (e) {
    report("Delete + phrase recovery on B", false, String(e).slice(0, 200));
  }

  // ---- Mobile viewport smoke (fresh profile, narrow screen) ----
  try {
    const ctxM = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const m = await ctxM.newPage();
    await m.goto(`${BASE}/`, { waitUntil: "networkidle" });
    await m.waitForTimeout(1500);
    const noOverflow = await m.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    await m.goto(`${BASE}/auth`, { waitUntil: "networkidle" });
    await m.waitForTimeout(1500);
    const authVisible = (await bodyText(m)).length > 0;
    await m.locator('button:text-is("Create an account")').click();
    await m.waitForTimeout(1000);
    const formVisible = await m
      .getByLabel("Email", { exact: true })
      .isVisible()
      .catch(() => false);
    report(
      "Mobile viewport: landing + auth usable, no horizontal overflow",
      noOverflow && authVisible && formVisible,
      `overflow=${noOverflow} form=${formVisible}`,
    );
    await ctxM.close();
  } catch (e) {
    report("Mobile viewport smoke", false, String(e).slice(0, 160));
  }
} catch (err) {
  report("E2E script completed without fatal error", false, String(err).slice(0, 300));
} finally {
  for (const ctx of [ctxA, ctxB, ctxC, ctxP]) await ctx?.close().catch(() => {});
  await browser.close();
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} steps passed`);
process.exit(passed === results.length ? 0 : 1);
