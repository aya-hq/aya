// The pictures and films on aya.codes: the built app, in Conversation mode, driven by agent.cjs in a throwaway repo.
//   npm run build && npx playwright test -c scripts/site
// Raw pictures and film frames go to docs/assets/site/raw (not committed); see docs/assets/site/README.md.
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { cleanUpSeeded, expect, launchApp, test } from "../../e2e/fixtures";
import { seedEnv } from "../../e2e/helpers/seed";
import { studioPalette, studioPresets, type StudioBase } from "../../src/studio-theme";

const OUT = resolve("docs/assets/site/raw");
/** The scenes play this many times slower than the films made of them. */
const SLOW = Number(process.env.SITE_SLOW) || 5;
test.setTimeout(300_000);
const LONG = { timeout: 120_000 };
const FILES: Record<string, string> = {
  "src/checkout/tax.ts": `import { api } from "../api";
import type { CartLine, TaxRate } from "../types";

/** Tax rates for every line in the cart. */
export async function taxRates(lines: CartLine[]): Promise<TaxRate[]> {
  return Promise.all(
    lines.map((line) => api.get<TaxRate>(\`/tax/rates/\${line.taxCode}\`)),
  );
}
`,
  "src/search/search.ts": `export function search(query: string) {
  return api.get("/search", { query });
}
`,
};

function seedDemo(base: StudioBase, board = false) {
  const seed = seedEnv({
    singleTab: { presetId: "claude", name: "Checkout slowdown" },
    presetList: [
      { id: "claude", name: "Claude", icon: "✻", color: "#d97757", command: "claude", agent: "claude", interfaceMode: "gui" },
      { id: "codex", name: "Codex", icon: "◆", color: "#10a37f", command: "codex", agent: "codex", interfaceMode: "gui" },
      { id: "shell", name: "Shell", icon: "$", color: "", command: "$SHELL" },
    ],
  });
  const project = (slug: string, tabs: object[]) => {
    const directory = join(seed.root, "code", slug);
    for (const [file, text] of Object.entries(FILES)) { mkdirSync(dirname(join(directory, file)), { recursive: true }); writeFileSync(join(directory, file), text); }
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=demo@example.com", "-c", "user.name=Demo", ...args], { cwd: directory, stdio: "ignore" });
    git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "Start");
    writeFileSync(join(seed.ayaHome, "projects", `${slug}.json`), JSON.stringify({ name: slug, directory, tabs }));
    return directory;
  };
  const claude = (id: string, name: string) => ({ id, presetId: "claude", name });
  const directory = project("storefront", board ? [{ id: "board", presetId: "board", name: "Board" }, claude("sf-1", "Checkout slowdown"), { id: "sf-3", presetId: "codex", name: "Product search" }] : [claude("sf-1", "Checkout slowdown"), claude("sf-2", "Launch checks"), { id: "sf-3", presetId: "codex", name: "Product search" }]);
  project("orders-api", [claude("api-1", "Orders index")]);
  project("docs", [claude("docs-1", "Import guide")]);
  const order = ["storefront", "orders-api", "docs"];
  writeFileSync(join(seed.ayaHome, "projects-state.json"), JSON.stringify({ version: 1, order, open: order, recent: order }));
  const card = (id: string, columnId: string, title: string, extra: object = {}) => ({ id, columnId, title, createdAt: "2026-12-21T10:00:00.000Z", updatedAt: "2026-12-21T10:00:00.000Z", ...extra });
  const claim = (paneId: string, paneName: string) => ({ claim: { paneId, paneName, since: "2026-12-22T09:00:00.000Z" } });
  mkdirSync(join(seed.ayaHome, "boards"), { recursive: true });
  writeFileSync(join(seed.ayaHome, "boards", "storefront.json"), JSON.stringify({ version: 1, projectSlug: "storefront",
    columns: [{ id: "todo", title: "Todo" }, { id: "in-progress", title: "In Progress" }, { id: "review", title: "Review" }, { id: "done", title: "Done" }],
    cards: [
      card("t-1", "todo", "Save the cart when a session expires", { description: "People lose their cart after 30 minutes." }),
      card("t-2", "todo", "Show the delivery date before payment"),
      card("t-3", "in-progress", "Make checkout fast again", { description: "Slower since #482.\n- [x] Find the cause\n- [ ] Fetch tax rates in one request", assignee: "Claude", ...claim("sf-1", "Checkout slowdown") }),
      card("t-4", "in-progress", "Fix stale search results", { description: "Typing quickly shows results for an older query.", assignee: "Codex", ...claim("sf-3", "Product search") }),
      card("t-5", "review", "Clearer message for a declined card", { assignee: "Claude" }),
      card("t-6", "done", "Move product images to WebP", { assignee: "Codex" }),
    ] }));
  const bin = join(seed.root, "gui-bin"); mkdirSync(bin);
  for (const [name, from] of [["claude", "scripts/site/agent.cjs"], ["codex", "tests/helpers/fake-codex-gui.cjs"]]) { copyFileSync(resolve(from), join(bin, name)); chmodSync(join(bin, name), 0o755); }
  const colors = studioPalette(base, studioPresets[base].accent);
  seed.launchEnv = { ...seed.launchEnv, AYA_E2E_CLAUDE_BIN: join(bin, "claude"), AYA_E2E_CODEX_BIN: join(bin, "codex"), SITE_SLOW: String(SLOW), SITE_LATENCY_HTML: resolve("scripts/site/latency.html"),
    SITE_PALETTE: JSON.stringify({ bg: colors.background, ink: colors.foreground, muted: colors.muted, accent: colors.accent, red: colors.red, scheme: colors.mode }) };
  return { seed, directory };
}

