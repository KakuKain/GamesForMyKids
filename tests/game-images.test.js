import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import sharp from "sharp";
import { COLORS } from "../modules/blocks.js";
import { INGREDIENTS, DISHES, ANIMALS } from "../modules/restaurant.js";
import { ART_CATEGORIES, ART_METADATA } from "../assets/coloring/catalog.js";

const read = (file) => fs.readFileSync(file, "utf8");
const shell = new Set(
  JSON.parse(read("offline-shell.js").match(/SHELL_FILES=(\[.*\]);/)[1]),
);
async function decode(file) {
  const path = file.split("?")[0];
  assert.ok(fs.existsSync(path), path);
  const { info } = await sharp(path)
    .resize(8, 8, { fit: "inside" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.ok(info.width && info.height, path);
}

test("game sprites, room backgrounds, covers and controls decode and ship offline", async () => {
  const files = new Set(ART_CATEGORIES.map((c) => c.cover));
  for (const file of [
    "app.js",
    "index.html",
    "modules/game-blocks.js",
    "modules/game-restaurant.js",
    ...fs
      .readdirSync("styles")
      .filter((f) => f.endsWith(".css"))
      .map((f) => "styles/" + f),
  ]) {
    for (const [url] of read(file).matchAll(
      /assets\/(?:games|ui)\/[\w/-]+\.(?:webp|png|svg)/g,
    ))
      files.add(url);
  }
  for (const color of COLORS)
    for (const pose of ["head", "sitting", "lying"])
      files.add(`assets/games/blocks/cat-${color}-${pose}.webp`);
  for (const animal of Object.keys(ANIMALS))
    files.add(`assets/games/restaurant/animal-${animal}.webp`);
  for (const food of Object.keys({ ...INGREDIENTS, ...DISHES }))
    files.add(`assets/games/restaurant/food-${food}.webp`);
  files.add("assets/games/restaurant/tool-cooker.webp");
  for (const path of files) {
    assert.ok(shell.has("./" + path), path + " missing from offline shell");
    await decode(path);
  }
});
test("every coloring sheet has a decodable thumbnail", async () => {
  for (const { thumb } of Object.values(ART_METADATA)) await decode(thumb);
});

import { installImageRecovery } from "../modules/assets.js";
test("broken game images retry once and recover on reconnect without a retry loop", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = {},
    listen = (name, fn) => (events[name] = fn);
  let retries = 0;
  const img = {
    tagName: "IMG",
    naturalWidth: 0,
    isConnected: true,
    getAttribute: () => "assets/games/blocks/cat-pink-head.webp",
    get src() {
      return "https://example.test/" + this.getAttribute();
    },
    set src(url) {
      assert.equal(url, this.getAttribute() + "?imageRetry=" + (retries + 1));
      retries++;
    },
  };
  installImageRecovery(
    { addEventListener: listen, querySelectorAll: () => [img] },
    { addEventListener: listen, navigator: { onLine: true } },
  );
  events.error({ target: img });
  t.mock.timers.tick(800);
  events.error({ target: img });
  t.mock.timers.tick(800);
  assert.equal(retries, 1);
  events.online();
  assert.equal(retries, 2);
  img.naturalWidth = 64;
  events.online();
  assert.equal(retries, 2);
});
