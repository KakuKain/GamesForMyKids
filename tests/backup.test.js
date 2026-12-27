import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { createBackup, readBackup, restoreBackup } from "../modules/backup.js";
import { createWork, record, moveCursor, canRedo } from "../modules/history.js";
import { openStudio } from "../modules/storage.js";
import { createDrafts } from "../modules/drafts.js";
import { planReplay } from "../modules/renderer.js";
import { createCanvas } from "@napi-rs/canvas";
globalThis.IDBKeyRange ??= IDBKeyRange;
function png(color) {
  const c = createCanvas(2, 2),
    ctx = c.getContext("2d");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 2, 2);
  return new Blob([c.toBuffer("image/png")], { type: "image/png" });
}
function picture() {
  const work = createWork("anna-simple");
  record(work, { type: "fill", region: "sky", color: "#ff7399" });
  return work;
}
const archive = async (works, art = []) =>
  readBackup((await createBackup({ works, art })).blob);

test("album round trip keeps compacted PNG base, fills, stroke coordinates, redo and legacy images", async () => {
  const w = picture();
  w.base.pixels = png("green");
  w.base.surface = { x: -10, y: 0, w: 360, h: 440 };
  w.inheritDetails = true;
  w.preview = "not needed";
  record(w, {
    type: "stroke",
    tool: "rainbow",
    region: "group:cape",
    width: 5,
    hue: 120,
    color: "#ffaa33",
    points: [
      [5.1, 10],
      [15, 20],
    ],
  });
  record(w, { type: "clear" });
  moveCursor(w, -1);
  const old = { id: 123, image: png("blue") };
  const entries = await archive([w, createWork("blank")], [old]);
  assert.equal(entries.length, 2);
  const db = new IDBFactory(),
    studio = await openStudio(db);
  assert.deepEqual(await restoreBackup(studio, entries), {
    added: 2,
    skipped: 0,
  });
  studio.close();
  const reopened = await openStudio(db);
  const copy = await reopened.forScene(w.scene);
  assert.notEqual(copy.id, w.id);
  assert.equal(copy.preview, undefined);
  assert.deepEqual(copy.actions, w.actions);
  assert.equal(copy.inheritDetails, true);
  assert.ok(canRedo(copy));
  assert.equal(planReplay(copy).strokes.length, 1);
  assert.deepEqual(copy.base.surface, w.base.surface);
  assert.match(copy.base.pixels, /^data:image\/png;base64,/);
  assert.deepEqual(
    await (await fetch(copy.base.pixels)).arrayBuffer(),
    await w.base.pixels.arrayBuffer(),
  );
  const list = await reopened.list();
  assert.equal(list.length, 2);
  assert.ok(list.find((a) => a.editable).hasContent);
  assert.deepEqual(
    await (await fetch(list.find((a) => !a.editable).image)).arrayBuffer(),
    await old.image.arrayBuffer(),
  );
  assert.deepEqual(await restoreBackup(reopened, entries), {
    added: 0,
    skipped: 2,
  });
});
test("same album, overlapping edits, deletion and concurrent reimports never overwrite local work", async () => {
  const db = new IDBFactory(),
    a = await openStudio(db),
    b = await openStudio(db);
  const w = picture();
  await a.save(w);
  const entries = await readBackup(
    (await createBackup(await a.snapshot())).blob,
  );
  assert.equal((await restoreBackup(b, entries)).added, 0);
  record(w, { type: "fill", region: "sky", color: "red" });
  await a.save(w);
  const both = await Promise.all([
    restoreBackup(a, entries),
    restoreBackup(b, entries),
  ]);
  assert.equal(both[0].added + both[1].added, 1);
  const copy = (await a.list()).find((x) => x.id !== w.id);
  assert.deepEqual((await a.active()).actions, w.actions);
  assert.equal((await a.get(copy.id)).actions.length, 1);
  await b.remove(copy.id);
  assert.equal((await restoreBackup(a, entries)).added, 1);
  assert.equal(await a.get(copy.id), undefined);
  assert.equal((await a.list()).length, 2);
});
test("legacy PNG timestamp conflicts preserve both images and skip exact duplicates", async () => {
  const studio = await openStudio(new IDBFactory());
  for (const color of ["red", "blue", "red"])
    await restoreBackup(
      studio,
      await archive([], [{ id: 125, image: png(color) }]),
    );
  assert.deepEqual(
    (await studio.list()).map((a) => a.id),
    [126, 125],
  );
  const entries = await readBackup(
    (await createBackup(await studio.snapshot())).blob,
  );
  assert.equal((await restoreBackup(studio, entries)).added, 0);
});
test("a failed draft remains exportable even without storage", async () => {
  const drafts = createDrafts(() => {}),
    w = picture();
  await drafts.save(null, w);
  const { blob, count } = await createBackup(
    { works: [], art: [] },
    drafts.snapshot(),
  );
  record(w, { type: "clear" });
  assert.equal(count, 1);
  assert.equal((await readBackup(blob))[0].work.cursor, 1);
  assert.equal(drafts.unsaved, true);
});
test("damaged, truncated, oversized and unsupported files are rejected before restore", async () => {
  const { blob } = await createBackup({
    works: [picture(), picture()],
    art: [],
  });
  for (const damage of [
    (data) => data.version++,
    (data) => data.entries.pop(),
    (data) => data.entries[1].item.work.cursor++,
    (data) => (data.format = "foreign"),
  ]) {
    const data = JSON.parse(await blob.text());
    damage(data);
    await assert.rejects(readBackup(new Blob([JSON.stringify(data)])));
  }
  await assert.rejects(readBackup(new Blob(["{"])));
  await assert.rejects(readBackup({ size: 64 * 1024 * 1024 + 1 }), {
    code: "backup-size",
  });
  await assert.rejects(
    archive([], [{ id: 1, image: "https://example.com/image.png" }]),
  );
});
test("unsafe paint, scene names and malformed points cannot be restored", async () => {
  for (const change of [
    (w) => (w.scene = "../bad"),
    (w) => (w.actions[0].color = "url(https://example.com)"),
    (w) => (w.cursor = -1),
    (w) =>
      record(w, {
        type: "stroke",
        tool: "pen",
        color: "red",
        width: 2,
        points: [[null, 1]],
      }),
  ]) {
    const w = picture();
    change(w);
    await assert.rejects(archive([w]));
  }
});
test("a failed second write rolls back pictures and summaries together", async () => {
  const studio = await openStudio(new IDBFactory()),
    entries = await archive([picture(), picture()]);
  entries[1].work.bad = () => {};
  await assert.rejects(studio.restore(entries));
  assert.deepEqual(await studio.list(), []);
  assert.equal(await studio.active(), null);
});

test("only a complete, valid PNG backup is offered for download", async () => {
  const w = picture();
  w.base.pixels = new Blob(["truncated"], { type: "image/png" });
  await assert.rejects(createBackup({ works: [w], art: [] }));
  await assert.rejects(
    createBackup({
      works: [],
      art: [{ id: 1, image: "data:image/png;base64,YQ==" }],
    }),
  );
});
test("a new backup can restore the archived version again after editing its copy", async () => {
  const studio = await openStudio(new IDBFactory()),
    entries = await archive([picture()]);
  await restoreBackup(studio, entries);
  const edit = await studio.forScene("anna-simple");
  record(edit, { type: "fill", region: "sky", color: "orange" });
  await studio.save(edit);
  assert.equal((await restoreBackup(studio, entries)).added, 1);
  assert.equal((await restoreBackup(studio, entries)).added, 0);
  assert.equal((await studio.get(edit.id)).actions.at(-1).color, "orange");
});
