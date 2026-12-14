// Gesture detectors. Pure logic over MediaPipe landmarks so they can be unit tested.
// All coordinates are MediaPipe normalized image coordinates (0..1, y grows downward),
// in the raw (unmirrored) camera image.

// Pose landmark indices
export const POSE = { NOSE: 0, L_SHOULDER: 11, R_SHOULDER: 12, L_WRIST: 15, R_WRIST: 16 };
// Hand landmark indices
const WRIST = 0;
const MIDDLE_MCP = 9;
const FINGERS = [
  [8, 6], // index tip, pip
  [12, 10], // middle
  [16, 14], // ring
  [20, 18], // pinky
];

const visible = (p, min = 0.5) => p && (p.visibility === undefined || p.visibility >= min);
const dist = (a, b, aspect = 1) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

export const DEFAULTS = {
  // HUSS chop
  chopOutReach: 1.1, // wrist distance from body centre (in shoulder widths) that counts as "arm out to the side"
  chopCross: 0.0, // wrist must pass this far across the body centre (shoulder widths) to count as a chop
  chopMinRise: 0.0, // how much higher (shoulder widths) the wrist must end than it started
  chopMaxMs: 700, // the chop must finish within this time after the arm was out
  chopCooldownMs: 150,
  // CHEESE smash
  fistHoldMs: 250, // how long a raised fist must be held to start the countdown
  countdownStepMs: 800,
  armedWindowMs: 2500, // time after "1" to throw the arm forward
  cheeseGrow: 1.35, // hand must look this much bigger than when pulled back to count as thrown forward
  smashGrow: 2.0, // hand must look this much bigger than when pulled back to count as slamming the screen
  smashHandWidth: 0.3, // or the hand takes up this fraction of the frame width
  smashAutoMs: 700, // shatter anyway this long after CHEESE if the slam was not seen
  cooldownMs: 1500,
};

export function isFist(hand) {
  const w = hand[WRIST];
  let curled = 0;
  for (const [tip, pip] of FINGERS) if (dist(hand[tip], w) < dist(hand[pip], w)) curled++;
  return curled >= 3;
}

export function handSize(hand, aspect = 1) {
  return dist(hand[WRIST], hand[MIDDLE_MCP], aspect);
}

export function handCenter(hand) {
  let x = 0;
  let y = 0;
  for (const p of hand) {
    x += p.x;
    y += p.y;
  }
  return { x: x / hand.length, y: y / hand.length };
}

export function handWidth(hand) {
  let min = Infinity;
  let max = -Infinity;
  for (const p of hand) {
    min = Math.min(min, p.x);
    max = Math.max(max, p.x);
  }
  return max - min;
}

// Detects alternating karate chops: an arm held out to the side swings up and across the body.
// Each chop fires one "huss" event.
export class ChopDetector {
  constructor(opts = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.arms = {
      left: { shoulder: POSE.L_SHOULDER, wrist: POSE.L_WRIST, armedAt: null, startY: 0, reach: 0 },
      right: { shoulder: POSE.R_SHOULDER, wrist: POSE.R_WRIST, armedAt: null, startY: 0, reach: 0 },
    };
    this.lastFire = -Infinity;
  }

  update(pose, t) {
    const events = [];
    if (!pose) return events;
    const ls = pose[POSE.L_SHOULDER];
    const rs = pose[POSE.R_SHOULDER];
    if (!visible(ls) || !visible(rs)) return events;
    const midX = (ls.x + rs.x) / 2;
    const width = Math.abs(ls.x - rs.x);
    if (width < 0.02) return events;
    const o = this.opts;

    for (const [name, arm] of Object.entries(this.arms)) {
      const sh = pose[arm.shoulder];
      const wr = pose[arm.wrist];
      if (!visible(wr, 0.3)) continue;
      // Positive reach = wrist on this arm's own side of the body, negative = crossed over.
      const reach = ((wr.x - midX) * Math.sign(sh.x - midX)) / width;
      arm.reach = reach;
      if (reach >= o.chopOutReach) {
        arm.armedAt = t;
        arm.startY = wr.y;
        continue;
      }
      if (arm.armedAt === null) continue;
      if (t - arm.armedAt > o.chopMaxMs) {
        arm.armedAt = null;
        continue;
      }
      const rise = (arm.startY - wr.y) / width;
      if (reach <= -o.chopCross && rise >= o.chopMinRise && t - this.lastFire >= o.chopCooldownMs) {
        arm.armedAt = null;
        this.lastFire = t;
        events.push({ type: "huss", arm: name, x: wr.x, y: wr.y });
      }
    }
    return events;
  }
}

