import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ART_METADATA } from "../assets/coloring/catalog.js";
test("independent paint pockets retain stable IDs and stay under the ink", () => {
  const details = JSON.parse(fs.readFileSync("scripts/fill-details.json"));
  for (const [id, paths] of Object.entries(details)) {
    const bundle = JSON.parse(fs.readFileSync(ART_METADATA[id].bundle));
    assert.equal(bundle.regions.length, ART_METADATA[id].regionCount);
    const ids = new Set(bundle.regions.map((r) => r.id));
    for (const [key, path] of Object.entries(paths)) {
      assert.ok(ids.has(key), id + " " + key);
      assert.ok(bundle.paint.includes('data-region="' + key + '"'));
      assert.ok(bundle.paint.includes('d="' + path + '"'));
      assert.ok(!bundle.lines.includes(key));
    }
  }
});
