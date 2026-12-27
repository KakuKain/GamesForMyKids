import test from "node:test";
import assert from "node:assert/strict";
import { pinchView, installZoom } from "../modules/zoom.js";
import { closeMaskSeams } from "../modules/regions.js";

test("pinch keeps the midpoint anchored and clamps panning and zoom", () => {
  const start = {
    scale: 1,
    x: 0,
    y: 0,
    points: [
      { x: 110, y: 220 },
      { x: 210, y: 220 },
    ],
  };
  const rect = { left: 10, top: 20, width: 300, height: 500 };
  assert.deepEqual(
    pinchView(start, { x: 60, y: 220 }, { x: 260, y: 220 }, rect),
    { scale: 2, x: -150, y: -200 },
  );
  assert.deepEqual(
    pinchView(start, { x: 120, y: 100 }, { x: 130, y: 100 }, rect),
    { scale: 1, x: 0, y: 0 },
  );
  assert.deepEqual(
    pinchView(start, { x: 1000, y: -1500 }, { x: 1800, y: -1500 }, rect),
    { scale: 5, x: 0, y: -2000 },
  );
});
test("touch taps paint once, two fingers pan without painting, and cancel leaves no pending tap", () => {
  const handlers = {},
    layer = { style: {} },
    events = [];
  const reset = installZoom(
    {
      addEventListener: (type, fn) => (handlers[type] = fn),
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 300,
        height: 500,
      }),
    },
    layer,
    {
      allowed: () => true,
      tap: () => events.push("tap"),
      begin: () => events.push("draw"),
      interrupt: () => events.push("cancel"),
    },
  );
  const send = (type, id, x) =>
    handlers["pointer" + type]({
      pointerId: id,
      type: "pointer" + type,
      isPrimary: id === 1,
      pointerType: "touch",
      clientX: x,
      clientY: 100,
      stopPropagation() {},
    });
  send("down", 1, 100);
  send("up", 1, 100);
  send("down", 1, 100);
  send("down", 2, 200);
  send("move", 2, 300);
  send("up", 1, 100);
  send("up", 2, 300);
  assert.match(layer.style.transform, /scale\(2\)/);
  send("down", 1, 80);
  send("cancel", 1, 80);
  send("down", 1, 80);
  send("move", 1, 85);
  send("down", 2, 120);
  send("up", 2, 120);
  send("up", 1, 85);
  assert.deepEqual(events, ["tap", "cancel", "draw", "cancel"]);
  reset();
  assert.equal(layer.style.transform, "");
});
test("mask seams are closed only between matching labels", () => {
  const labels = Uint16Array.from([
    1, 1, 1, 2, 2, 1, 0, 1, 0, 2, 1, 1, 1, 2, 2,
  ]);
  closeMaskSeams(labels, 5, 3);
  assert.equal(labels[6], 1);
  assert.equal(labels[8], 0);
});
