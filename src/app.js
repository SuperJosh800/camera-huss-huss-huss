import {
  FilesetResolver,
  PoseLandmarker,
  HandLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/vision_bundle.mjs";
import { ChopDetector, CheeseDetector, DEFAULTS } from "./gestures.js";
import { flashWord, whiteFlash, shatter } from "./effects.js";

const $ = (s) => document.querySelector(s);
const video = $("#video");
const stage = $("#stage");
const fx = $("#fx");
const skeleton = $("#skeleton");
const shatterCanvas = $("#shatter");
const panel = $("#panel");
const statusEl = $("#status");

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm";
const POSE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const HAND_MODEL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const settings = {
  camera: "",
  output: "",
  monitor: true,
  showSkeleton: false,
  opts: {},
  ...JSON.parse(localStorage.getItem("huss-cam") || "{}"),
};
const save = () => localStorage.setItem("huss-cam", JSON.stringify(settings));

const chop = new ChopDetector(settings.opts);
const cheese = new CheeseDetector(settings.opts);

// ---------- Audio ----------
// Two outputs: the chosen device (e.g. VB-Cable, which the call uses as a mic) and, optionally, the speakers.
const audio = {
  main: new AudioContext({ latencyHint: "interactive" }),
  monitor: new AudioContext({ latencyHint: "interactive" }),
  buffers: {}, // name -> { main, monitor }
};

async function loadSound(name) {
  const custom = localStorage.getItem(`huss-cam-sound-${name}`);
  const data = await (await fetch(custom || `audio/${name}.mp3`)).arrayBuffer();
  audio.buffers[name] = {
    main: await audio.main.decodeAudioData(data.slice(0)),
    monitor: await audio.monitor.decodeAudioData(data.slice(0)),
  };
}

function play(name) {
  const b = audio.buffers[name];
  if (!b) return;
  const out = (ctx, buf) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start();
  };
  out(audio.main, b.main);
  // Only use the monitor when the main output is a different device, so speakers don't play it twice.
  if (settings.monitor && settings.output) out(audio.monitor, b.monitor);
}

async function applyOutput() {
  if (!audio.main.setSinkId) return;
  try {
    await audio.main.setSinkId(settings.output || "");
  } catch (e) {
    statusEl.textContent = `Could not use that sound output: ${e.message}`;
  }
}

// ---------- Effects ----------
let busyShattering = false;

function onHuss(e) {
  play("huss");
  const x = Math.min(0.85, Math.max(0.15, 1 - e.x));
  const y = Math.min(0.8, Math.max(0.2, e.y - 0.1));
  flashWord(fx, "huss", "HUSS", x, y);
}

function onCount(n) {
  flashWord(fx, "count", String(n));
}

function onCheese() {
  play("cheese");
  flashWord(fx, "cheese", "CHEESE!");
}

async function onSmash(e) {
  if (busyShattering) return;
  busyShattering = true;
  const snap = document.createElement("canvas");
  snap.width = stage.clientWidth * devicePixelRatio;
  snap.height = stage.clientHeight * devicePixelRatio;
  const ctx = snap.getContext("2d");
  if (video.videoWidth) {
    ctx.translate(snap.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, snap.width, snap.height);
  }
  whiteFlash(fx);
  stage.classList.remove("shake");
  void stage.offsetWidth;
  stage.classList.add("shake");
  await shatter(shatterCanvas, snap, 1 - e.x, e.y);
  busyShattering = false;
}

function handle(events) {
  for (const e of events) {
    if (e.type === "huss") onHuss(e);
    else if (e.type === "count") onCount(e.n);
    else if (e.type === "cheese") onCheese();
    else if (e.type === "smash") onSmash(e);
  }
}

// ---------- Camera + tracking ----------
let pose = null;
let hands = null;
let stream = null;

async function startCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    video: {
      deviceId: settings.camera ? { exact: settings.camera } : undefined,
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
  const ar = video.videoWidth / video.videoHeight || 16 / 9;
  stage.style.setProperty("--ar", `${video.videoWidth} / ${video.videoHeight}`);
  stage.style.setProperty("--ar-num", ar);
}

async function loadModels() {
  statusEl.textContent = "Loading tracking models…";
  const files = await FilesetResolver.forVisionTasks(WASM);
  const make = (Cls, model, extra) =>
    Cls.createFromOptions(files, {
      baseOptions: { modelAssetPath: model, delegate: "GPU" },
      runningMode: "VIDEO",
      ...extra,
    });
  [pose, hands] = await Promise.all([
    make(PoseLandmarker, POSE_MODEL, { numPoses: 1 }),
    make(HandLandmarker, HAND_MODEL, { numHands: 2 }),
  ]);
  statusEl.textContent = "Tracking ready.";
}