async function open(app: ElectronApplication, base: StudioBase, waitFor = ".aya-conversation:visible"): Promise<Page> {
  const page = await app.firstWindow();
  await page.evaluate(([base, accent]) => {
    localStorage.setItem("aya:app-theme", "studio"); localStorage.setItem("aya:studio-base", base); localStorage.setItem("aya:studio-accent", accent);
    localStorage.setItem("aya:layout-mode", "tree"); localStorage.setItem("aya:kanban", "1");
  }, [base, studioPresets[base].accent]);
  await page.setViewportSize({ width: 1360, height: 850 });
  await page.reload();
  await expect(page.locator(waitFor).first()).toBeVisible();
  if (waitFor.includes("conversation")) await expect(page.locator(".aya-conversation header, .aya-gui-header").getByRole("status").first()).toHaveText("Ready");
  await page.getByRole("button", { name: "Close snippets" }).click({ timeout: 1500 }).catch(() => undefined);
  return page;
}
/** Shows the throwaway repo where a project would be. */
async function tidy(page: Page, blur = true) {
  await page.evaluate((blur) => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const node = walk.currentNode as Text, text = node.data.replace(/(\/private)?\/tmp\/aya-e2e-[^/]+\/code/g, "~/code");
      if (text !== node.data) node.data = text;
    }
    if (blur) { (document.activeElement as HTMLElement | null)?.blur(); document.getElementById("film-cursor")?.remove(); }
  }, blur);
}
async function shoot(page: Page, name: string, part?: Locator) {
  mkdirSync(OUT, { recursive: true });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(700);
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 850, deviceScaleFactor: 3, mobile: false });
  await page.waitForTimeout(900);
  await tidy(page);
  const box = part && await part.boundingBox();
  const clip = box ? { ...box, scale: 1 } : undefined;
  const { data } = await client.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, "base64"));
}
type Box = { x: number; y: number; width: number; height: number };
const beat = (page: Page, ms: number) => page.waitForTimeout(ms * SLOW);
/** Films `act`: frames and the time each one shows, for pictures.sh to put together. */
async function film(page: Page, name: string, clip: Box, act: () => Promise<void>) {
  const dir = join(OUT, "film", name);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 850, deviceScaleFactor: 2, mobile: false });
  await client.send("Animation.enable");
  await client.send("Animation.setPlaybackRate", { playbackRate: 1 / SLOW });
  await page.waitForTimeout(900);
  const times: number[] = [];
  let rolling = true;
  const camera = (async () => {
    while (rolling) {
      await tidy(page, false);
      times.push(performance.now());
      const { data } = await client.send("Page.captureScreenshot", { format: "jpeg", quality: 96, clip: { ...clip, scale: 1 } });
      writeFileSync(join(dir, `${String(times.length).padStart(4, "0")}.jpg`), Buffer.from(data, "base64"));
    }
  })();
  try { await beat(page, 500); await act(); await beat(page, 500); } finally { rolling = false; await camera; }
  const shown = times.map((at, i) => `file '${String(i + 1).padStart(4, "0")}.jpg'\nduration ${(((times[i + 1] ?? at + 200) - at) / 1000 / SLOW).toFixed(4)}`);
  writeFileSync(join(dir, "frames.txt"), `${shown.join("\n")}\n`);
  console.log(`${name}: ${times.length} frames, ${((times.at(-1)! - times[0]) / 1000 / SLOW).toFixed(1)} s`);
  await client.send("Animation.setPlaybackRate", { playbackRate: 1 });
}
/** Moves a drawn cursor (the real one is not in a screenshot) to the element, then clicks it. */
async function click(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.evaluate(async ([x, y]) => {
    let cursor = document.getElementById("film-cursor");
    if (!cursor) {
      cursor = document.createElement("div"); cursor.id = "film-cursor"; cursor.popover = "manual";
      cursor.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2v20l5.2-4.6 3.4 7.8 3.7-1.6-3.4-7.6H18z" fill="#111" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
      cursor.style.cssText = `position:fixed;inset:auto;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none;left:${x + 130}px;top:${y + 90}px;transition:left .55s cubic-bezier(.3,.1,.2,1),top .55s cubic-bezier(.3,.1,.2,1)`;
      document.body.append(cursor);
    } else cursor.hidePopover();
    cursor.showPopover(); cursor.getBoundingClientRect();
    cursor.style.left = `${x}px`; cursor.style.top = `${y}px`;
  }, [box.x + box.width / 2, box.y + box.height / 2]);
  await beat(page, 650);
  await target.click();
  await beat(page, 250);
}
const type = (box: Locator, text: string) => box.pressSequentially(text, { delay: 24 * SLOW, timeout: 120_000 });
const WINDOW: Box = { x: 0, y: 0, width: 1360, height: 850 };
const pane = (page: Page) => page.locator(".aya-conversation:visible");
async function ask(page: Page, text: string) {
  const box = pane(page).getByRole("textbox", { name: "Message Claude" });
  await type(box, text); await beat(page, 200); await box.press("Enter");
}

