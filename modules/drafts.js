// Failed drafts remain available for this visit, including after switching
// sheets. Only a successful write of that draft or explicit deletion drops it.
export function createDrafts(notify) {
  const pending = new Map();
  return {
    get: (scene) => pending.get(scene),
    snapshot: () => structuredClone([...pending.values()]),
    get unsaved() {
      return pending.size > 0;
    },
    forget(id) {
      for (const [scene, work] of pending)
        if (work.id === id) pending.delete(scene);
    },
    async save(studio, work) {
      try {
        if (!studio) throw Error("Unavailable");
        await studio.save(work);
        if (pending.get(work.scene) === work) pending.delete(work.scene);
        return true;
      } catch (error) {
        pending.set(work.scene, work);
        notify(
          error?.code === "storage-conflict"
            ? "其他分頁已更新或刪除作品，請下載圖片後再重新整理"
            : error?.name === "QuotaExceededError"
              ? "儲存空間不足，請下載圖片"
              : "暫時無法保存，請下載圖片",
        );
        return false;
      }
    },
  };
}
export function downloadStatus(saved) {
  return saved
    ? "已發起圖片下載，作品已保存"
    : "已發起圖片下載，作品未保存到相簿";
}
