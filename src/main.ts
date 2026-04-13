import * as THREE from 'three';
import { TollPlazaGame, type GameStats } from './game';
import './styles.css';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('Application root element was not found.');
}

app.innerHTML = `
  <div class="shell">
    <canvas class="scene" id="scene"></canvas>

    <div class="hud">
      <section class="panel panel--intro">
        <div class="eyebrow">Architecture Demo</div>
        <h1>VLIW vs Standard Issue</h1>
        <p>
          Each car represents an instruction. The left plaza shows VLIW parallel issue, where
          independent work can use several lanes at once. The right plaza shows standard single-issue
          execution, where everything waits behind one lane.
        </p>
      </section>

      <section class="panel panel--hint">
        Static overview shows both processors side by side. VLIW can issue independent instructions in
        parallel, while standard issue keeps the work serialized behind one lane.
      </section>

      <div class="hud__row hud__row--comparison">
        <section class="panel metric-panel metric-panel--comparison metric-panel--vliw">
          <div class="label">VLIW mode</div>
          <div class="metric-panel__value" id="vliw-rate">0</div>
          <div class="metric-panel__meta" id="vliw-lane">4 issue lanes open</div>
          <div class="metric-panel__meta" id="vliw-queue">Decode queue: 0</div>
          <div class="metric-panel__meta" id="vliw-vehicles">Active vehicles: 0</div>
        </section>

        <section class="panel metric-panel metric-panel--comparison metric-panel--standard">
          <div class="label">Standard mode</div>
          <div class="metric-panel__value" id="standard-rate">0</div>
          <div class="metric-panel__meta" id="standard-lane">1 universal lane open</div>
          <div class="metric-panel__meta" id="standard-queue">Decode queue: 0</div>
          <div class="metric-panel__meta" id="standard-vehicles">Active vehicles: 0</div>
        </section>
      </div>
    </div>
  </div>
`;

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const vliwRate = document.querySelector<HTMLDivElement>('#vliw-rate')!;
const vliwLane = document.querySelector<HTMLDivElement>('#vliw-lane')!;
const vliwQueue = document.querySelector<HTMLDivElement>('#vliw-queue')!;
const vliwVehicles = document.querySelector<HTMLDivElement>('#vliw-vehicles')!;
const standardRate = document.querySelector<HTMLDivElement>('#standard-rate')!;
const standardLane = document.querySelector<HTMLDivElement>('#standard-lane')!;
const standardQueue = document.querySelector<HTMLDivElement>('#standard-queue')!;
const standardVehicles = document.querySelector<HTMLDivElement>('#standard-vehicles')!;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa8d8ff);

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 500);
const cameraPosition = new THREE.Vector3(112, 150, 112);
const cameraTarget = new THREE.Vector3(0, 6.5, 0);
const baseViewSize = 40;

function frameCamera(): void {
  camera.position.copy(cameraPosition);
  camera.lookAt(cameraTarget);
}

function resizeCamera(): void {
  const aspect = window.innerWidth / window.innerHeight;
  const halfHeight = Math.max(baseViewSize, baseViewSize / aspect);
  const halfWidth = halfHeight * aspect;
  camera.left = -halfWidth;
  camera.right = halfWidth;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.updateProjectionMatrix();
  frameCamera();
}

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const hemisphereLight = new THREE.HemisphereLight(0xeaf6ff, 0x4e5c39, 2.0);
scene.add(hemisphereLight);

const sunLight = new THREE.DirectionalLight(0xfff1d8, 2.8);
sunLight.position.set(36, 56, 28);
scene.add(sunLight);

const fillLight = new THREE.DirectionalLight(0x97ccff, 0.9);
fillLight.position.set(-30, 24, 50);
scene.add(fillLight);

const vliwGame = new TollPlazaGame(scene, {
  offsetX: -16,
  offsetY: 8.6,
  offsetZ: 16,
  laneCount: 4,
  modeBannerText: 'VLIW',
  modeTitle: 'PARALLEL ISSUE',
  modeCopy: 'Independent instructions can move together when lanes are free.',
  modeAccent: '#49ea8c',
  initialLaneMode: 4,
});

const standardGame = new TollPlazaGame(scene, {
  offsetX: 16,
  offsetY: 8.6,
  offsetZ: -16,
  laneCount: 1,
  modeBannerText: 'STANDARD',
  modeTitle: 'SERIAL ISSUE',
  modeCopy: 'Every instruction waits on one lane, so the bottleneck stays visible.',
  modeAccent: '#ffb84d',
  initialLaneMode: 1,
});

function formatStats(prefix: 'vliw' | 'standard', stats: GameStats): void {
  const target =
    prefix === 'vliw'
      ? {
          rate: vliwRate,
          lane: vliwLane,
          queue: vliwQueue,
          vehicles: vliwVehicles,
        }
      : {
          rate: standardRate,
          lane: standardLane,
          queue: standardQueue,
          vehicles: standardVehicles,
        };

  target.rate.textContent = String(stats.cpm);
  target.lane.textContent = stats.laneMode === 4 ? '4 issue lanes open' : '1 universal lane open';
  target.queue.textContent = `Decode queue: ${stats.queueLength}`;
  target.vehicles.textContent = `Active vehicles: ${stats.activeVehicles}`;
}

void document.fonts?.ready.then(() => {
  // Refresh the canvas-textured sign after the web fonts finish loading.
  vliwGame.setLaneMode(4);
  standardGame.setLaneMode(1);
});

const clock = new THREE.Clock();

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const vliwStats = vliwGame.update(dt);
  const standardStats = standardGame.update(dt);
  formatStats('vliw', vliwStats);
  formatStats('standard', standardStats);
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

formatStats('vliw', {
  cpm: 0,
  queueLength: 0,
  activeVehicles: 0,
  laneMode: 4,
});

formatStats('standard', {
  cpm: 0,
  queueLength: 0,
  activeVehicles: 0,
  laneMode: 1,
});

resizeCamera();

tick();

window.addEventListener('resize', () => {
  resizeCamera();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
});