// Detects the cheese smash: raise a fist to start "3, 2, 1", pull it back behind your head,
// throw it forward for "CHEESE", and slam it at the camera to shatter the screen.
export class CheeseDetector {
  constructor(opts = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.reset();
  }

  reset() {
    this.state = "idle";
    this.since = 0;
    this.fistSince = null;
    this.count = 0;
    this.minSize = Infinity;
    this.last = null; // last tracked hand: { x, y, size, width, t }
    this.pulledBack = false;
    this.wristIdx = null;
  }

  // hands: array of hand landmark arrays. aspect: video width / height.
  update(pose, hands, t, aspect = 16 / 9) {
    const o = this.opts;
    const events = [];
    const go = (state) => {
      this.state = state;
      this.since = t;
    };
    const shoulderY = shoulderLine(pose);

    if (this.state === "idle") {
      const fist = hands.find((h) => isFist(h) && h[WRIST].y < (shoulderY ?? 0.45));
      if (!fist) {
        this.fistSince = null;
        return events;
      }
      this.fistSince ??= t;
      if (t - this.fistSince < o.fistHoldMs) return events;
      this.track(fist, t, aspect);
      this.minSize = this.last.size;
      this.wristIdx = nearestPoseWrist(pose, fist[WRIST]);
      this.count = 3;
      go("countdown");
      events.push({ type: "count", n: 3 });
      return events;
    }

    const hand = this.pickHand(hands);
    if (hand) this.track(hand, t, aspect);
    const wrist = this.wristIdx !== null && pose ? pose[this.wristIdx] : null;
    const nose = pose ? pose[POSE.NOSE] : null;
    const wristAboveHead = visible(wrist, 0.3) && visible(nose) && wrist.y < nose.y;

    if (this.state === "countdown" || this.state === "armed") {
      if (hand) this.minSize = Math.min(this.minSize, this.last.size);
      if (wristAboveHead) this.pulledBack = true;
    }

    if (this.state === "countdown") {
      const n = 3 - Math.floor((t - this.since) / o.countdownStepMs);
      if (n < this.count) {
        this.count = n;
        events.push({ type: "count", n });
        if (n === 1) go("armed");
      }
      return events;
    }

    if (this.state === "armed") {
      const grown = hand && this.last.size >= this.minSize * o.cheeseGrow;
      const cameDown = this.pulledBack && visible(wrist, 0.3) && visible(nose) && wrist.y > nose.y;
      if (grown || cameDown) {
        go("thrown");
        events.push({ type: "cheese", ...this.point() });
      } else if (t - this.since > o.armedWindowMs) {
        events.push({ type: "cancel" });
        this.reset();
      }
      return events;
    }

    if (this.state === "thrown") {
      const slam =
        hand && (this.last.size >= this.minSize * o.smashGrow || this.last.width >= o.smashHandWidth);
      if (slam || t - this.since >= o.smashAutoMs) {
        events.push({ type: "smash", ...this.point() });
        go("cooldown");
      }
      return events;
    }

    if (this.state === "cooldown" && t - this.since >= o.cooldownMs) this.reset();
    return events;
  }

  track(hand, t, aspect) {
    const c = handCenter(hand);
    this.last = { x: c.x, y: c.y, size: handSize(hand, aspect), width: handWidth(hand), t };
  }

  pickHand(hands) {
    if (!hands.length) return null;
    if (!this.last) return hands[0];
    let best = null;
    let bestD = Infinity;
    for (const h of hands) {
      const d = dist(handCenter(h), this.last);
      if (d < bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  point() {
    return this.last ? { x: this.last.x, y: this.last.y } : { x: 0.5, y: 0.5 };
  }
}

function shoulderLine(pose) {
  if (!pose) return null;
  const ls = pose[POSE.L_SHOULDER];
  const rs = pose[POSE.R_SHOULDER];
  if (!visible(ls) || !visible(rs)) return null;
  return (ls.y + rs.y) / 2;
}

function nearestPoseWrist(pose, p) {
  if (!pose) return null;
  const l = pose[POSE.L_WRIST];
  const r = pose[POSE.R_WRIST];
  return dist(l, p) <= dist(r, p) ? POSE.L_WRIST : POSE.R_WRIST;
}
