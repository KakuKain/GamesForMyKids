import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createDrafts, downloadStatus } from "../modules/drafts.js";
import { createWork, record } from "../modules/history.js";
import { thumbnailURL } from "../modules/assets.js";

test("a full disk retains edits across sheet switches until a successful retry", async () => {
  const notices = [],
    drafts = createDrafts((message) => notices.push(message));
  const work = createWork("blank");
  record(work, { type: "stroke", tool: "pen" });
  const full = {
    async save() {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  const saved = await drafts.save(full, work);
  assert.equal(saved, false);
  assert.match(notices[0], /空間不足/);
  assert.match(downloadStatus(saved), /未保存/);
  assert.doesNotMatch(downloadStatus(saved), /已保存/);
  const ok = { async save() {} };
  await drafts.save(ok, createWork("kitty"));
  assert.equal(drafts.unsaved, true);
  assert.equal(drafts.get("blank"), work);
  assert.equal(await drafts.save(ok, work), true);
  assert.equal(drafts.unsaved, false);
  assert.match(downloadStatus(true), /已保存/);
});

test("conflicts keep local work available for export and deletion clears only that draft", async () => {
  const notices = [],
    drafts = createDrafts((message) => notices.push(message)),
    work = createWork("kitty");
  const conflict = {
    async save() {
      throw Object.assign(Error(), { code: "storage-conflict" });
    },
  };
  assert.equal(await drafts.save(conflict, work), false);
  assert.match(notices[0], /其他分頁.*下載/);
  assert.equal(await drafts.save(null, createWork("blank")), false);
  assert.equal(drafts.get("kitty"), work);
  drafts.forget(work.id);
  assert.equal(drafts.get("kitty"), undefined);
  assert.equal(drafts.unsaved, true);
});

test("free drawing has a real offline fallback when preview replay fails", () => {
  const path = thumbnailURL("blank");
  assert.ok(existsSync(new URL("../" + path, import.meta.url)));
  assert.match(path, /freedraw\.webp$/);
});
