// Optional Playwright test. The two contexts share only the downloaded file.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
async function run(engine) {
  const browser = await engine.launch();
  const errors = [];
  async function open(width) {
    const page = await browser.newPage({
      viewport: { width, height: 740 },
      acceptDownloads: true,
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(9000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "blob:") return route.continue();
      if (url.origin !== "http://localhost") return route.abort();
      return route.fulfill({
        path: path.join(
          process.cwd(),
          url.pathname === "/" ? "index.html" : url.pathname,
        ),
      });
    });
    await page.goto("http://localhost/");
    await page.waitForSelector('[data-game="coloring"]');
    await page.locator("#settings-open").press("Enter");
    await page.waitForSelector("#about-modal[open]");
    await page.waitForFunction(() =>
      document.querySelector("#offline-status").textContent.includes("/"),
    );
    assert.ok(
      await page
        .locator("#about-modal")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    return page;
  }
  try {
    const src = await open(390);
    await src.evaluate(async () => {
      const { openStudio } = await import("/modules/storage.js");
      const { createWork, record } = await import("/modules/history.js");
      const studio = await openStudio(),
        work = createWork("anna-simple");
      record(work, { type: "fill", region: "sky", color: "#123456" });
      await studio.save(work);
      const canvas = document.createElement("canvas");
      canvas.getContext("2d").fillRect(2, 2, 4, 4);
      const blank = createWork("blank");
      blank.base.pixels = await new Promise((r) => canvas.toBlob(r));
      await studio.save(blank);
      localStorage.setItem("little-playground.blocks", "source-progress");
    });
    const event = src.waitForEvent("download");
    await src.click("#backup-export");
    const download = await event;
    assert.ok(download.suggestedFilename().endsWith(".json"));
    const file = await download.path();
    const dst = await open(320);
    await dst.evaluate(() =>
      localStorage.setItem("little-playground.blocks", "target-progress"),
    );
    const status = async (text) =>
      dst.waitForFunction(
        (s) => document.getElementById("backup-status").textContent.includes(s),
        text,
      );
    async function restore(accept) {
      dst.once("dialog", (d) => (accept ? d.accept() : d.dismiss()));
      const chooser = dst.waitForEvent("filechooser");
      await dst.click("#backup-import");
      await (await chooser).setFiles(file);
    }
    await dst.setInputFiles("#backup-file", {
      name: "bad.json",
      mimeType: "application/json",
      buffer: Buffer.from("{}"),
    });
    await status("操作未完成");
    await restore(false);
    await status("已取消");
    const count = () =>
      dst.evaluate(
        async () =>
          (
            await (
              await (await import("/modules/storage.js")).openStudio()
            ).list()
          ).length,
      );
    assert.equal(await count(), 0);
    await restore(true);
    await status("已還原 2");
    await restore(true);
    await status("跳過 2");
    assert.equal(await count(), 2);
    await dst.selectOption("#offline-category", "ocean");
    await dst.click("#offline-download");
    await status("已下載這個分類");
    await dst.waitForSelector("#offline-remove:enabled");
    dst.once("dialog", (d) => d.dismiss());
    await dst.click("#offline-remove");
    assert.ok(await dst.isEnabled("#offline-remove"));
    dst.once("dialog", (d) => d.accept());
    await dst.click("#offline-remove");
    await status("已移除");
    await dst.waitForSelector("#offline-remove:disabled");
    assert.equal(await count(), 2);
    assert.equal(
      await dst.evaluate(() =>
        localStorage.getItem("little-playground.blocks"),
      ),
      "target-progress",
    );
    await dst.reload();
    await dst.click('[data-game="coloring"]');
    await dst.click("#gallery");
    await dst.waitForSelector("#artworks button");
    assert.equal(await dst.locator("#artworks img").count(), 2);
    await dst.click(
      '#artworks button[aria-label^="繼續畫："]:has(img[alt="我的畫作"])',
    );
    await dst.waitForSelector("#drawing");
    assert.ok(
      await dst.locator("#drawing").evaluate((c) =>
        c
          .getContext("2d")
          .getImageData(0, 0, c.width, c.height)
          .data.some((v) => v),
      ),
    );
    await dst.click("#editor-back");
    await dst.click("#gallery");
    await dst.click(
      '#artworks button[aria-label^="繼續畫："]:not(:has(img[alt="我的畫作"]))',
    );
    await dst.waitForSelector('#coloring [data-region="sky"][fill="#123456"]');
    await dst.click("#undo");
    await dst.waitForSelector('#coloring [data-region="sky"][fill="white"]');
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      engine.name(),
      "backup transfer, cancel, duplicates, cleanup, album, edit and undo",
    );
  } finally {
    await browser.close();
  }
}
(async () => {
  for (const engine of [chromium, webkit]) await run(engine);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