let lastVideoTime = -1;
function loop() {
  requestAnimationFrame(loop);
  if (!pose || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  const t = performance.now();
  const p = pose.detectForVideo(video, t).landmarks[0] ?? null;
  const h = hands.detectForVideo(video, t).landmarks;
  const aspect = video.videoWidth / video.videoHeight;
  const cheeseEvents = cheese.update(p, h, t, aspect);
  handle(cheeseEvents);
  // Ignore chops while a cheese smash is in progress so pulling the arm back can't trigger a HUSS.
  const chopEvents = chop.update(p, t);
  if (cheese.state === "idle") handle(chopEvents);
  drawSkeleton(p, h);
}

function drawSkeleton(p, h) {
  const ctx = skeleton.getContext("2d");
  if (!settings.showSkeleton) {
    if (skeleton.width) skeleton.width = 0;
    return;
  }
  skeleton.width = skeleton.clientWidth;
  skeleton.height = skeleton.clientHeight;
  const W = skeleton.width;
  const H = skeleton.height;
  const dot = (pt, color, r = 4) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(pt.x * W, pt.y * H, r, 0, Math.PI * 2);
    ctx.fill();
  };
  if (p) {
    ctx.strokeStyle = "#0f0";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const [a, b] of [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24]]) {
      ctx.moveTo(p[a].x * W, p[a].y * H);
      ctx.lineTo(p[b].x * W, p[b].y * H);
    }
    ctx.stroke();
    for (const i of [0, 11, 12, 15, 16]) dot(p[i], "#0f0", 6);
  }
  for (const hand of h) for (const pt of hand) dot(pt, cheese.state === "idle" ? "#0af" : "#fd0", 3);
  ctx.save();
  ctx.scale(-1, 1);
  ctx.fillStyle = "#fff";
  ctx.font = "16px system-ui";
  ctx.fillText(`cheese: ${cheese.state}`, -W + 10, H - 12);
  ctx.restore();
}

// ---------- Settings UI ----------
async function fillDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const fill = (sel, kind, current, defaultLabel) => {
    sel.innerHTML = "";
    if (defaultLabel) sel.append(new Option(defaultLabel, ""));
    for (const d of devices.filter((d) => d.kind === kind)) {
      sel.append(new Option(d.label || `${kind} ${sel.length + 1}`, d.deviceId));
    }
    sel.value = current;
    if (sel.selectedIndex === -1) sel.selectedIndex = 0;
  };
  fill($("#cameraSel"), "videoinput", settings.camera);
  fill($("#outputSel"), "audiooutput", settings.output, "Default speakers");
  if (!audio.main.setSinkId) {
    $("#outputSel").disabled = true;
    $("#outputSel").title = "This browser can't choose a sound output. Use Chrome or Edge.";
  }
}

$("#cameraSel").onchange = async (e) => {
  settings.camera = e.target.value;
  save();
  await startCamera();
};
$("#outputSel").onchange = async (e) => {
  settings.output = e.target.value;
  save();
  await applyOutput();
};
$("#monitor").checked = settings.monitor;
$("#monitor").onchange = (e) => {
  settings.monitor = e.target.checked;
  save();
};
$("#showSkeleton").checked = settings.showSkeleton;
$("#showSkeleton").onchange = (e) => {
  settings.showSkeleton = e.target.checked;
  save();
};

for (const input of document.querySelectorAll("[data-opt]")) {
  const key = input.dataset.opt;
  const out = input.parentElement.querySelector("output");
  const show = () => (out.textContent = input.value);
  input.value = settings.opts[key] ?? DEFAULTS[key];
  show();
  input.oninput = () => {
    const v = Number(input.value);
    settings.opts[key] = chop.opts[key] = cheese.opts[key] = v;
    show();
    save();
  };
}
$("#resetOpts").onclick = () => {
  settings.opts = {};
  save();
  for (const input of document.querySelectorAll("[data-opt]")) {
    input.value = DEFAULTS[input.dataset.opt];
    input.dispatchEvent(new Event("input"));
  }
  settings.opts = {};
  save();
};

for (const input of document.querySelectorAll("[data-sound]")) {
  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        localStorage.setItem(`huss-cam-sound-${input.dataset.sound}`, reader.result);
      } catch {
        statusEl.textContent = "That sound file is too big. Keep it under about 3 MB.";
        return;
      }
      await loadSound(input.dataset.sound);
      play(input.dataset.sound);
    };
    reader.readAsDataURL(file);
  };
}
$("#resetSounds").onclick = async () => {
  for (const name of ["huss", "cheese"]) {
    localStorage.removeItem(`huss-cam-sound-${name}`);
    await loadSound(name);
  }
};

const tests = {
  huss: () => onHuss({ x: 0.3 + Math.random() * 0.4, y: 0.45 }),
  cheese: () => onCheese(),
  smash: () => onSmash({ x: 0.5, y: 0.5 }),
};
for (const b of document.querySelectorAll("[data-test]")) b.onclick = tests[b.dataset.test];

const togglePanel = () => (panel.hidden = !panel.hidden);
$("#toggleUi").onclick = togglePanel;
addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
  const k = e.key.toLowerCase();
  if (k === "s") togglePanel();
  else if (k === "h") tests.huss();
  else if (k === "c") tests.cheese();
  else if (k === "x") tests.smash();
});

// ---------- Start ----------
$("#startBtn").onclick = async () => {
  $("#startBtn").disabled = true;
  $("#startError").textContent = "";
  try {
    await Promise.all([audio.main.resume(), audio.monitor.resume()]);
    await Promise.all([loadSound("huss"), loadSound("cheese")]);
    await startCamera();
    await fillDevices();
    await applyOutput();
    $("#start").remove();
    loop();
    await loadModels();
  } catch (e) {
    $("#startBtn").disabled = false;
    $("#startError").textContent =
      e.name === "NotAllowedError" ? "Camera permission was blocked. Allow it in the address bar and try again." : e.message;
    statusEl.textContent = e.message;
  }
};
