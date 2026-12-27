// All three layers share one CSS transform. Saved coordinates, replay and
// exports always refer to the unscaled sheet.
export function pinchView(start, a, b, rect) {
  const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  const mid = (p, q) => ({
    x: (p.x + q.x) / 2 - rect.left,
    y: (p.y + q.y) / 2 - rect.top,
  });
  const old = mid(...start.points),
    now = mid(a, b);
  const scale = Math.min(
    5,
    Math.max(
      1,
      (start.scale * distance(a, b)) / Math.max(1, distance(...start.points)),
    ),
  );
  const offset = (axis, length) =>
    Math.max(
      length * (1 - scale),
      Math.min(
        0,
        now[axis] - ((old[axis] - start[axis]) * scale) / start.scale,
      ),
    );
  return { scale, x: offset("x", rect.width), y: offset("y", rect.height) };
}

export function installZoom(
  paper,
  layer,
  { tap, begin, interrupt, allowed, threshold = () => 4 },
) {
  const fingers = new Map();
  let view = { scale: 1, x: 0, y: 0 },
    start = null,
    pending = null,
    multi = false;
  function apply(next) {
    view = next;
    layer.style.transform =
      next.scale === 1
        ? ""
        : `translate(${next.x}px,${next.y}px) scale(${next.scale})`;
  }
  function reset() {
    fingers.clear();
    pending = start = null;
    multi = false;
    apply({ scale: 1, x: 0, y: 0 });
  }
  const point = (e) => ({ x: e.clientX, y: e.clientY });
  function anchor() {
    start =
      fingers.size === 2 ? { ...view, points: [...fingers.values()] } : null;
  }
  paper.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType !== "touch") return;
      e.stopPropagation();
      if (!fingers.size && (!allowed() || !e.isPrimary)) return;
      fingers.set(e.pointerId, point(e));
      if (fingers.size === 1) {
        pending = e;
      } else {
        pending = null;
        if (!multi) interrupt();
        multi = true;
        anchor();
      }
    },
    true,
  );
  paper.addEventListener(
    "pointermove",
    (e) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, point(e));
      if (multi) {
        e.stopPropagation();
        if (start)
          apply(
            pinchView(
              start,
              ...fingers.values(),
              paper.getBoundingClientRect(),
            ),
          );
      } else if (
        pending &&
        Math.hypot(e.clientX - pending.clientX, e.clientY - pending.clientY) >=
          threshold()
      ) {
        begin(pending);
        pending = null;
      }
    },
    true,
  );
  function end(e) {
    if (!fingers.delete(e.pointerId)) return;
    if (multi) e.stopPropagation();
    if (pending && e.type === "pointerup") tap(pending);
    pending = null;
    anchor();
    if (!fingers.size) multi = false;
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    paper.addEventListener(type, end, true);
  return reset;
}
