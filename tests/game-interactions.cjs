// Optional browser regression suite. Run from the repository root with
// Playwright and its Chromium and WebKit browsers installed.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, webkit } = require("playwright");
const key = "little-playground.restaurant";

async function restaurant(page, n) {
  const { generateDay, solve } = await import("../modules/restaurant.js");
  await page.evaluate(
    ({ key, n }) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          level: 1,
          unlocked: 1,
          mode: "adult",
          adult: { level: n, unlocked: n },
        }),
      );
      // Skip only the waiting time for meals, keeping the normal event order.
      const timer = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...args) =>
        timer(fn, [400, 900, 1000].includes(ms) ? 0 : ms, ...args);
    },
    { key, n },
  );
  await page.click('[data-game="restaurant"]');
  const game = page.locator("#game-restaurant");
  await game.locator(".restaurant-stack").first().waitFor();
  const moves = solve(generateDay(n, "adult"));
  await game.evaluate(async (root, moves) => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 10));
    const undo = root.querySelector(".game-undo");
    for (const [i, stack] of moves.entries()) {
      const button = root.querySelector('[data-stack="' + stack + '"]');
      if (!button || button.disabled)
        throw Error("Missing ingredient at move " + i);
      button.click();
      if (i === moves.length - 1) break;
      for (let tries = 0; undo.disabled; tries++) {
        if (tries > 200) throw Error("Input stayed locked at move " + i);
        await wait();
      }
    }
  }, moves);
  const next = generateDay(n + 1, "adult");
  await page.waitForFunction(
    ({ key, n, count, animal }) => {
      const root = document.querySelector("#game-restaurant");
      return (
        JSON.parse(localStorage.getItem(key)).adult.level === n + 1 &&
        root.querySelectorAll(".restaurant-stack").length === count &&
        root
          .querySelector(".restaurant-animal img")
          ?.src.endsWith("animal-" + animal + ".webp") &&
        root.querySelectorAll(".restaurant-animal img").length === 2
      );
    },
    { key, n, count: next.stacks.length, animal: next.customers[0].animal },
  );
  const snapshot = () =>
    game.evaluate((root) =>
      [
        ...root.querySelectorAll(
          ".restaurant-animal img,.restaurant-bubble img,.restaurant-stack img,.restaurant-tray-place img",
        ),
      ].map((i) => i.src),
    );
  const continued = await snapshot();
  assert.ok(await game.locator(".game-win").isHidden());
  assert.ok(await game.locator(".game-undo").isDisabled());
  await game.locator(".game-restart").click();
  assert.deepEqual(
    await snapshot(),
    continued,
    "restarting must restore the same customers, orders and ingredient stacks",
  );
  await page.reload();
  await page.click('[data-game="restaurant"]');
  await game.locator(".restaurant-stack").first().waitFor();
  assert.deepEqual(
    await snapshot(),
    continued,
    "reopening must restore the same day",
  );
}

async function interruptMeal(page) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate((key) => localStorage.removeItem(key), key);
  await page.click('[data-game="restaurant"]');
  const game = page.locator("#game-restaurant");
  await game.locator(".restaurant-stack").first().waitFor();
  const { generateLevel, solve, start, tap } = await import(
    "../modules/restaurant.js"
  );
  const level = generateLevel(1),
    moves = [];
  let state = start(level);
  for (const stack of solve(level)) {
    moves.push(stack);
    state = tap(level, state, { stack }).state;
    if (state.served) break;
  }
  const snapshot = () =>
    game.evaluate((root) =>
      [
        ...root.querySelectorAll(
          ".restaurant-stack img,.restaurant-slot.filled img",
        ),
      ].map((img) => img.src),
    );
  const initial = await snapshot();
  await game.evaluate((root, stack) => {
    root.querySelector('[data-stack="' + stack + '"]').click();
    root.querySelector(".game-undo").click();
  }, moves[0]);
  await page.waitForTimeout(360);
  assert.deepEqual(await snapshot(), initial);
  await game.evaluate((root, moves) => {
    for (const stack of moves)
      root.querySelector('[data-stack="' + stack + '"]').click();
    if (!root.querySelector(".game-undo").disabled)
      throw Error("Expected a serving animation");
    root.querySelector(".game-back").click();
  }, moves);
  await page.waitForSelector("body:not(.at-game)");
  assert.equal(await page.locator(".restaurant-flying").count(), 0);
  await page.click('[data-game="restaurant"]');
  assert.ok(await game.locator(".game-undo").isEnabled());
  await game.locator(".game-restart").click();
  await page.waitForTimeout(2200);
  assert.deepEqual(await snapshot(), initial);
  assert.ok(await game.locator(".game-undo").isDisabled());
}

async function blocks(page) {
  await page.click('[data-game="blocks"]');
  const game = page.locator("#game-blocks");
  await game.locator(".blocks-block").first().waitFor();
  for (const action of ["restart", "undo", "win"]) {
    const board = await game.locator(".blocks-board").boundingBox();
    const x = board.x + (board.width * 2.5) / 6;
    await page.mouse.move(x, board.y + (board.height * 3.5) / 6);
    await page.mouse.down();
    await page.mouse.move(x, board.y + board.height / 12, { steps: 5 });
    await page.mouse.up();
    assert.equal(await game.locator(".blocks-block:not(.leaving)").count(), 0);
    if (action !== "win")
      await game.locator(".game-" + action).evaluate((b) => b.click());
    await page.waitForTimeout(400);
    assert.equal(await game.locator(".game-win").isVisible(), action === "win");
    assert.equal(
      await game.locator(".blocks-block").count(),
      action === "win" ? 0 : 1,
    );
  }
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      // Files and storage stay in an isolated context. No live site is used.
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
      });
      await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== "http://localhost") return route.abort();
        return route.fulfill({
          path: path.join(
            process.cwd(),
            url.pathname === "/" ? "index.html" : url.pathname,
          ),
        });
      });
      const errors = [];
      for (const day of [1, 10, 30, "interrupt", null]) {
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        page.on("pageerror", (err) => errors.push(err.message));
        await page.goto("http://localhost/");
        if (day === "interrupt") await interruptMeal(page);
        else if (day) await restaurant(page, day);
        else await blocks(page);
        assert.deepEqual(errors, []);
        console.log(
          "PASS",
          engine.name(),
          day ? "restaurant day " + day : "blocks restart, undo and win",
        );
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