for (const base of ["Paper", "Sage", "Midnight", "Plum"] as StudioBase[]) {
  test(`conversation in ${base}`, async () => {
    const { seed } = seedDemo(base), app = await launchApp(seed);
    try {
      const page = await open(app, base);
      await film(page, `conversation-${base.toLowerCase()}`, WINDOW, async () => {
        await ask(page, "Checkout got slower last week. Can you find out why?");
        await expect(pane(page)).toContainText("all the rates in one request.", LONG);
        await beat(page, 1300);
        await ask(page, "Yes, fix it and add a test.");
        await expect(pane(page)).toContainText("All 18 checkout tests pass", LONG);
        await expect(pane(page).getByRole("region", { name: "Changes in this turn" })).toBeVisible();
      });
      await shoot(page, `conversation-${base.toLowerCase()}`);
      if (base === "Paper") {
        await pane(page).getByRole("button", { name: "View changes" }).click();
        await expect(page.locator(".aya-diff-view")).toContainText("byCode");
        const line = page.getByRole("button", { name: /^Comment on src\/checkout\/tax\.ts line 9/ }).first();
        await line.evaluate((node) => node.scrollIntoView({ block: "center" }));
        const changes = (await page.getByRole("dialog", { name: "Changes" }).boundingBox())!;
        await film(page, "changes", changes, async () => {
          await click(page, line);
          const note = page.getByRole("textbox", { name: "Comment on this diff line" });
          for (let i = 0; i < 24; i++) { await note.evaluate((node) => { let box = node.parentElement!; while (box.scrollHeight <= box.clientHeight + 1 || getComputedStyle(box).overflowY === "visible") box = box.parentElement!; box.scrollTop += 8; }); await beat(page, 16); }
          await type(note, "What if the API has no rate for a code?"); await beat(page, 200);
          await page.evaluate(() => document.getElementById("film-cursor")?.remove());
          await note.press("Enter");
          await expect(page.getByText("What if the API has no rate")).toBeVisible();
        });
        await shoot(page, "changes", page.getByRole("dialog", { name: "Changes" }));
        await page.getByRole("dialog", { name: "Changes" }).getByRole("button", { name: "Close" }).click();
        await expect(page.getByRole("dialog", { name: "Changes" })).toHaveCount(0);
        const message = pane(page).locator("article.user").last();
        await message.hover(); await message.getByRole("button", { name: "Edit from here" }).click();
        await film(page, "edit-from-here", { x: 230, y: 488, width: 662, height: 334 }, async () => {
          const box = pane(page).getByRole("textbox", { name: "Message Claude" });
          await box.press("End");
          for (let i = " and add a test.".length; i--;) { await box.press("Backspace"); await beat(page, 22); }
          await type(box, ", but keep the old endpoint working too.");
          await click(page, pane(page).getByRole("checkbox", { name: "Also revert files" }));
        });
        await expect(pane(page).getByRole("checkbox", { name: "Also revert files" })).toBeChecked();
        await shoot(page, "edit-from-here");
      }
    } finally { await cleanUpSeeded(seed, app); }
  });
}

