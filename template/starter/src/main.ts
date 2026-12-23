import * as THREE from "three";
import { attachDimillianProbe, type DimillianPose } from "../dimillian-studio/probe/dimillian-probe";

// 5 分钟起跑灰盒：已内置渲染器、碰撞边界、WASD 真实位移脚步计数、Web Audio 挂钩与 window.__DIMILLIAN__
const app = document.getElementById("app")!;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x161c24);
scene.fog = new THREE.FogExp2(0x161c24, 0.035);

const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.05, 200);
camera.rotation.order = "YXZ";

// 基础灰盒空间（6x3.6x6 演示厅，可替换为真实场景几何与烘焙 Lightmap）
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(12, 12),
  new THREE.MeshStandardMaterial({ color: 0x356958, roughness: 0.25, metalness: 0.05 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const wall = new THREE.Mesh(
  new THREE.BoxGeometry(12, 4, 0.3),
  new THREE.MeshStandardMaterial({ color: 0x9fa3a7, roughness: 0.85 })
);
wall.position.set(0, 2, -6);
wall.receiveShadow = true;
scene.add(wall);

const sun = new THREE.DirectionalLight(0xffcf96, 3.0);
sun.position.set(6, 9, 5);
sun.castShadow = true;
scene.add(sun);

const bounceFill = new THREE.HemisphereLight(0x4d7e6c, 0x264d3e, 0.9);
scene.add(bounceFill);

const flashlight = new THREE.SpotLight(0xfff5e4, 0, 18, Math.PI / 5, 0.55, 1.5);
camera.add(flashlight);
camera.add(flashlight.target);
flashlight.target.position.set(0, 0, -1);
scene.add(camera);

const loaderEl = document.getElementById("dimillian-loader");
let sceneReady = false;
let photoMode = false;
let nativeRes = true;
let fixedExposure: number | null = null;
let exposureBias = 0;
let deterministic = false;
let footstepCount = 0;
let strideAccum = 0;
const keys = new Set<string>();
const pose: DimillianPose = { x: 0, y: 1.65, z: 3.5, yaw: 0, pitch: -0.08 };

// 延迟初始化 Web Audio Master（含 MediaStreamDestination 供 record_audio.mjs 录制）
let audioCtx: AudioContext | null = null;
let audioDest: MediaStreamAudioDestinationNode | null = null;
function ensureAudio() {
  if (audioCtx) return;
  audioCtx = new AudioContext();
  const master = audioCtx.createGain();
  master.gain.value = 0.25;
  audioDest = audioCtx.createMediaStreamDestination();
  master.connect(audioCtx.destination);
  master.connect(audioDest);
  // 极轻微机械底噪占位，后续由 Web Audio 声景引擎替换
  const osc = audioCtx.createOscillator();
  osc.type = "sine";
  osc.frequency.value = 58;
  const g = audioCtx.createGain();
  g.gain.value = 0.04;
  osc.connect(g).connect(master);
  osc.start();
}
window.addEventListener("pointerdown", ensureAudio, { once: true });

function syncSize() {
  if (photoMode) {
    renderer.setPixelRatio(1);
    renderer.setSize(3840, 2160, false);
    camera.aspect = 3840 / 2160;
    camera.updateProjectionMatrix();
    return;
  }
  const dpr = nativeRes ? window.devicePixelRatio || 1 : 1;
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", syncSize);
syncSize();

function applyPose(next: DimillianPose) {
  pose.x = next.x;
  pose.y = next.y;
  pose.z = next.z;
  pose.yaw = next.yaw;
  pose.pitch = next.pitch;
  camera.position.set(pose.x, pose.y, pose.z);
  camera.rotation.set(pose.pitch, pose.yaw, 0, "YXZ");
  camera.updateMatrixWorld(true);
}

function updateExposure() {
  const base = fixedExposure !== null ? Math.pow(2, fixedExposure) : 1.0;
  renderer.toneMappingExposure = base * Math.pow(2, exposureBias);
}

function renderNow() {
  updateExposure();
  renderer.render(scene, camera);
}

applyPose(pose);

attachDimillianProbe({
  views: [
    { name: "opening", room: "main_hall", pose: { x: 0, y: 1.65, z: 3.5, yaw: 0, pitch: -0.08 }, compareBounce: true },
    { name: "underfoot", room: "main_hall", pose: { x: 0, y: 1.65, z: 1.0, yaw: 0, pitch: -1.15 } },
  ],
  thresholds: [
    { name: "center_line", pos: [0, 1.65, 0], normal: [0, 0, -1] },
  ],
  hooks: {
    applyPose,
    readPose: () => ({ room: pose.z < 0 ? "north_zone" : "main_hall", pose: { ...pose } }),
    renderNow,
    onToggle(name, enabled) {
      if (name === "bouncedLight") bounceFill.visible = enabled;
      else if (name === "flashlight") flashlight.intensity = enabled ? 10 : 0;
      else if (name === "haze") scene.fog = enabled ? new THREE.FogExp2(0x161c24, 0.035) : null;
      else if (name === "nativeResolution") {
        nativeRes = enabled;
        syncSize();
      }
    },
    onFixedExposure(ev) {
      fixedExposure = ev;
      updateExposure();
    },
    onExposureBias(bias) {
      exposureBias = bias;
      updateExposure();
    },
    onDeterministic(enabled) {
      deterministic = enabled;
    },
    readRendererStats() {
      const size = new THREE.Vector2();
      renderer.getDrawingBufferSize(size);
      return {
        renderWidth: Math.round(size.x),
        renderHeight: Math.round(size.y),
        dpr: renderer.getPixelRatio(),
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        workerQueue: 0,
        workerDiscards: 0,
        footstepCount,
        grounded: true,
      };
    },
    getCanvas: () => renderer.domElement,
    photoSize(enabled) {
      photoMode = enabled;
      syncSize();
    },
    async getAudioStream() {
      ensureAudio();
      if (audioCtx && audioCtx.state === "suspended") {
        await audioCtx.resume().catch(() => {});
      }
      return audioDest?.stream ?? null;
    },
    isReady: () => sceneReady && (!loaderEl || loaderEl.hidden),
  },
});

if (loaderEl) loaderEl.hidden = true;
sceneReady = true;

window.addEventListener("keydown", (e) => keys.add(e.code));
window.addEventListener("keyup", (e) => keys.delete(e.code));

let last = performance.now();
function loop(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (!deterministic) {
    const speed = 2.8;
    const forward = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0);
    const strafe = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0);
    if (forward !== 0 || strafe !== 0) {
      const sin = Math.sin(pose.yaw);
      const cos = Math.cos(pose.yaw);
      const rawX = pose.x + (-sin * forward + cos * strafe) * speed * dt;
      const rawZ = pose.z + (-cos * forward - sin * strafe) * speed * dt;
      // 简单房界碰撞：严格按碰撞后的真实位移驱动脚步计数（顶墙不空踏！）
      const clampedX = Math.max(-5.4, Math.min(5.4, rawX));
      const clampedZ = Math.max(-5.4, Math.min(5.4, rawZ));
      const moved = Math.hypot(clampedX - pose.x, clampedZ - pose.z);
      pose.x = clampedX;
      pose.z = clampedZ;
      strideAccum += moved;
      if (strideAccum >= 0.72) {
        footstepCount += 1;
        strideAccum -= 0.72;
      }
      applyPose(pose);
    }
  }

  renderNow();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
