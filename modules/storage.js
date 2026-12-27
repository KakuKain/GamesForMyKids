import {
  createWork,
  validWork,
  hasVisibleContent,
} from "./history.js?v=1.0.0-beta.19";

function transaction(db, store, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode),
      req = action(tx.objectStore(store));
    let result;
    req.onsuccess = () => (result = req.result);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
// The album reads a small summary stored beside each work, so opening it does
// not load every stroke and checkpoint into memory.
const SUMMARY = "summary:";
// Version 2: hasContent ignores strokes that were undone.
// Version 3 drops previews from earlier edits.
const SUMMARY_VERSION = 3;
function summarize(work) {
  return {
    version: SUMMARY_VERSION,
    id: work.id,
    scene: work.scene,
    updatedAt: work.updatedAt,
    preview:
      work.previewRevision === work.revision ||
      (work.previewRevision == null && work.revision === 0)
        ? work.preview || null
        : null,
    hasContent: hasVisibleContent(work),
  };
}
function closedError() {
  const error = new Error("遊樂園已在其他分頁更新，回到首頁會重新整理");
  error.code = "storage-closed";
  return error;
}
export async function openStudio(
  indexed = indexedDB,
  { timeoutMs = 3000, onClose = () => {} } = {},
) {
  const db = await new Promise((resolve, reject) => {
    let settled = false;
    function fail(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    }
    function unavailable(code) {
      const error = new Error("儲存尚未就緒，請關閉其他遊樂園分頁後重新整理");
      error.code = code;
      return error;
    }
    // A queued upgrade may never emit onblocked if another open request already
    // waits for an old tab. Keep the interface usable, and close late connections.
    const timer = setTimeout(
      () => fail(unavailable("storage-timeout")),
      timeoutMs,
    );
    const req = indexed.open("little-art-studio", 2);
    req.onupgradeneeded = () => {
      for (const name of ["state", "art", "works"])
        if (!req.result.objectStoreNames.contains(name)) {
          req.result.createObjectStore(
            name,
            name === "state" ? undefined : { keyPath: "id" },
          );
        }
      const works = req.transaction.objectStore("works");
      if (!works.indexNames.contains("scene"))
        works.createIndex("scene", "scene");
    };
    req.onsuccess = () => {
      if (settled) {
        req.result.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(req.result);
    };
    req.onerror = () => fail(req.error);
    req.onblocked = () => fail(unavailable("storage-blocked"));
  });
  let closed = false;
  // Another tab is upgrading the database. Release it, and fail later requests
  // with a code the interface can explain instead of reporting a full disk.
  db.onversionchange = () => {
    closed = true;
    db.close();
    onClose();
  };
  const run = (store, mode, action) =>
    closed
      ? Promise.reject(closedError())
      : transaction(db, store, mode, action);
  const get = (store, key) => run(store, "readonly", (s) => s.get(key));
  // Queue snapshots of the same live document. Each write must use the token
  // from its own last successful commit, even when strokes arrive rapidly.
  const writes = new WeakMap();
  function write(work, snapshot) {
    if (closed) throw closedError();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["state", "works"], "readwrite"),
        state = tx.objectStore("state"),
        works = tx.objectStore("works"),
        removed = state.get("removed:" + snapshot.id),
        existing = works.get(snapshot.id);
      let conflict = false;
      existing.onsuccess = () => {
        const stored = existing.result;
        if (removed.result || stored?.storageToken !== work.storageToken) {
          conflict = true;
          tx.abort();
          return;
        }
        // Updating a preview or checkpoint alone must not invalidate another
        // tab that opened the same edit.
        snapshot.storageToken =
          stored && stored.revision === snapshot.revision
            ? stored.storageToken
            : crypto.randomUUID();
        works.put(snapshot);
        state.put(snapshot.id, "activeId");
        state.put(summarize(snapshot), SUMMARY + snapshot.id);
      };
      tx.oncomplete = () => {
        work.storageToken = snapshot.storageToken;
        resolve();
      };
      tx.onabort = () =>
        reject(
          conflict
            ? Object.assign(Error("Stale work"), { code: "storage-conflict" })
            : tx.error,
        );
    });
  }
  // Some WebKit storage environments reject Blob writes even when the
  // database itself is writable. Retry only after the transaction aborted.
  let textImages = false;
  async function withImages(states, commit) {
    const targets = states.filter((s) => s?.pixels instanceof Blob);
    if (!targets.length) return commit();
    if (!textImages) {
      try {
        return await commit();
      } catch (error) {
        if (!["UnknownError", "DataCloneError"].includes(error?.name))
          throw error;
        textImages = true;
      }
    }
    for (const target of targets) {
      target.pixels = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(target.pixels);
      });
    }
    return commit();
  }
  function merge(entries) {
    if (closed) throw closedError();
    // Read and merge under the same write lock. add() never replaces an
    // existing picture, even when another tab restores the same file.
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["state", "works", "art"], "readwrite");
      const works = tx.objectStore("works"),
        art = tx.objectStore("art"),
        state = tx.objectStore("state");
      const current = works.getAll(),
        legacy = art.getAll();
      let added = 0,
        failure;
      legacy.onsuccess = () => {
        try {
          const existing = new Map(current.result.map((w) => [w.id, w]));
          const seen = new Set(
            [
              ...current.result.filter((w) => w.restoreRevision === w.revision),
              ...legacy.result,
            ]
              .map((w) => w.restoreChecksum)
              .filter(Boolean),
          );
          const dates = new Set(legacy.result.map((a) => a.id));
          for (const entry of entries) {
            const { work, checksum } = entry;
            if (seen.has(checksum)) continue;
            seen.add(checksum);
            if (work) {
              const local = existing.get(work.id);
              if (
                local &&
                local.storageToken &&
                local.storageToken === work.storageToken &&
                local.revision === work.revision
              )
                continue;
              const copy = {
                ...work,
                id: crypto.randomUUID(),
                storageToken: crypto.randomUUID(),
                restoreChecksum: checksum,
                restoreRevision: work.revision,
              };
              works.add(copy);
              state.put(summarize(copy), SUMMARY + copy.id);
            } else {
              if (entry.sameLocalImage && dates.has(entry.id)) continue;
              let id = entry.id;
              while (dates.has(id)) id++;
              dates.add(id);
              art.add({ id, image: entry.image, restoreChecksum: checksum });
            }
            added++;
          }
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve({ added, skipped: entries.length - added });
      tx.onabort = () => reject(failure || tx.error);
    });
  }
  const studio = {
    async active() {
      let converted = false;
      if (closed) throw closedError();
      // Reserve the migration in the same transaction as the copy. Keep the
      // original backup, but never import it again after removal.
      return new Promise((resolve, reject) => {
        const tx = db.transaction(["state", "works"], "readwrite"),
          state = tx.objectStore("state"),
          works = tx.objectStore("works"),
          marker = state.get("draftMigrated"),
          active = state.get("activeId");
        let result = null;
        active.onsuccess = () => {
          if (active.result) {
            const request = works.get(active.result);
            request.onsuccess = () => {
              if (validWork(request.result)) {
                result = request.result;
                if (!marker.result) state.put(true, "draftMigrated");
              } else migrate();
            };
          } else migrate();
        };
        function migrate() {
          if (marker.result) return;
          const backup = state.get("current");
          backup.onsuccess = () => {
            const legacy = backup.result;
            if (
              !legacy ||
              typeof legacy.scene !== "string" ||
              !Array.isArray(legacy.fills)
            )
              return;
            const migrated = createWork(legacy.scene, legacy);
            if (
              !textImages &&
              typeof legacy.pixels === "string" &&
              legacy.pixels.startsWith("data:image/png;base64,")
            ) {
              converted = true;
              const binary = atob(legacy.pixels.split(",")[1]);
              migrated.base = {
                ...legacy,
                pixels: new Blob(
                  [Uint8Array.from(binary, (c) => c.charCodeAt(0))],
                  { type: "image/png" },
                ),
              };
            }

            migrated.storageToken = crypto.randomUUID();
            works.put(migrated);
            state.put(migrated.id, "activeId");
            state.put(summarize(migrated), SUMMARY + migrated.id);
            state.put(true, "draftMigrated");
            result = migrated;
          };
        }
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
      }).catch((error) => {
        if (
          !converted ||
          !["UnknownError", "DataCloneError"].includes(error?.name)
        )
          throw error;
        textImages = true;
        return studio.active();
      });
    },
    async save(work) {
      if (!validWork(work)) throw new Error("Invalid editable work");
      if (closed) throw closedError();
      const snapshot = structuredClone(work);
      const previous = writes.get(work);
      const commit = () =>
        withImages(
          [snapshot.base, ...(snapshot.checkpoints || []).map((c) => c.state)],
          () => write(work, snapshot),
        );
      const pending = previous ? previous.then(commit, commit) : commit();
      writes.set(work, pending);
      try {
        await pending;
      } finally {
        if (writes.get(work) === pending) writes.delete(work);
      }
    },
    // Repair only the preview, without selecting the work or overwriting a
    // newer drawing if another tab edited it during replay.
    async cachePreview(work, preview) {
      if (closed) throw closedError();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(["works", "state"], "readwrite"),
          works = tx.objectStore("works"),
          request = works.get(work.id);
        let saved = false;
        request.onsuccess = () => {
          const stored = request.result;
          if (
            !stored ||
            stored.storageToken !== work.storageToken ||
            stored.revision !== work.revision
          )
            return;
          stored.preview = preview;
          stored.previewRevision = stored.revision;
          works.put(stored);
          tx.objectStore("state").put(summarize(stored), SUMMARY + work.id);
          saved = true;
        };
        tx.oncomplete = () => resolve(saved);
        tx.onabort = () => reject(tx.error);
      });
    },
    // Read both generations in one consistent snapshot without changing activeId.
    async snapshot() {
      if (closed) throw closedError();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(["works", "art"], "readonly");
        const works = tx.objectStore("works").getAll(),
          art = tx.objectStore("art").getAll();
        tx.oncomplete = () => resolve({ works: works.result, art: art.result });
        tx.onabort = () => reject(tx.error);
      });
    },
    restore: merge,
    async forScene(scene) {
      const all = await run("works", "readonly", (s) =>
        s.index("scene").getAll(scene),
      );
      return (
        all.filter(validWork).sort((a, b) => b.updatedAt - a.updatedAt)[0] ||
        null
      );
    },
    get: (id) => get("works", id),
    // Removes a work (or an old PNG) and its album summary for good.
    async remove(id) {
      if (closed) throw closedError();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(["state", "works", "art"], "readwrite"),
          state = tx.objectStore("state");
        tx.objectStore("works").delete(id);
        tx.objectStore("art").delete(id);
        state.delete(SUMMARY + id);
        if (typeof id === "string") state.put(true, "removed:" + id);
        state.get("activeId").onsuccess = (e) => {
          if (e.target.result === id) {
            state.delete("activeId");
            state.put(true, "draftMigrated");
          }
        };
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    },
    async list() {
      const ids = new Set(
        await run("works", "readonly", (s) => s.getAllKeys()),
      );
      const summaries = (
        await run("state", "readonly", (s) =>
          s.getAll(IDBKeyRange.bound(SUMMARY, SUMMARY + "\uffff")),
        )
      ).filter((summary) => ids.has(summary.id));
      // Summaries written by older releases are worked out again once.
      for (const [i, summary] of summaries.entries()) {
        if (summary.version === SUMMARY_VERSION) continue;
        const work = await get("works", summary.id);
        if (!validWork(work)) continue;
        summaries[i] = summarize(work);
        await run("state", "readwrite", (s) =>
          s.put(summaries[i], SUMMARY + summary.id),
        );
      }
      const known = new Set(summaries.map((summary) => summary.id));
      // Works saved before summaries existed are summarized once.
      for (const id of ids) {
        if (known.has(id)) continue;
        const work = await get("works", id);
        if (!validWork(work)) continue;
        const summary = summarize(work);
        await run("state", "readwrite", (s) => s.put(summary, SUMMARY + id));
        summaries.push(summary);
      }
      const legacy = await run("art", "readonly", (s) => s.getAll());
      return [
        ...summaries.map((summary) => ({ ...summary, editable: true })),
        ...legacy.map((art) => ({
          ...art,
          updatedAt: art.id,
          editable: false,
        })),
      ].sort((a, b) => b.updatedAt - a.updatedAt);
    },
    get closed() {
      return closed;
    },
    close: () => db.close(),
  };
  return studio;
}
