// On-screen text and the glass shatter. Positions are fractions of the stage (0..1), as seen on screen.

export function flashWord(layer, kind, text, x = 0.5, y = 0.5) {
  const el = document.createElement("div");
  el.className = `word ${kind}`;
  el.textContent = text;
  if (kind === "huss") {
    el.style.left = `${x * 100}%`;
    el.style.top = `${y * 100}%`;
    el.style.setProperty("--rot", `${(Math.random() - 0.5) * 24}deg`);
  }
  el.addEventListener("animationend", () => el.remove());
  layer.append(el);
}

export function whiteFlash(layer) {
  const el = document.createElement("div");
  el.className = "flash";
  el.addEventListener("animationend", () => el.remove());
  layer.append(el);
}

const CRACK_MS = 260;
const FALL_MS = 1500;

// Freezes `snapshot` (a canvas the size of the stage), cracks it from (px, py), then drops the shards.
export function shatter(canvas, snapshot, px, py) {
  const W = (canvas.width = snapshot.width);
  const H = (canvas.height = snapshot.height);
  const ctx = canvas.getContext("2d");
  const cx = px * W;
  const cy = py * H;
  const diag = Math.hypot(W, H);

  // Radial cracks crossed by jagged rings. Points are shared by neighbouring shards so they fit together.
  const rays = 13 + Math.floor(Math.random() * 5);
  const rings = [0.04, 0.1, 0.19, 0.31, 0.47, 0.7, 1.5].map((r) => r * diag);
  const angles = [];
  for (let i = 0; i < rays; i++) angles.push(((i + 0.5 + (Math.random() - 0.5) * 0.7) / rays) * Math.PI * 2);
  const pts = rings.map((r, k) =>
    angles.map((a) => {
      const rr = k === rings.length - 1 ? r : r * (0.8 + Math.random() * 0.4);
      const aa = a + (Math.random() - 0.5) * 0.12;
      return [cx + Math.cos(aa) * rr, cy + Math.sin(aa) * rr];
    }),
  );

  const shards = [];
  for (let i = 0; i < rays; i++) {
    const j = (i + 1) % rays;
    shards.push(makeShard([[cx, cy], pts[0][i], pts[0][j]], cx, cy, 0));
    for (let k = 0; k < rings.length - 1; k++) {
      shards.push(makeShard([pts[k][i], pts[k][j], pts[k + 1][j], pts[k + 1][i]], cx, cy, k + 1));
    }
  }

  const start = performance.now();
  return new Promise((resolve) => {
    function frame(now) {
      const t = now - start;
      ctx.clearRect(0, 0, W, H);
      if (t < CRACK_MS) {
        ctx.drawImage(snapshot, 0, 0);
        drawCracks(ctx, shards, Math.min(1, t / (CRACK_MS * 0.6)), cx, cy, diag);
      } else {
        const ft = (t - CRACK_MS) / 1000;
        for (const s of shards) drawShard(ctx, snapshot, s, ft, H);
      }
      if (t < CRACK_MS + FALL_MS) requestAnimationFrame(frame);
      else {
        ctx.clearRect(0, 0, W, H);
        resolve();
      }
    }
    requestAnimationFrame(frame);
  });
}

function makeShard(poly, cx, cy, ring) {
  let mx = 0;
  let my = 0;
  for (const [x, y] of poly) {
    mx += x;
    my += y;
  }
  mx /= poly.length;
  my /= poly.length;
  const dx = mx - cx;
  const dy = my - cy;
  const d = Math.hypot(dx, dy) || 1;
  const speed = (900 / (1 + ring * 0.6)) * (0.6 + Math.random() * 0.8);
  return {
    poly,
    mx,
    my,
    ring,
    vx: (dx / d) * speed,
    vy: (dy / d) * speed - 250 * Math.random(),
    spin: (Math.random() - 0.5) * 8,
    delay: ring * 0.05 + Math.random() * 0.08,
  };
}

function drawCracks(ctx, shards, progress, cx, cy, diag) {
  ctx.save();
  // Only show cracks out to a radius that grows with progress.
  ctx.beginPath();
  ctx.arc(cx, cy, diag * progress, 0, Math.PI * 2);
  ctx.clip();
  ctx.lineJoin = "round";
  for (const [width, style] of [
    [5, "rgba(0,0,0,0.35)"],
    [2, "rgba(255,255,255,0.95)"],
  ]) {
    ctx.lineWidth = width;
    ctx.strokeStyle = style;
    ctx.beginPath();
    for (const s of shards) tracePoly(ctx, s.poly);
    ctx.stroke();
  }
  ctx.restore();
}

function drawShard(ctx, img, s, ft, H) {
  const t = Math.max(0, ft - s.delay);
  const x = s.vx * t;
  const y = s.vy * t + 0.5 * 2600 * t * t;
  if (s.my + y > H + 400) return;
  ctx.save();
  ctx.translate(s.mx + x, s.my + y);
  ctx.rotate(s.spin * t);
  ctx.translate(-s.mx, -s.my);
  ctx.beginPath();
  tracePoly(ctx, s.poly);
  ctx.save();
  ctx.clip();
  ctx.drawImage(img, 0, 0);
  ctx.fillStyle = "rgba(200,230,255,0.08)";
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.stroke();
  ctx.restore();
}

function tracePoly(ctx, poly) {
  ctx.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
  ctx.closePath();
}
