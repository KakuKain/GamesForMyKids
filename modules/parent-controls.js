import {
  createBackup,
  readBackup,
  restoreBackup,
} from "./backup.js?v=1.0.0-beta.19";
import {
  categorySpace,
  categoryStatus,
  downloadCategory,
  removeCategory,
  pruneArtCache,
} from "./offline.js?v=1.0.0-beta.19";

const $ = (id) => document.getElementById(id);
const mb = (bytes) =>
  bytes > 0 && bytes < 1048576
    ? Math.ceil(bytes / 1024) + " KB"
    : (bytes / 1048576).toLocaleString("zh-TW", { maximumFractionDigits: 1 }) +
      " MB";

export function installParentControls({
  getStudio,
  drafts,
  save,
  download,
  canStart,
  onRestored,
  onIdle,
}) {
  const modal = $("about-modal"),
    report = $("backup-status"),
    file = $("backup-file"),
    select = $("offline-category"),
    offline = $("offline-status"),
    clear = $("offline-remove"),
    fetchButton = $("offline-download"),
    backup = $("backup-export"),
    restore = $("backup-import");
  let busy = false,
    statusVersion = 0;
  const controls = [backup, restore, select, clear, fetchButton];
  async function refresh() {
    const version = ++statusVersion,
      category = select.value;
    clear.disabled = fetchButton.disabled = true;
    $("storage-usage").textContent = "瀏覽器未提供本站用量";
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (version !== statusVersion) return;
      if (Number.isFinite(estimate?.usage) && estimate.quota > 0)
        $("storage-usage").textContent =
          "本站已用 " +
          mb(estimate.usage) +
          "，瀏覽器配額約 " +
          mb(estimate.quota);
    } catch {
      /* Some private windows do not expose a quota. */
    }
    if (version !== statusVersion) return;
    try {
      const [status, space] = await Promise.all([
        categoryStatus(category),
        categorySpace(category),
      ]);
      if (version !== statusVersion) return;
      if (!space) throw Error();
      offline.textContent =
        "可離線使用 " +
        status.ready +
        " / " +
        status.total +
        " 張，圖檔占用 " +
        mb(space.bytes);
      clear.disabled = !space.files;
      fetchButton.disabled = status.ready === status.total;
    } catch {
      if (version === statusVersion)
        offline.textContent = "此瀏覽器無法保存離線圖片";
    }
  }
  async function run(task, message) {
    if (busy) return;
    if (!canStart()) {
      report.textContent = "請稍後再試";
      return;
    }
    busy = true;
    statusVersion++;
    for (const control of controls) control.disabled = true;
    report.textContent = message;
    try {
      report.textContent = await task();
    } catch (error) {
      report.textContent =
        error?.name === "QuotaExceededError"
          ? "儲存空間不足，請先移除不需要的離線圖片"
          : error?.code === "backup-size"
            ? "備份超過 64 MB，請改用個別圖片下載"
            : error?.message === "storage"
              ? "目前無法讀取相簿，請重新開啟遊樂園"
              : "操作未完成，請確認檔案格式與版本後再試";
    } finally {
      busy = false;
      backup.disabled = restore.disabled = select.disabled = false;
      refresh();
      onIdle();
    }
  }
  backup.onclick = () =>
    run(async () => {
      await save();
      const studio = getStudio(),
        pending = drafts.snapshot();
      const available = studio && !studio.closed;
      if (!available && !pending.length) throw Error("storage");
      const source = available
        ? await studio.snapshot()
        : { works: [], art: [] };
      const { blob, count } = await createBackup(source, pending);
      if (!count) return "目前沒有可備份的作品";
      download(
        blob,
        "小小遊樂園-" + new Date().toISOString().slice(0, 10) + ".json",
      );
      return (
        (available ? "已開始下載" : "相簿無法讀取，僅下載暫存的") +
        " " +
        count +
        " 份作品，請確認檔案已儲存"
      );
    }, "正在整理作品…");
  restore.onclick = () => file.click();
  file.onchange = () => {
    const chosen = file.files[0];
    file.value = "";
    if (!chosen) return;
    run(async () => {
      const studio = getStudio();
      if (!studio || studio.closed) throw Error("storage");
      const entries = await readBackup(chosen);
      if (
        !confirm(
          "要還原 " +
            entries.length +
            " 份作品嗎？會保留原有作品，跳過重複的備份。",
        )
      )
        return "已取消還原";
      const { added, skipped } = await restoreBackup(studio, entries);
      onRestored();
      return "已還原 " + added + " 份，跳過 " + skipped + " 份重複作品";
    }, "正在檢查備份檔…");
  };
  select.onchange = refresh;
  fetchButton.onclick = () =>
    run(async () => {
      try {
        await downloadCategory(select.value, (ready, total) => {
          offline.textContent = "下載中 " + ready + " / " + total + " 張";
        });
        await pruneArtCache().catch(() => {});
        return "已下載這個分類";
      } catch {
        return "下載未完成，已下載的圖片會保留";
      }
    }, "正在下載離線圖片…");
  clear.onclick = () => {
    const category = select.value;
    if (
      !confirm(
        "移除「" +
          select.selectedOptions[0].textContent +
          "」的離線圖檔？畫作和遊戲進度都會保留，下次開圖需要連網。",
      )
    )
      return;
    run(async () => {
      await removeCategory(category);
      return "已移除離線圖檔，保留所有作品";
    }, "正在移除離線圖檔…");
  };
  modal.addEventListener("toggle", (e) => {
    if (e.newState === "open" && !busy) refresh();
    if (e.newState === "closed") onIdle();
  });
  return () => busy || modal.open;
}
