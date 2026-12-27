module.exports = function maskTracer(W, H, TOLERANCE) {
  // Closed loops along pixel edges around the mask, inside on the right.
  function trace(mask, x0, y0, x1, y1) {
    const out = new Map(),
      key = (x, y) => y * (W + 1) + x,
      inside = (x, y) =>
        x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x] === 1,
      add = (ax, ay, bx, by) => {
        const k = key(ax, ay);
        if (!out.has(k)) out.set(k, []);
        out.get(k).push([bx, by]);
      };
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        if (!inside(x, y)) continue;
        if (!inside(x, y - 1)) add(x, y, x + 1, y);
        if (!inside(x + 1, y)) add(x + 1, y, x + 1, y + 1);
        if (!inside(x, y + 1)) add(x + 1, y + 1, x, y + 1);
        if (!inside(x - 1, y)) add(x, y + 1, x, y);
      }
    const loops = [];
    for (const [start, ends] of out)
      while (ends.length) {
        const loop = [[start % (W + 1), Math.floor(start / (W + 1))]];
        let [x, y] = ends.pop();
        while (key(x, y) !== start) {
          loop.push([x, y]);
          [x, y] = out.get(key(x, y)).pop();
        }
        loops.push(loop);
      }
    return loops;
  }
  // Douglas–Peucker on a closed loop.
  function simplify(loop) {
    const corners = loop.filter((p, i) => {
      const a = loop[(i + loop.length - 1) % loop.length],
        b = loop[(i + 1) % loop.length];
      return (b[0] - a[0]) * (p[1] - a[1]) !== (b[1] - a[1]) * (p[0] - a[0]);
    });
    if (corners.length < 4) return corners;
    const keep = new Uint8Array(corners.length);
    let far = 0,
      best = -1;
    corners.forEach(([x, y], i) => {
      const d = (x - corners[0][0]) ** 2 + (y - corners[0][1]) ** 2;
      if (d > best) [best, far] = [d, i];
    });
    keep[0] = keep[far] = 1;
    const stack = [
      [0, far],
      [far, corners.length],
    ];
    while (stack.length) {
      const [i, j] = stack.pop(),
        a = corners[i],
        b = corners[j % corners.length],
        len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      let worst = 0,
        at = -1;
      for (let k = i + 1; k < j; k++) {
        const p = corners[k],
          d =
            Math.abs(
              (b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1]),
            ) / len;
        if (d > worst) [worst, at] = [d, k];
      }
      if (worst > TOLERANCE) {
        keep[at] = 1;
        stack.push([i, at], [at, j]);
      }
    }
    return corners.filter((_, i) => keep[i]);
  }

  return { trace, simplify };
};