test("subagents", async () => {
  const { seed } = seedDemo("Midnight"), app = await launchApp(seed);
  try {
    const page = await open(app, "Midnight");
    await page.getByText("Launch checks").first().click();
    await expect(pane(page).getByRole("textbox", { name: "Message Claude" })).toBeVisible();
    await page.waitForTimeout(1500);
    await film(page, "subagents", { x: 220, y: 48, width: 1140, height: 500 }, async () => {
      await ask(page, "Check the store before launch. Split it between subagents.");
      await expect(pane(page)).toContainText("most serious first", LONG);
      await expect(page.getByText("900 ms down to 12 ms").first()).toBeVisible(LONG);
    });
    await shoot(page, "subagents");
  } finally { await cleanUpSeeded(seed, app); }
});

test("usage limit", async () => {
  const { seed } = seedDemo("Linen"), app = await launchApp(seed);
  try {
    const page = await open(app, "Linen");
    await film(page, "limit", { x: 396, y: 500, width: 788, height: 320 }, async () => {
      await ask(page, "Write the import guide and check every example.");
      const resume = pane(page).getByRole("button", { name: "Resume at reset" });
      await expect(resume).toBeVisible();
      await beat(page, 700);
      await click(page, resume);
    });
    await shoot(page, "limit");
  } finally { await cleanUpSeeded(seed, app); }
});

test("board", async () => {
  const { seed } = seedDemo("Sage", true), app = await launchApp(seed);
  try {
    const page = await open(app, "Sage", "text=Make checkout fast again");
    // As an agent does it, from the pane that has the card.
    const aya = async (...args: string[]) => {
      const env = { ...process.env, AYA_HOME: seed.ayaHome, AYA_SOCKET: join(seed.ayaHome, "aya.sock"), AYA_TERMINAL_ID: "sf-1" };
      await promisify(execFile)(resolve("bin/aya"), ["board", ...args, "--project", "storefront"], { env });
      await beat(page, 1100);
    };
    await film(page, "board", { x: 220, y: 48, width: 1140, height: 420 }, async () => {
      await aya("edit", "t-3", "--description", "Slower since #482.\n- [x] Find the cause\n- [x] Fetch tax rates in one request");
      await aya("move", "t-3", "review");
      await aya("move", "t-1", "in-progress");
      await aya("claim", "t-1");
      await aya("move", "t-5", "done");
    });
    await shoot(page, "board");
  } finally { await cleanUpSeeded(seed, app); }
});
