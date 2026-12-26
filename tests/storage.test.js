import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
globalThis.IDBKeyRange ??= IDBKeyRange;
import { openStudio } from "../modules/storage.js";
import { createWork, record } from "../modules/history.js";
function legacyDB(indexed) {
  return new Promise((resolve, reject) => {
    const request = indexed.open("little-art-studio", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("state");
      request.result.createObjectStore("art", { keyPath: "id" });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result,
        tx = db.transaction(["state", "art"], "readwrite");
      tx.objectStore("state").put(
        {
          scene: "anna-simple",
          assetVersion: 44,
          fills: [["simple-cape", "pink"]],
          pixels: "data:image/png;base64,YQ==",
        },
        "current",
      );
      tx.objectStore("art").put({ id: 123, image: "legacy-png" });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    };
  });
}
test("v1 draft migration is idempotent and preserves legacy album", async () => {
  const indexed = new IDBFactory();
  await legacyDB(indexed);
  let studio = await openStudio(indexed),
    work = await studio.active();
  assert.equal(work.scene, "anna-simple");
  assert.deepEqual(work.base.fills, [["simple-cape", "pink"]]);
  assert.ok(work.base.pixels instanceof Blob);
  const id = work.id;
  studio.close();
  studio = await openStudio(indexed);
  assert.equal((await studio.active()).id, id);
  assert.ok(
    (await studio.list()).some((i) => i.id === 123 && i.image === "legacy-png"),
  );
  studio.close();
});
test("editable documents and undo cursor survive reopening without album duplicates", async () => {
  const indexed = new IDBFactory();
  let studio = await openStudio(indexed);
  const a = createWork("anna-simple"),
    b = createWork("kitty");
  record(a, {
    type: "stroke",
    tool: "pen",
    region: "group:cape",
    width: 6,
    points: [
      [1, 2],
      [3, 4],
    ],
  });
  a.preview = new Blob(["thumbnail"]);
  await studio.save(a);
  await studio.save(a);
  await studio.save(b);
  studio.close();
  studio = await openStudio(indexed);
  assert.equal((await studio.active()).scene, "kitty");
  assert.equal((await studio.forScene("anna-simple")).cursor, 1);
  assert.equal((await studio.list()).length, 2);
  assert.equal((await studio.get(a.id)).actions[0].points.length, 2);
  studio.close();
});
test("a removed work leaves the album and is not opened again", async () => {
  const indexed = new IDBFactory();
  let studio = await openStudio(indexed);
  const a = createWork("kitty"),
    b = createWork("anna-simple");
  record(a, { type: "fill", region: "sky", color: "#ff7399" });
  await studio.save(b);
  await studio.save(a);
  await studio.remove(a.id);
  assert.deepEqual(
    (await studio.list()).map((i) => i.id),
    [b.id],
  );
  assert.equal(await studio.get(a.id), undefined);
  studio.close();
  studio = await openStudio(indexed);
  assert.equal(
    await studio.active(),
    null,
    "the removed work was the active one",
  );
  studio.close();
});
test("an older album summary is worked out again with the current rules", async () => {
  const indexed = new IDBFactory();
  let studio = await openStudio(indexed);
  const work = createWork("kitty");
  record(work, { type: "fill", region: "sky", color: "#ff7399" });
  work.cursor = 0;
  await studio.save(work);
  studio.close();
  // An older release counted any action, even an undone one.
  await new Promise((resolve) => {
    const request = indexed.open("little-art-studio");
    request.onsuccess = () => {
      const tx = request.result.transaction("state", "readwrite");
      tx.objectStore("state").put(
        {
          id: work.id,
          scene: "kitty",
          updatedAt: 1,
          preview: null,
          hasContent: true,
        },
        "summary:" + work.id,
      );
      tx.oncomplete = () => {
        request.result.close();
        resolve();
      };
    };
  });
  studio = await openStudio(indexed);
  assert.equal((await studio.list())[0].hasContent, false);
  studio.close();
});
test("blocked upgrades report recovery and close a late connection without losing the draft", async () => {
  const indexed = new IDBFactory();
  await legacyDB(indexed);
  const old = await new Promise((resolve) => {
    const request = indexed.open("little-art-studio", 1);
    request.onsuccess = () => resolve(request.result);
  });
  let pending;
  await assert.rejects(
    openStudio({
      open(...args) {
        pending = indexed.open(...args);
        return pending;
      },
    }),
    (error) =>
      error.code === "storage-blocked" && /重新整理/.test(error.message),
  );
  const closed = new Promise((resolve) =>
    pending.addEventListener("success", resolve),
  );
  old.close();
  await closed;
  assert.throws(() => pending.result.transaction("state"), {
    name: "InvalidStateError",
  });
  const recovered = await openStudio(indexed);
  assert.equal((await recovered.active()).scene, "anna-simple");
  assert.ok((await recovered.list()).some((art) => art.id === 123));
  recovered.close();
});
test("the album reads light summaries, including works saved before summaries existed", async () => {
  const indexed = new IDBFactory();
  let studio = await openStudio(indexed);
  const drawn = createWork("anna-simple"),
    empty = createWork("kitty");
  record(drawn, { type: "fill", region: "sky", color: "pink" });
  await studio.save(drawn);
  await studio.save(empty);
  studio.close();
  // A work written by an older release has no summary yet.
  const older = createWork("elsa-simple");
  older.preview = new Blob(["thumb"]);
  await new Promise((resolve, reject) => {
    const request = indexed.open("little-art-studio", 2);
    request.onsuccess = () => {
      const tx = request.result.transaction("works", "readwrite");
      tx.objectStore("works").put(older);
      tx.oncomplete = () => {
        request.result.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
  studio = await openStudio(indexed);
  const list = await studio.list();
  assert.equal(list.length, 3);
  for (const item of list) {
    assert.equal(item.editable, true);
    assert.equal(item.actions, undefined, "summaries omit strokes");
  }
  const byScene = Object.fromEntries(list.map((i) => [i.scene, i]));
  assert.equal(byScene["anna-simple"].hasContent, true);
  assert.equal(byScene.kitty.hasContent, false);
  assert.ok(byScene["elsa-simple"].preview instanceof Blob);
  assert.equal((await studio.get(older.id)).id, older.id);
  assert.equal((await studio.list()).length, 3, "migration runs once");
  studio.close();
});
test("a newer tab's upgrade closes this connection with an explainable code, not a storage-full error", async () => {
  const indexed = new IDBFactory();
  let notified = 0;
  const studio = await openStudio(indexed, { onClose: () => notified++ });
  await studio.save(createWork("kitty"));
  const upgraded = await new Promise((resolve, reject) => {
    const request = indexed.open("little-art-studio", 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error("upgrade must not stay blocked"));
  });
  assert.equal(notified, 1);
  assert.equal(studio.closed, true);
  await assert.rejects(studio.save(createWork("kitty")), {
    code: "storage-closed",
  });
  await assert.rejects(studio.list(), { code: "storage-closed" });
  upgraded.close();
});
test("an open request stuck behind another upgrade cannot block startup indefinitely", async () => {
  const request = {
    result: {
      close() {
        this.closed = true;
      },
    },
  };
  await assert.rejects(
    openStudio({ open: () => request }, { timeoutMs: 10 }),
    (error) => error.code === "storage-timeout",
  );
  request.onsuccess();
  assert.equal(request.result.closed, true);
});

test("a stale background save cannot undo edits or recreate a deleted work", async () => {
  const indexed = new IDBFactory(),
    a = await openStudio(indexed),
    b = await openStudio(indexed);
  const work = createWork("blank");
  record(work, { type: "stroke", tool: "pen" });
  await a.save(work);
  const stale = await b.active();
  record(work, { type: "stroke", tool: "pen" });
  await a.save(work);
  await assert.rejects(b.save(stale), { code: "storage-conflict" });
  assert.equal((await a.active()).cursor, 2);
  const fresh = await b.get(work.id);
  await a.remove(work.id);
  await assert.rejects(b.save(fresh), { code: "storage-conflict" });
  assert.deepEqual(await b.list(), []);
  assert.equal(await b.active(), null);
  a.close();
  b.close();
});

test("simultaneous edits at the same revision have exactly one winner", async () => {
  const indexed = new IDBFactory(),
    a = await openStudio(indexed),
    b = await openStudio(indexed);
  const left = createWork("kitty");
  await a.save(left);
  const right = await b.forScene("kitty");
  record(left, { type: "fill", region: "sky", color: "pink" });
  record(right, { type: "fill", region: "sky", color: "blue" });
  const results = await Promise.allSettled([a.save(left), b.save(right)]);
  const winner = results.findIndex((r) => r.status === "fulfilled");
  assert.notEqual(winner, -1);
  assert.equal(results[1 - winner].reason.code, "storage-conflict");
  assert.deepEqual((await b.active()).actions, [left, right][winner].actions);
  a.close();
  b.close();
});

test("rapid autosaves capture each stroke and advance their own token in order", async () => {
  const studio = await openStudio(new IDBFactory()),
    work = createWork("blank");
  const saves = [];
  for (let i = 0; i < 12; i++) {
    record(work, { type: "stroke", tool: "pen" });
    saves.push(studio.save(work));
  }
  record(work, { type: "clear" });
  await Promise.all(saves);
  assert.equal((await studio.active()).cursor, 12);
  await studio.save(work);
  assert.equal((await studio.active()).cursor, 13);
  studio.close();
});

test("a deleted pre-token document cannot be reinserted by an old snapshot", async () => {
  const indexed = new IDBFactory(),
    studio = await openStudio(indexed);
  const work = createWork("blank");
  await new Promise((resolve, reject) => {
    const request = indexed.open("little-art-studio", 2);
    request.onsuccess = () => {
      const tx = request.result.transaction("works", "readwrite");
      tx.objectStore("works").put(work);
      tx.oncomplete = () => {
        request.result.close();
        resolve();
      };
      tx.onabort = () => reject(tx.error);
    };
  });
  const stale = await studio.get(work.id);
  await studio.remove(work.id);
  await assert.rejects(studio.save(stale), { code: "storage-conflict" });
  assert.equal(await studio.get(work.id), undefined);
  studio.close();
});

test("concurrent legacy migration runs once and stays deleted on restart", async () => {
  const indexed = new IDBFactory();
  await legacyDB(indexed);
  const a = await openStudio(indexed),
    b = await openStudio(indexed);
  const [left, right] = await Promise.all([a.active(), b.active()]);
  assert.equal(left.id, right.id);
  await a.remove(left.id);
  a.close();
  b.close();
  const reopened = await openStudio(indexed);
  assert.equal(await reopened.active(), null);
  assert.deepEqual(
    (await reopened.list()).map((item) => item.id),
    [123],
  );
  reopened.close();
});

test("stale thumbnails are hidden and repaired without changing the active work", async () => {
  const studio = await openStudio(new IDBFactory()),
    work = createWork("blank");
  record(work, { type: "stroke", tool: "pen" });
  work.preview = new Blob(["old"]);
  work.previewRevision = work.revision;
  await studio.save(work);
  const stale = await studio.get(work.id);
  record(work, { type: "stroke", tool: "pen" });
  await studio.save(work);
  assert.equal((await studio.list())[0].preview, null);
  const other = createWork("kitty");
  await studio.save(other);
  assert.equal(await studio.cachePreview(stale, stale.preview), false);
  assert.equal(await studio.cachePreview(work, new Blob(["new"])), true);
  assert.equal((await studio.active()).id, other.id);
  const repaired = (await studio.list()).find((item) => item.id === work.id);
  assert.equal(await repaired.preview.text(), "new");
  await studio.remove(work.id);
  assert.equal(await studio.cachePreview(work, new Blob()), false);
  assert.equal(await studio.get(work.id), undefined);
  studio.close();
});
