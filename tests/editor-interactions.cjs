// Optional Playwright suite. Real service workers require a local HTTP origin.
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit } = require("playwright");
const old = "/little-art-studio/",
  current = "/GamesForMyKids/";
let disconnected = false,
  seedWorker = false;
const server = http.createServer((req, res) => {
  if (disconnected) return req.socket.destroy();
  const url = new URL(req.url, "http://localhost").pathname;
  const legacy = url.startsWith(old);
  const file = url.slice((legacy ? old : current).length) || "index.html";
  if (url === old + "seed.html") {
    res.setHeader("Content-Type", "text/html");
    return res.end("<title>Seed</title>");
  }
  if (seedWorker && url === old + "sw.js") {
    res.writeHead(200, {
      "Content-Type": "text/javascript",
      "Cache-Control": "no-store",
    });
    return res.end(
      'self.addEventListener("activate", e=>e.waitUntil(self.clients.claim()))',
    );
  }
  const types = {
    ".js": "text/javascript",
    ".html": "text/html",
    ".json": "application/json",
    ".css": "text/css",
    ".woff2": "font/woff2",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".png": "image/png",
  };
  const type = types[path.extname(file)];
  if (
    !type ||
    !(legacy
      ? /^(index\.html|sw\.js)$/.test(file)
      : url.startsWith(current) &&
        /^(assets\/|modules\/|styles\/|[\w.-]+$)/.test(file))
  )
    return res.writeHead(404).end();
  fs.readFile(
    path.join(__dirname, "..", legacy ? "compat/little-art-studio" : "", file),
    (err, data) => {
      if (err) return res.writeHead(404).end();
      res
        .writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" })
        .end(data);
    },
  );
});
async function run(engine) {
  const browser = await engine.launch();
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    const page = await browser.newPage({
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + old + "seed.html");
    seedWorker = true;
    const id = await page.evaluate(async () => {
      await navigator.serviceWorker.register("./sw.js");
      await navigator.serviceWorker.ready;
      const { openStudio } = await import("/GamesForMyKids/modules/storage.js");
      const { createWork, record } = await import(
        "/GamesForMyKids/modules/history.js"
      );
      const studio = await openStudio(),
        w = createWork("anna-simple");
      record(w, { type: "fill", region: "sky", color: "#123456" });
      await studio.save(w);
      localStorage.setItem(
        "little-playground.blocks",
        JSON.stringify({ level: 7, unlocked: 11 }),
      );
      return w.id;
    });
    seedWorker = false;
    await page.goto(base + old);
    const game = '[data-game="coloring"]';
    await page.waitForSelector(game);
    assert.equal(page.url(), base + old);
    await page.waitForLoadState("load");
    disconnected = true;
    await page.reload();
    await page.waitForSelector(game);
    assert.equal(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("little-playground.blocks")).level,
      ),
      7,
    );
    disconnected = false;
    await page.tap(game);
    await page.tap('[data-category="princess"]');
    await page.tap('[data-scene="anna-simple"]');
    await page.waitForSelector('#coloring [data-region="sky"][fill="#123456"]');
    assert.equal(
      await page
        .locator('#coloring [data-region^="detail-"]')
        .first()
        .getAttribute("fill"),
      "none",
    );
    assert.equal(
      await page.evaluate(
        async () =>
          (
            await (
              await (
                await import("/GamesForMyKids/modules/storage.js")
              ).openStudio()
            ).forScene("anna-simple")
          ).id,
      ),
      id,
    );
    console.log(
      engine.name(),
      "legacy offline restart, work and progress PASS",
    );
    await page.goto(base + current);
    await page.waitForSelector(game);
    for (const width of [320, 600, 768, 1024, 390]) {
      await page.setViewportSize({ width, height: Math.max(width + 250, 844) });
      const sizes = await page.locator("#home-grid img").evaluateAll((imgs) =>
        imgs.map((img) => {
          const r = img.getBoundingClientRect(),
            b = img.parentElement.getBoundingClientRect();
          return [
            r.width,
            r.height,
            r.left >= b.left &&
              r.right <= b.right &&
              r.top >= b.top &&
              r.bottom <= b.bottom,
          ];
        }),
      );
      assert.ok(
        sizes.length &&
          sizes.every(
            ([w, h, inside]) =>
              inside &&
              w > 0 &&
              Math.abs(w - h) < 1 &&
              w <= (width < 600 ? 106 : 164),
          ),
        JSON.stringify({ width, sizes }),
      );
    }
    await page.tap(game);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      );
    });
    assert.ok(
      await page.evaluate(
        () =>
          [...document.fonts].some(
            (f) => f.family.includes("Bopomofo") && f.status === "loaded",
          ) &&
          [...document.querySelectorAll("#home-grid button span")].every(
            (s) => s.scrollWidth <= s.parentElement.clientWidth,
          ),
      ),
    );
    if (process.env.QA_SCREEN)
      await page.screenshot({
        path: "/private/tmp/categories-" + engine.name() + ".png",
      });
    await page.tap('[data-category="princess"]');
    await page.tap('[data-scene="elsa-simple"]');
    await page.waitForSelector('#coloring [data-region^="detail-"]');
    await page.tap("#fill");
    const point = await page.evaluate(() => {
      const paths = [
        ...document.querySelectorAll('#coloring [data-region^="detail-"]'),
      ];
      for (const el of paths.sort(
        (a, b) => b.getBBox().width - a.getBBox().width,
      )) {
        const r = el.getBoundingClientRect();
        for (let y = Math.ceil(r.top) + 1; y < r.bottom; y++)
          for (let x = Math.ceil(r.left) + 1; x < r.right; x++)
            if (
              x > 65 &&
              x < innerWidth - 65 &&
              document.elementFromPoint(x, y) === el
            )
              return { x, y, key: el.dataset.region };
      }
    });
    assert.ok(point, "find a tappable detail");
    await page.evaluate(({ x, y }) => {
      const surface = document.getElementById("sheet-view");
      const send = (type, id, d) =>
        surface.dispatchEvent(
          new PointerEvent("pointer" + type, {
            pointerType: "touch",
            bubbles: true,
            pointerId: id,
            isPrimary: id === 1,
            clientX: x + d,
            clientY: y,
            button: 0,
          }),
        );
      send("down", 1, -20);
      send("down", 2, 20);
      send("move", 1, -60);
      send("move", 2, 60);
      send("up", 2, 60);
      send("up", 1, -60);
    }, point);
    const zoom = () =>
      page.locator("#sheet-view").evaluate((el) => el.style.transform);
    assert.match(await zoom(), /scale\(3\)/);
    assert.ok(await page.isDisabled("#undo"));
    await page.touchscreen.tap(point.x, point.y);
    const detail = page.locator('#coloring [data-region="' + point.key + '"]');
    assert.notEqual(await detail.getAttribute("fill"), "white");
    assert.equal(
      await page.locator('#coloring [data-region="sky"]').getAttribute("fill"),
      "white",
    );
    await page.tap("#undo");
    await page.waitForSelector(
      '#coloring [data-region="' + point.key + '"][fill="white"]',
    );
    assert.match(await zoom(), /scale\(3\)/);
    await page.tap("#pen");
    await page.touchscreen.tap(point.x, point.y);
    await page.waitForSelector("#undo:enabled");
    const ink = () =>
      page.locator("#drawing").evaluate((canvas) => {
        const pixels = canvas
          .getContext("2d")
          .getImageData(0, 0, canvas.width, canvas.height).data;
        return pixels.some((v, i) => i % 4 === 3 && v > 0);
      });
    assert.ok(await ink(), "zoomed pencil touches the detail");
    await page.tap("#undo");
    await page.waitForSelector("#undo:disabled");
    assert.equal(await ink(), false);
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "portrait, Bopomofo, pinch, independent fill and undo PASS",
    );
  } finally {
    await browser.close();
  }
}
server.listen(0, "127.0.0.1", async () => {
  try {
    for (const engine of [chromium, webkit]) await run(engine);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
