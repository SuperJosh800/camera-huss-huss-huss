import { test } from "node:test";
import assert from "node:assert/strict";
import { ChopDetector, CheeseDetector, POSE, isFist } from "../src/gestures.js";

// In the raw camera image the subject's left shoulder appears on the right.
function pose({ lw = [0.62, 0.8], rw = [0.38, 0.8], nose = [0.5, 0.3] } = {}) {
  const p = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
  p[POSE.NOSE] = { x: nose[0], y: nose[1], visibility: 1 };
  p[POSE.L_SHOULDER] = { x: 0.6, y: 0.5, visibility: 1 };
  p[POSE.R_SHOULDER] = { x: 0.4, y: 0.5, visibility: 1 };
  p[POSE.L_WRIST] = { x: lw[0], y: lw[1], visibility: 1 };
  p[POSE.R_WRIST] = { x: rw[0], y: rw[1], visibility: 1 };
  return p;
}

// A hand whose wrist-to-knuckle length is `size`, centred near (x, y).
function hand(x, y, size, fist = true) {
  const h = Array.from({ length: 21 }, () => ({ x, y }));
  h[0] = { x, y: y + size };
  const cols = { 5: -0.3, 9: -0.1, 13: 0.1, 17: 0.3 };
  for (const [mcp, dx] of Object.entries(cols)) {
    const m = Number(mcp);
    h[m] = { x: x + dx * size, y };
    h[m + 1] = { x: x + dx * size, y: y - 0.4 * size }; // pip
    h[m + 2] = { x: x + dx * size, y: y - 0.6 * size };
    h[m + 3] = { x: x + dx * size, y: fist ? y + 0.3 * size : y - 0.9 * size }; // tip
  }
  h[9] = { x, y }; // middle knuckle straight above the wrist so size is exact
  return h;
}

function run(detector, frames) {
  const events = [];
  for (const [t, ...args] of frames) events.push(...detector.update(...args, t));
  return events;
}

test("alternating chops each fire one huss", () => {
  const d = new ChopDetector();
  const events = run(d, [
    [0, pose({ lw: [0.85, 0.5] })], // left arm out to the side
    [100, pose({ lw: [0.6, 0.42] })],
    [200, pose({ lw: [0.4, 0.35] })], // up and across the body
    [300, pose({ lw: [0.4, 0.35], rw: [0.15, 0.5] })], // right arm out
    [400, pose({ lw: [0.4, 0.35], rw: [0.62, 0.36] })], // right arm across
  ]);
  assert.deepEqual(
    events.map((e) => [e.type, e.arm]),
    [
      ["huss", "left"],
      ["huss", "right"],
    ],
  );
});

test("the same arm must go back out before it can chop again", () => {
  const d = new ChopDetector();
  const events = run(d, [
    [0, pose({ lw: [0.85, 0.5] })],
    [150, pose({ lw: [0.4, 0.35] })],
    [300, pose({ lw: [0.38, 0.33] })], // still across: no repeat
    [450, pose({ lw: [0.4, 0.35] })],
    [600, pose({ lw: [0.86, 0.5] })], // back out
    [750, pose({ lw: [0.4, 0.35] })],
  ]);
  assert.equal(events.length, 2);
});

test("ordinary arm movements do not fire", () => {
  const slow = run(new ChopDetector(), [
    [0, pose({ lw: [0.85, 0.5] })],
    [1000, pose({ lw: [0.4, 0.35] })], // too slow
  ]);
  const notExtended = run(new ChopDetector(), [
    [0, pose({ lw: [0.7, 0.6] })], // hand near the body, as when talking
    [150, pose({ lw: [0.4, 0.4] })],
  ]);
  const downward = run(new ChopDetector(), [
    [0, pose({ lw: [0.85, 0.4] })],
    [150, pose({ lw: [0.4, 0.65] })], // chops down instead of up
  ]);
  const notAcross = run(new ChopDetector(), [
    [0, pose({ lw: [0.85, 0.5] })],
    [150, pose({ lw: [0.55, 0.35] })], // stops before the body centre
  ]);
  assert.deepEqual([slow, notExtended, downward, notAcross], [[], [], [], []]);
});

