import test from "node:test";
import assert from "node:assert/strict";
import { ART_METADATA } from "../assets/coloring/catalog.js";
import {
  pruneArtCache,
  categoryStatus,
  artworkURLs,
} from "../modules/offline.js";

const ROOT = new URL("../", import.meta.url);
const entries = new Map();
const resolve = (r) => new URL(typeof r === "string" ? r : r.url, ROOT).href;
globalThis.caches = {
  open: async () => ({
    keys: async () => [...entries.keys()].map((url) => ({ url })),
    match: async (r) => entries.get(resolve(r)),
    put: async (r, value) => entries.set(resolve(r), value),
    delete: async (r) => entries.delete(resolve(r)),
  }),
};
const put = (path) => entries.set(new URL(path, ROOT).href, new Response("x"));
const has = (path) => entries.has(new URL(path, ROOT).href);

test("only artwork with a cached replacement is pruned", async () => {
  const [kittyBundle, kittyThumb] = artworkURLs("kitty");
  put(kittyBundle);
  put(kittyThumb);
  put("assets/coloring/prepared/kitty.json?rev=outdated");
  put("assets/coloring/thumbs/kitty.webp?rev=outdated");
  put("assets/coloring/kitty.svg?rev=47");
  // No current Elsa bundle yet: the outdated copy must still open offline.
  put("assets/coloring/prepared/elsa-simple.json?rev=outdated");
  put("assets/coloring/elsa-simple.svg?rev=47");
  // A retired sheet that old drafts may reference.
  put("assets/coloring/anna.svg?rev=44");
  assert.equal(ART_METADATA.anna, undefined);
  assert.equal(await pruneArtCache(), 3);
  assert.ok(has(kittyBundle) && has(kittyThumb));
  assert.ok(!has("assets/coloring/prepared/kitty.json?rev=outdated"));
  assert.ok(!has("assets/coloring/thumbs/kitty.webp?rev=outdated"));
  assert.ok(!has("assets/coloring/kitty.svg?rev=47"));
  assert.ok(has("assets/coloring/prepared/elsa-simple.json?rev=outdated"));
  assert.ok(has("assets/coloring/elsa-simple.svg?rev=47"));
  assert.ok(has("assets/coloring/anna.svg?rev=44"));
  assert.equal(await pruneArtCache(), 0);
});

test("a sheet counts as offline-ready only with its current bundle and thumbnail", async () => {
  entries.clear();
  const [bundle, thumb] = artworkURLs("dolphin");
  put(bundle);
  assert.equal((await categoryStatus("ocean")).ready, 0);
  put(thumb);
  assert.equal((await categoryStatus("ocean")).ready, 1);
});

test("warming the gallery skips cached thumbnails, tolerates failures and never downloads artwork", async (t) => {
  const { cacheThumbnails } = await import("../modules/offline.js");
  entries.clear();
  const thumbs = Object.values(ART_METADATA).map((meta) => meta.thumb);
  put(thumbs[0]);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    requests.push(url);
    if (url === thumbs[1]) throw Error("offline");
    if (url === thumbs[2]) return new Response("error page");
    return new Response("image", { headers: { "content-type": "image/webp" } });
  });
  await cacheThumbnails();
  assert.deepEqual(new Set(requests), new Set(thumbs.slice(1)));
  assert.ok(
    has(thumbs[0]) && !has(thumbs[1]) && !has(thumbs[2]) && has(thumbs.at(-1)),
  );
  assert.equal((await categoryStatus("ocean")).ready, 0);
});

test("category cleanup removes full bundles across revisions only in this installation", async () => {
  const { categorySpace, removeCategory } = await import(
    "../modules/offline.js"
  );
  entries.clear();
  const [bundle, thumb] = artworkURLs("dolphin");
  const outdated = bundle.split("?")[0] + "?rev=old";
  const keep = [
    thumb,
    artworkURLs("kitty")[0],
    "assets/coloring/anna.svg",
    "../other/" + bundle,
    "assets/coloring/prepared/retired.json",
    "./index.html",
  ];
  [bundle, outdated, ...keep].forEach(put);
  assert.deepEqual(await categorySpace("ocean"), { files: 2, bytes: 2 });
  await removeCategory("ocean");
  assert.ok(keep.every(has));
  assert.ok(!has(bundle) && !has(outdated));
  assert.deepEqual(await categorySpace("ocean"), { files: 0, bytes: 0 });
});

test("failed download waits for other cache writes before cleanup can run", async (t) => {
  const { downloadCategory } = await import("../modules/offline.js");
  entries.clear();
  let calls = 0,
    finished = false;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) throw Error("first download failed");
    await new Promise((r) => setTimeout(r, 15));
    finished = true;
    return new Response("unavailable", { status: 503 });
  });
  await assert.rejects(
    downloadCategory("ocean", () => {}),
    /first download failed/,
  );
  assert.equal(finished, true);
});
