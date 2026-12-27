// Manual artwork preparation. Split off small closed pockets that used to
// share a backing or the sky. Keep all existing region ids and ink intact.
const sharp = require("sharp"),
  fs = require("node:fs");
const scale = 4,
  W = 360 * scale,
  H = 440 * scale;
const { trace, simplify } = require("./trace-mask.cjs")(W, H, 0.65);
async function find(id) {
  const { paint, lines } = JSON.parse(
    fs.readFileSync("assets/coloring/prepared/" + id + ".json"),
  );
  const layers = paint
    .replace(/<path [^>]*data-region="detail-[^"]+"[^>]*\/>/g, "")
    .replace(/<[^>]+data-region="([^"]+)"[^>]*>/g, (tag, key) =>
      tag.replace(
        /fill="[^"]+"/,
        key === "sky" || key.startsWith("backing")
          ? 'fill="#00FF00"'
          : 'fill="#FF0000"',
      ),
    );
  const pixels = await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 360 440">${layers}${lines}</svg>`,
    ),
  )
    .removeAlpha()
    .raw()
    .toBuffer();
  const visible = new Uint8Array(W * H),
    mask = new Uint8Array(W * H),
    queue = new Int32Array(W * H);
  for (let i = 0; i < visible.length; i++)
    visible[i] = pixels[i * 3] + pixels[i * 3 + 1] > 128;
  const parts = {};
  for (let i = 0; i < visible.length; i++) {
    if (!visible[i]) continue;
    let size = 1,
      existing = 0,
      x0 = W,
      x1 = 0,
      y0 = H,
      y1 = 0;
    queue[0] = i;
    visible[i] = 0;
    for (let k = 0; k < size; k++) {
      const j = queue[k],
        x = j % W,
        y = Math.floor(j / W);
      if (pixels[3 * j] > pixels[3 * j + 1]) existing++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const at of [j - 1, j + 1, j - W, j + W])
        if (visible[at]) {
          visible[at] = 0;
          queue[size++] = at;
        }
    }
    if (
      x0 === 0 ||
      y0 === 0 ||
      x1 === W - 1 ||
      y1 === H - 1 ||
      size < 64 ||
      existing > size * 0.02 ||
      Math.min(x1 - x0, y1 - y0) < 5
    )
      continue;
    // Extend one raster pixel under the black line to avoid a white fringe.
    for (let k = 0; k < size; k++) {
      const j = queue[k];
      for (const at of [j, j - 1, j + 1, j - W, j + W]) mask[at] = 1;
    }
    const path = trace(mask, x0 - 1, y0 - 1, x1 + 1, y1 + 1)
      .map(simplify)
      .filter((loop) => loop.length > 2)
      .map(
        (loop) =>
          "M" +
          loop.map(([x, y]) => x / scale + " " + y / scale).join("L") +
          "Z",
      )
      .join("");
    if (path) parts["detail-" + i] = path;
    for (let y = y0 - 1; y <= y1 + 1; y++)
      mask.fill(0, y * W + x0 - 1, y * W + x1 + 2);
  }
  return parts;
}
(async () => {
  const result = {};
  let count = 0;
  for (const { id } of JSON.parse(
    fs.readFileSync("assets/coloring/catalog.json"),
  )) {
    const parts = await find(id);
    if (Object.keys(parts).length) {
      result[id] = parts;
      count += Object.keys(parts).length;
    }
  }
  fs.writeFileSync(
    "scripts/fill-details.json",
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(Object.keys(result).length, "sheets", count, "details");
})();
