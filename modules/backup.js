// Versioned, local-only archive. Checkpoints and previews are derived from
// the base plus the complete action log, including the redo tail.
import { ART_CATALOG } from "../assets/coloring/catalog.js?v=1.0.0-beta.19";
import { legacyScenes } from "./legacy-scenes.js?v=1.0.0-beta.19";
import { validWork, hasVisibleContent } from "./history.js?v=1.0.0-beta.19";

const scenes = new Set([
  ...Object.keys(legacyScenes),
  ...ART_CATALOG.flatMap((i) => [i.id, i.replaces]).filter(Boolean),
  "dragon-family",
  ..."anna ariel aurora cinderella elsa jasmine merida moana mulan pocahontas rapunzel raya"
    .split(" ")
    .map((name) => name + "-easy"),
]);
const format = "little-art-studio/album";
const limit = 64 * 1024 * 1024;
function check(ok) {
  if (!ok) throw Error("Invalid album backup");
}
function size(bytes) {
  if (bytes > limit)
    throw Object.assign(Error("Backup too large"), { code: "backup-size" });
}
async function digest(text) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
const prefix = "data:image/png;base64,";
async function encodeImage(value) {
  if (!(value instanceof Blob)) return value;
  size(value.size);
  const bytes = new Uint8Array(await value.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return prefix + btoa(text);
}
async function validatedPng(value) {
  check(typeof value === "string" && value.startsWith(prefix));
  const bytes = Uint8Array.from(atob(value.slice(prefix.length)), (c) =>
    c.charCodeAt(0),
  );
  const view = new DataView(bytes.buffer);
  check(
    bytes.length >= 45 &&
      view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(12) === 0x49484452 &&
      view.getUint32(bytes.length - 8) === 0x49454e44,
  );
  const w = view.getUint32(16),
    h = view.getUint32(20);
  check(w > 0 && h > 0 && w * h <= 16777216);
  const image = new Blob([bytes], { type: "image/png" });
  if (typeof Image !== "undefined") {
    const url = URL.createObjectURL(image);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  // Persist the verified PNG data URL. WebKit can stall indefinitely
  // when a multi-record IndexedDB transaction includes a Blob.
  return value;
}
const natural = (n) => Number.isSafeInteger(n) && n >= 0;
const coordinate = (n) => Number.isFinite(n) && Math.abs(n) <= 100000;
const region = (s) =>
  typeof s === "string" && /^[a-zA-Z0-9_:.-]{1,160}$/.test(s);
const color = (s) =>
  typeof s === "string" &&
  /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|[a-z]{1,24})$/i.test(s);
function validDate(n) {
  return natural(n) && n <= 8640000000000000;
}
function validate(work) {
  check(
    validWork(work) &&
      region(work.id) &&
      scenes.has(work.scene) &&
      natural(work.revision) &&
      validDate(work.createdAt) &&
      validDate(work.updatedAt),
  );
  check(work.storageToken == null || region(work.storageToken));
  check(
    work.inheritDetails == null || typeof work.inheritDetails === "boolean",
  );
  const base = work.base;
  check(
    base.scene === work.scene &&
      base.fills.every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          region(pair[0]) &&
          color(pair[1]),
      ),
  );
  if (base.surface != null) {
    const { x, y, w, h } = base.surface;
    check([x, y, w, h].every(coordinate) && w > 0 && h > 0);
  }
  for (const a of work.actions) {
    if (a.type === "clear") continue;
    if (a.type === "fill") {
      check(region(a.region) && color(a.color));
      continue;
    }
    check(
      a.type === "stroke" &&
        ["pen", "eraser", "rainbow"].includes(a.tool) &&
        color(a.color) &&
        coordinate(a.width) &&
        a.width > 0 &&
        (a.region == null || region(a.region)) &&
        (a.tool !== "rainbow" || coordinate(a.hue)),
    );
    check(
      Array.isArray(a.points) &&
        a.points.length > 0 &&
        a.points.every(
          (p) => Array.isArray(p) && p.length === 2 && p.every(coordinate),
        ),
    );
  }
}
// Drop all derived or device-specific fields before importing.
function portable(w) {
  const {
    schemaVersion,
    id,
    scene,
    base,
    actions,
    cursor,
    revision,
    createdAt,
    updatedAt,
    storageToken,
    assetRevision,
    inheritDetails,
  } = w;
  return {
    schemaVersion,
    id,
    scene,
    base,
    actions,
    cursor,
    revision,
    createdAt,
    updatedAt,
    storageToken,
    assetRevision,
    inheritDetails,
  };
}
export async function createBackup({ works, art }, pending = []) {
  const entries = [];
  let bytes = 0;
  async function add(item) {
    const text = JSON.stringify(item);
    bytes += new Blob([text]).size;
    size(bytes);
    entries.push({ item, checksum: await digest(text) });
  }
  for (const source of [...works, ...pending]) {
    if (!hasVisibleContent(source) && !source.actions.length) continue;
    const work = portable(source);
    validate(work);
    work.base = { ...work.base, pixels: await encodeImage(work.base.pixels) };
    if (work.base.pixels != null) await validatedPng(work.base.pixels);
    await add({ work });
  }
  for (const old of art) {
    check(validDate(old.id));
    const image = await encodeImage(old.image);
    await validatedPng(image);
    await add({ id: old.id, image });
  }
  const blob = new Blob(
    [
      JSON.stringify({
        format,
        version: 1,
        entries,
        checksum: await digest(entries.map((e) => e.checksum).join("")),
      }),
    ],
    { type: "application/json" },
  );
  size(blob.size);
  return { blob, count: entries.length };
}
export async function readBackup(file) {
  size(file.size);
  const data = JSON.parse(await file.text());
  check(
    data?.format === format &&
      data.version === 1 &&
      Array.isArray(data.entries) &&
      data.entries.length,
  );
  const entries = [];
  for (const { item, checksum } of data.entries) {
    check(checksum === (await digest(JSON.stringify(item))));
    if (item.work) {
      const work = portable(item.work);
      validate(work);
      if (work.base.pixels != null)
        work.base.pixels = await validatedPng(work.base.pixels);
      entries.push({ work, checksum });
    } else {
      check(validDate(item.id));
      entries.push({
        id: item.id,
        image: await validatedPng(item.image),
        checksum,
      });
    }
  }
  check(
    data.checksum === (await digest(entries.map((e) => e.checksum).join(""))),
  );
  return entries;
}

// Legacy PNGs have timestamp keys only. Compare their bytes before deciding
// whether a matching timestamp really is the same picture.
export async function restoreBackup(studio, entries) {
  const legacy = entries.filter((e) => !e.work);
  if (legacy.length) {
    const images = new Map(
      (await studio.snapshot()).art.map((a) => [a.id, a.image]),
    );
    for (const e of legacy) {
      const local = images.get(e.id);
      e.sameLocalImage = !!local && (await encodeImage(local)) === e.image;
    }
  }
  return studio.restore(entries);
}