test("fist detection", () => {
  assert.equal(isFist(hand(0.5, 0.3, 0.05, true)), true);
  assert.equal(isFist(hand(0.5, 0.3, 0.05, false)), false);
});

// Raise a fist, count down 3-2-1 while pulled back, throw forward, slam.
function cheeseRun(d, { throwAt = 2000, slamSize = 0.08 } = {}) {
  const frames = [];
  for (let t = 0; t <= 300; t += 50) frames.push([t, pose(), [hand(0.4, 0.3, 0.05)]]);
  for (let t = 350; t < throwAt; t += 50) frames.push([t, pose(), [hand(0.42, 0.2, 0.035)]]); // pulled back
  frames.push([throwAt, pose(), [hand(0.45, 0.4, 0.05)]]);
  frames.push([throwAt + 100, pose(), [hand(0.5, 0.45, slamSize)]]);
  return run(d, frames.map(([t, p, h]) => [t, p, h]));
}

test("cheese smash runs 3, 2, 1, CHEESE, smash in order", () => {
  const events = cheeseRun(new CheeseDetector());
  assert.deepEqual(
    events.map((e) => (e.type === "count" ? e.n : e.type)),
    [3, 2, 1, "cheese", "smash"],
  );
  const smash = events.at(-1);
  assert.ok(Math.abs(smash.x - 0.5) < 0.05 && Math.abs(smash.y - 0.45) < 0.1);
});

test("throwing before 1 does not fire CHEESE early", () => {
  const d = new CheeseDetector();
  const events = [];
  for (let t = 0; t <= 300; t += 50) events.push(...d.update(pose(), [hand(0.4, 0.3, 0.05)], t));
  events.push(...d.update(pose(), [hand(0.4, 0.3, 0.1)], 600)); // big throw during "3"
  assert.ok(!events.some((e) => e.type === "cheese"));
  assert.equal(d.state, "countdown");
});

test("countdown only starts from a raised fist held briefly", () => {
  const openHand = run(new CheeseDetector(), [
    [0, pose(), [hand(0.4, 0.3, 0.05, false)]],
    [400, pose(), [hand(0.4, 0.3, 0.05, false)]],
  ]);
  const lowFist = run(new CheeseDetector(), [
    [0, pose(), [hand(0.4, 0.7, 0.05)]],
    [400, pose(), [hand(0.4, 0.7, 0.05)]],
  ]);
  const flicker = run(new CheeseDetector(), [
    [0, pose(), [hand(0.4, 0.3, 0.05)]],
    [100, pose(), []],
    [300, pose(), [hand(0.4, 0.3, 0.05)]],
  ]);
  assert.deepEqual([openHand, lowFist, flicker], [[], [], []]);
});

test("arm hidden behind the head still gives CHEESE when it comes back down", () => {
  const d = new CheeseDetector();
  const events = [];
  for (let t = 0; t <= 300; t += 50) events.push(...d.update(pose({ lw: [0.4, 0.3] }), [hand(0.4, 0.3, 0.05)], t));
  // hand disappears behind the head, pose wrist is above the nose
  for (let t = 350; t < 2000; t += 50) events.push(...d.update(pose({ lw: [0.5, 0.15] }), [], t));
  events.push(...d.update(pose({ lw: [0.5, 0.45] }), [], 2000));
  assert.equal(events.at(-1).type, "cheese");
});

test("screen still smashes if the fist is lost after CHEESE, and resets after", () => {
  const d = new CheeseDetector();
  const events = cheeseRun(d, { slamSize: 0.05 }); // slam not seen
  assert.equal(events.at(-1).type, "cheese");
  events.push(...d.update(pose(), [], 2600));
  assert.equal(events.at(-1).type, "cheese"); // waits a moment for the slam
  events.push(...d.update(pose(), [], 2750));
  assert.equal(events.at(-1).type, "smash");
  d.update(pose(), [], 4300);
  assert.equal(d.state, "idle");
});

test("countdown cancels if the arm is never thrown", () => {
  const d = new CheeseDetector();
  const types = cheeseRun(d, { throwAt: 4500 }).map((e) => e.type);
  assert.deepEqual(types.slice(3), ["cancel"]);
  assert.equal(d.state, "idle");
});
