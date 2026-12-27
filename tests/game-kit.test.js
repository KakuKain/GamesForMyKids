import test from "node:test";
import assert from "node:assert/strict";
import { createLevelCache } from "../modules/level-cache.js";
import { loadProgress, saveProgress } from "../modules/game-kit.js";

test("the level cache evicts the least recently used entry and refreshes replacements", () => {
  const cache = createLevelCache(2);
  cache.set("kids:1", { n: 1 });
  cache.set("adult:1", { n: 2 });
  assert.equal(cache.get("kids:1").n, 1);
  cache.set("kids:2", { n: 3 });
  assert.equal(cache.get("adult:1"), undefined);
  cache.set("kids:1", { n: 4 });
  cache.set("adult:3", { n: 5 });
  assert.equal(cache.get("kids:2"), undefined);
  assert.equal(cache.get("kids:1").n, 4);
  assert.equal(cache.get("adult:3").n, 5);
});

test("progress repairs only the damaged mode and keeps valid unlocked levels", (t) => {
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => values.get(key),
      setItem: (key, value) => values.set(key, value),
    },
  });
  t.after(() => delete globalThis.localStorage);
  const good = {
    level: 7,
    unlocked: 21,
    mode: "adult",
    adult: { level: 31, unlocked: 31 },
  };
  saveProgress("game", good);
  assert.deepEqual(loadProgress("game"), good);
  saveProgress("game", { ...good, level: 0, unlocked: -2 });
  assert.deepEqual(loadProgress("game"), { ...good, level: 1, unlocked: 1 });
  saveProgress("game", { ...good, adult: { level: -1, unlocked: 4 } });
  assert.deepEqual(loadProgress("game"), {
    ...good,
    adult: { level: 1, unlocked: 4 },
  });
  saveProgress("game", { ...good, adult: { level: 31, unlocked: 2 } });
  assert.deepEqual(loadProgress("game"), good);
  values.set("game", "bad json");
  assert.deepEqual(loadProgress("game"), { level: 1, unlocked: 1 });
});
