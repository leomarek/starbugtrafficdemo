import * as THREE from 'three';

export type LaneMode = 1 | 4;

export interface GameStats {
  cpm: number;
  queueLength: number;
  activeVehicles: number;
  laneMode: LaneMode;
}

interface PlazaConfig {
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  laneCount: LaneMode;
  modeBannerText: string;
  modeTitle: string;
  modeCopy: string;
  modeAccent: string;
  initialLaneMode: LaneMode;
}

type VehicleKind = 'sedan' | 'suv' | 'pickup' | 'boxTruck' | 'semi';
type VehicleState = 'approach' | 'toBooth' | 'service' | 'exitMerge' | 'exitRoad' | 'done';
type BoothPolicy = 'universal' | 'carOnly';

interface VehicleSpec {
  length: number;
  width: number;
  height: number;
  bodyColor: number;
  cabColor: number;
  glassColor: number;
  serviceBase: number;
  speedScale: number;
}

interface Vehicle {
  id: number;
  kind: VehicleKind;
  spec: VehicleSpec;
  state: VehicleState;
  mesh: THREE.Group;
  x: number;
  z: number;
  serviceRemaining: number;
  serviceDuration: number;
  boothIndex: number | null;
}

interface Booth {
  index: number;
  x: number;
  active: boolean;
  policy: BoothPolicy;
  occupiedVehicleId: number | null;
  root: THREE.Group;
  indicator: THREE.Mesh;
  indicatorMaterial: THREE.MeshStandardMaterial;
  serviceLamp: THREE.Mesh;
  serviceLampMaterial: THREE.MeshStandardMaterial;
  serviceLampLight: THREE.PointLight;
}

const VEHICLE_SPECS: Record<VehicleKind, VehicleSpec> = {
  sedan: {
    length: 4.0,
    width: 1.9,
    height: 1.4,
    bodyColor: 0x66d9ff,
    cabColor: 0x355164,
    glassColor: 0xc8eeff,
    serviceBase: 1.1,
    speedScale: 1.04,
  },
  suv: {
    length: 4.4,
    width: 2.0,
    height: 1.7,
    bodyColor: 0xf0c24f,
    cabColor: 0x7f5b17,
    glassColor: 0xe9f5ff,
    serviceBase: 1.35,
    speedScale: 1.0,
  },
  pickup: {
    length: 4.9,
    width: 2.05,
    height: 1.6,
    bodyColor: 0xf07b5a,
    cabColor: 0x8a4636,
    glassColor: 0xe9f4ff,
    serviceBase: 1.65,
    speedScale: 0.96,
  },
  boxTruck: {
    length: 6.5,
    width: 2.35,
    height: 2.5,
    bodyColor: 0xb6c2d0,
    cabColor: 0x77828c,
    glassColor: 0xd7ecfb,
    serviceBase: 2.35,
    speedScale: 0.88,
  },
  semi: {
    length: 9.6,
    width: 2.45,
    height: 3.0,
    bodyColor: 0x9bc8a7,
    cabColor: 0x5e7868,
    glassColor: 0xdff0ff,
    serviceBase: 3.0,
    speedScale: 0.8,
  },
};

const VEHICLE_WEIGHTS: Array<[VehicleKind, number]> = [
  ['sedan', 0.34],
  ['suv', 0.25],
  ['pickup', 0.2],
  ['boxTruck', 0.13],
  ['semi', 0.08],
];

const SPAWN_DELAY_MIN = 1.03;
const SPAWN_DELAY_MAX = 1.09;
const SERVICE_DURATION_MIN = 0.94;
const SERVICE_DURATION_MAX = 1.08;
const ISSUE_RATE_WINDOW_SECONDS = 20;

let sharedGroundAdded = false;

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function moveTowardsPoint(
  currentX: number,
  currentZ: number,
  targetX: number,
  targetZ: number,
  speed: number,
  dt: number,
): { x: number; z: number; arrived: boolean } {
  const dx = targetX - currentX;
  const dz = targetZ - currentZ;
  const distance = Math.hypot(dx, dz);
  if (distance < 1e-4) {
    return { x: targetX, z: targetZ, arrived: true };
  }

  const step = speed * dt;
  if (step >= distance) {
    return { x: targetX, z: targetZ, arrived: true };
  }

  const scale = step / distance;
  return {
    x: currentX + dx * scale,
    z: currentZ + dz * scale,
    arrived: false,
  };
}

function moveAxis(current: number, target: number, maxStep: number): number {
  if (Math.abs(target - current) <= maxStep) {
    return target;
  }
  return current + Math.sign(target - current) * maxStep;
}

function getVehicleKind(): VehicleKind {
  const roll = Math.random();
  let total = 0;
  for (const [kind, weight] of VEHICLE_WEIGHTS) {
    total += weight;
    if (roll <= total) {
      return kind;
    }
  }
  return 'semi';
}

function createWheel(material: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.16, 14), material);
  wheel.rotation.z = Math.PI / 2;
  wheel.position.set(x, y, z);
  return wheel;
}

function isTruckKind(kind: VehicleKind): boolean {
  return kind === 'pickup' || kind === 'boxTruck' || kind === 'semi';
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const right = x + width;
  const bottom = y + height;
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(right - radius, y);
  ctx.quadraticCurveTo(right, y, right, y + radius);
  ctx.lineTo(right, bottom - radius);
  ctx.quadraticCurveTo(right, bottom, right - radius, bottom);
  ctx.lineTo(x + radius, bottom);
  ctx.quadraticCurveTo(x, bottom, x, bottom - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function createLabelSprite(text: string, accent: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to create label texture.');
  }

  const background = ctx.createLinearGradient(0, 0, 1024, 256);
  background.addColorStop(0, 'rgba(9, 16, 25, 0.94)');
  background.addColorStop(1, 'rgba(20, 30, 44, 0.94)');
  ctx.fillStyle = background;
  drawRoundedRect(ctx, 28, 28, 968, 200, 42);
  ctx.fill();

  ctx.strokeStyle = accent;
  ctx.lineWidth = 12;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.fillRect(52, 48, 108, 10);

  ctx.fillStyle = '#f4f8fb';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 90px "IBM Plex Mono", monospace';
  ctx.fillText(text, 512, 128);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const sprite = new THREE.Sprite(material);
  sprite.renderOrder = 50;
  return sprite;
}

function createVehicleMesh(kind: VehicleKind): { group: THREE.Group; spec: VehicleSpec } {
  const spec = VEHICLE_SPECS[kind];
  const group = new THREE.Group();

  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: spec.bodyColor,
    roughness: 0.4,
    metalness: 0.08,
  });
  const cabMaterial = new THREE.MeshStandardMaterial({
    color: spec.cabColor,
    roughness: 0.5,
    metalness: 0.06,
  });
  const glassMaterial = new THREE.MeshStandardMaterial({
    color: spec.glassColor,
    roughness: 0.12,
    metalness: 0,
    transparent: true,
    opacity: 0.72,
  });
  const trimMaterial = new THREE.MeshStandardMaterial({
    color: 0x111318,
    roughness: 0.9,
    metalness: 0,
  });
  const wheelMaterial = new THREE.MeshStandardMaterial({
    color: 0x101214,
    roughness: 0.96,
    metalness: 0,
  });

  const wheelY = 0.2;
  const frontZ = spec.length * 0.32;
  const rearZ = -spec.length * 0.32;
  const axleX = spec.width * 0.45;

  function addCommonWheels(axles: Array<[number, number]>) {
    for (const [x, z] of axles) {
      group.add(createWheel(wheelMaterial, x, wheelY, z));
    }
  }

  switch (kind) {
    case 'sedan': {
      const body = new THREE.Mesh(new THREE.BoxGeometry(spec.width, 0.55, spec.length * 0.65), bodyMaterial);
      body.position.set(0, 0.58, 0);
      group.add(body);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.76, 0.48, spec.length * 0.34), cabMaterial);
      roof.position.set(0, 1.0, spec.length * 0.05);
      group.add(roof);

      const windshield = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.68, 0.26, 0.08), glassMaterial);
      windshield.rotation.x = -0.18;
      windshield.position.set(0, 0.97, spec.length * 0.26);
      group.add(windshield);

      addCommonWheels([
        [-axleX, frontZ],
        [axleX, frontZ],
        [-axleX, rearZ],
        [axleX, rearZ],
      ]);
      break;
    }
    case 'suv': {
      const body = new THREE.Mesh(new THREE.BoxGeometry(spec.width, 0.72, spec.length * 0.66), bodyMaterial);
      body.position.set(0, 0.64, 0);
      group.add(body);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.8, 0.55, spec.length * 0.42), cabMaterial);
      roof.position.set(0, 1.1, spec.length * 0.03);
      group.add(roof);

      const glass = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.72, 0.3, spec.length * 0.26), glassMaterial);
      glass.position.set(0, 1.16, spec.length * 0.14);
      group.add(glass);

      addCommonWheels([
        [-axleX, frontZ],
        [axleX, frontZ],
        [-axleX, rearZ],
        [axleX, rearZ],
      ]);
      break;
    }
    case 'pickup': {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.92, 0.76, spec.length * 0.4), cabMaterial);
      cab.position.set(0, 0.68, spec.length * 0.17);
      group.add(cab);

      const bed = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.96, 0.42, spec.length * 0.36), bodyMaterial);
      bed.position.set(0, 0.52, -spec.length * 0.16);
      group.add(bed);

      const windshield = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.7, 0.24, 0.08), glassMaterial);
      windshield.rotation.x = -0.2;
      windshield.position.set(0, 1.0, spec.length * 0.28);
      group.add(windshield);

      addCommonWheels([
        [-axleX, frontZ],
        [axleX, frontZ],
        [-axleX, rearZ],
        [axleX, rearZ],
      ]);
      break;
    }
    case 'boxTruck': {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.95, 1.1, spec.length * 0.32), cabMaterial);
      cab.position.set(0, 0.9, spec.length * 0.23);
      group.add(cab);

      const cargo = new THREE.Mesh(new THREE.BoxGeometry(spec.width, 1.75, spec.length * 0.46), bodyMaterial);
      cargo.position.set(0, 1.35, -spec.length * 0.12);
      group.add(cargo);

      const glass = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.62, 0.34, 0.08), glassMaterial);
      glass.rotation.x = -0.16;
      glass.position.set(0, 1.34, spec.length * 0.33);
      group.add(glass);

      addCommonWheels([
        [-axleX * 0.96, frontZ],
        [axleX * 0.96, frontZ],
        [-axleX * 0.96, rearZ * 0.92],
        [axleX * 0.96, rearZ * 0.92],
      ]);
      break;
    }
    case 'semi': {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.98, 1.45, spec.length * 0.24), cabMaterial);
      cab.position.set(0, 1.0, spec.length * 0.32);
      group.add(cab);

      const trailer = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.98, 1.95, spec.length * 0.58), bodyMaterial);
      trailer.position.set(0, 1.32, -spec.length * 0.1);
      group.add(trailer);

      const glass = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.58, 0.38, 0.08), glassMaterial);
      glass.rotation.x = -0.15;
      glass.position.set(0, 1.53, spec.length * 0.39);
      group.add(glass);

      const tractorWheels: Array<[number, number]> = [
        [-axleX, frontZ],
        [axleX, frontZ],
      ];
      const trailerAxleZ1 = -spec.length * 0.18;
      const trailerAxleZ2 = -spec.length * 0.32;
      const trailerAxleZ3 = -spec.length * 0.46;
      const trailerAxleX = spec.width * 0.43;
      const trailerWheels: Array<[number, number]> = [
        [-trailerAxleX, trailerAxleZ1],
        [trailerAxleX, trailerAxleZ1],
        [-trailerAxleX, trailerAxleZ2],
        [trailerAxleX, trailerAxleZ2],
        [-trailerAxleX, trailerAxleZ3],
        [trailerAxleX, trailerAxleZ3],
      ];
      addCommonWheels([...tractorWheels, ...trailerWheels]);
      break;
    }
    default:
      break;
  }

  const undercarriage = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width * 0.92, 0.14, spec.length * 0.74),
    trimMaterial,
  );
  undercarriage.position.set(0, 0.3, 0);
  group.add(undercarriage);

  return { group, spec };
}

export class TollPlazaGame {
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Group;
  private readonly laneCount: LaneMode;
  private readonly booths: Booth[] = [];
  private readonly vehicles: Vehicle[] = [];
  private readonly outputHistory: number[] = [];
  private readonly signCanvas: HTMLCanvasElement;
  private readonly signCtx: CanvasRenderingContext2D;
  private readonly signTexture: THREE.CanvasTexture;
  private readonly signMaterial: THREE.MeshBasicMaterial;
  private readonly signMesh: THREE.Mesh;
  private readonly modeBannerText: string;
  private readonly modeTitle: string;
  private readonly modeCopy: string;
  private readonly modeAccent: string;
  private readonly maxVehicles = 44;
  private readonly spawnZ = -96;
  private readonly seedFrontZ = -56;
  private readonly stopLineZ = -18;
  private readonly mergeZ = 14;
  private readonly despawnZ = 72;
  private readonly boothServiceZ = 0;
  private readonly queueGap = 5.8;
  private readonly approachSpeed = 12.0;
  private readonly mergeSpeed = 14.0;
  private readonly exitSpeed = 17.0;
  private laneMode: LaneMode = 1;
  private simTime = 0;
  private spawnAccumulator = 0;
  private nextSpawnDelay = randomRange(SPAWN_DELAY_MIN, SPAWN_DELAY_MAX);
  private nextVehicleId = 1;

  constructor(scene: THREE.Scene, config: PlazaConfig) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.position.set(config.offsetX, config.offsetY, config.offsetZ);
    this.scene.add(this.root);
    this.laneCount = config.laneCount;
    this.modeBannerText = config.modeBannerText;
    this.modeTitle = config.modeTitle;
    this.modeCopy = config.modeCopy;
    this.modeAccent = config.modeAccent;
    this.laneMode = config.initialLaneMode;
    this.signCanvas = document.createElement('canvas');
    const ctx = this.signCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to create toll plaza sign texture.');
    }
    this.signCtx = ctx;
    this.signTexture = new THREE.CanvasTexture(this.signCanvas);
    this.signTexture.colorSpace = THREE.SRGBColorSpace;
    this.signMaterial = new THREE.MeshBasicMaterial({
      map: this.signTexture,
      toneMapped: false,
    });
    this.signMesh = new THREE.Mesh(new THREE.PlaneGeometry(20, 5), this.signMaterial);
    this.signMesh.position.set(0, 13.4, -6.5);
    this.root.add(this.signMesh);

    this.buildEnvironment();
    this.setLaneMode(config.initialLaneMode);
    this.seedTraffic(7);
    this.redrawSign();
  }

  setLaneMode(mode: LaneMode): void {
    this.laneMode = mode;
    for (const booth of this.booths) {
      booth.active = mode === 4 || booth.policy === 'universal';
    }
    this.updateBoothLights();
    this.redrawSign();
  }

  update(dt: number): GameStats {
    this.simTime += dt;
    this.spawnAccumulator += dt;
    this.spawnTrafficIfNeeded();

    this.updateApproachVehicles(dt);
    this.updateTransitVehicles(dt);
    this.assignFrontVehicles();
    this.cleanupVehicles();
    this.purgeOutputHistory();
    this.updateBoothLights();

    return {
      cpm: Math.round((this.outputHistory.length * 60) / ISSUE_RATE_WINDOW_SECONDS),
      queueLength: this.getApproachVehicles().length,
      activeVehicles: this.vehicles.length,
      laneMode: this.laneMode,
    };
  }

  private buildEnvironment(): void {
    if (!sharedGroundAdded) {
      const grass = new THREE.MeshStandardMaterial({
        color: 0x49674b,
        roughness: 1,
        metalness: 0,
      });
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(320, 240), grass);
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.06;
      this.scene.add(ground);
      sharedGroundAdded = true;
    }

    const road = new THREE.MeshStandardMaterial({
      color: 0x1a212a,
      roughness: 1,
      metalness: 0,
    });
    const roadWarm = new THREE.MeshStandardMaterial({
      color: 0x22303b,
      roughness: 1,
      metalness: 0,
    });
    const lineWhite = new THREE.MeshStandardMaterial({
      color: 0xebf3f8,
      roughness: 0.95,
      metalness: 0,
    });

    const roadWidth = this.laneCount === 1 ? 6.5 : 10;
    const apronWidth = this.laneCount === 1 ? 15.5 : 46;
    const canopyWidth = this.laneCount === 1 ? 12.5 : 39;
    const supportX = this.laneCount === 1 ? 4.3 : 16.8;
    const boothSpacing = 7;
    const boothCount = this.laneCount;
    const startX = boothCount === 1 ? 0 : -((boothCount - 1) * boothSpacing) / 2;

    const apron = new THREE.Mesh(new THREE.PlaneGeometry(apronWidth, 44), roadWarm);
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.03;
    apron.position.z = -2;
    this.root.add(apron);

    const inputRoad = new THREE.Mesh(new THREE.PlaneGeometry(roadWidth, 112), road);
    inputRoad.rotation.x = -Math.PI / 2;
    inputRoad.position.y = -0.03;
    inputRoad.position.z = -52;
    this.root.add(inputRoad);

    const outputRoad = new THREE.Mesh(new THREE.PlaneGeometry(roadWidth, 72), road);
    outputRoad.rotation.x = -Math.PI / 2;
    outputRoad.position.y = -0.03;
    outputRoad.position.z = 36;
    this.root.add(outputRoad);

    const plazaStrip = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(apronWidth - 2, canopyWidth + 3), 2.2), lineWhite);
    plazaStrip.rotation.x = -Math.PI / 2;
    plazaStrip.position.set(0, -0.025, this.stopLineZ + 1.3);
    this.root.add(plazaStrip);

    const plaza = new THREE.Group();
    for (let i = 0; i < boothCount; i += 1) {
      const x = startX + i * boothSpacing;
      plaza.add(this.createBooth(x, i));
    }
    this.root.add(plaza);

    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(canopyWidth, 0.7, 8.2),
      new THREE.MeshStandardMaterial({
        color: 0x374554,
        roughness: 0.85,
        metalness: 0.1,
      }),
    );
    canopy.position.set(0, 6.4, 0);
    this.root.add(canopy);

    const canopySupportMat = new THREE.MeshStandardMaterial({
      color: 0x28313c,
      roughness: 0.95,
      metalness: 0,
    });
    for (const x of [-supportX, supportX]) {
      const left = new THREE.Mesh(new THREE.BoxGeometry(0.9, 6.4, 0.9), canopySupportMat);
      left.position.set(x, 3.1, -2.2);
      this.root.add(left);

      const right = new THREE.Mesh(new THREE.BoxGeometry(0.9, 6.4, 0.9), canopySupportMat);
      right.position.set(x, 3.1, 2.2);
      this.root.add(right);
    }

  }

  private createBooth(x: number, index: number): THREE.Group {
    const root = new THREE.Group();
    root.position.set(x, 0, this.boothServiceZ);
    const policy: BoothPolicy = index === 0 ? 'universal' : 'carOnly';

    const kioskMaterial = new THREE.MeshStandardMaterial({
      color: 0x25313e,
      roughness: 0.85,
      metalness: 0.05,
    });
    const roofMaterial = new THREE.MeshStandardMaterial({
      color: 0x455464,
      roughness: 0.75,
      metalness: 0.1,
    });
    const trimMaterial = new THREE.MeshStandardMaterial({
      color: 0x151a20,
      roughness: 0.95,
      metalness: 0,
    });
    const indicatorMaterial = new THREE.MeshStandardMaterial({
      color: 0x3ee07f,
      emissive: 0x0d2c15,
      emissiveIntensity: 1.2,
      roughness: 0.45,
      metalness: 0.04,
    });
    const glassMaterial = new THREE.MeshStandardMaterial({
      color: 0x86a8bf,
      roughness: 0.15,
      metalness: 0,
      transparent: true,
      opacity: 0.55,
    });

    const kiosk = new THREE.Mesh(new THREE.BoxGeometry(4.3, 2.4, 3.6), kioskMaterial);
    kiosk.position.set(0, 1.2, 0);
    root.add(kiosk);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.36, 4.4), roofMaterial);
    roof.position.set(0, 2.75, 0);
    root.add(roof);

    const frontWindow = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.05, 0.1), glassMaterial);
    frontWindow.position.set(0, 1.4, 1.81);
    root.add(frontWindow);

    const sideWindow = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.05, 2.2), glassMaterial);
    sideWindow.position.set(-2.14, 1.4, 0.1);
    root.add(sideWindow);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.14, 4.7), trimMaterial);
    trim.position.set(0, 2.56, 0);
    root.add(trim);

    const indicator = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 16), indicatorMaterial);
    indicator.position.set(0, 3.65, 1.6);
    root.add(indicator);

    const serviceLampColor = policy === 'universal' ? 0xffc35c : 0x8ed3ff;
    const serviceLampMaterial = new THREE.MeshStandardMaterial({
      color: 0x171b22,
      roughness: 0.35,
      metalness: 0.06,
      emissive: serviceLampColor,
      emissiveIntensity: 0,
    });
    const serviceLamp = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 16), serviceLampMaterial);
    serviceLamp.position.set(0, 4.45, 0.85);
    root.add(serviceLamp);

    const serviceLampLight = new THREE.PointLight(serviceLampColor, 0, 12, 2);
    serviceLampLight.position.set(0, 4.45, 0.85);
    root.add(serviceLampLight);

    const arch = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.35, 0.6), trimMaterial);
    arch.position.set(0, 4.05, 0);
    root.add(arch);

    const postLeft = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.8, 0.36), trimMaterial);
    postLeft.position.set(-2.5, 0.9, 0);
    root.add(postLeft);

    const postRight = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.8, 0.36), trimMaterial);
    postRight.position.set(2.5, 0.9, 0);
    root.add(postRight);

    const label = createLabelSprite(policy === 'universal' ? 'ALL VEHICLES' : 'CARS ONLY', policy === 'universal' ? '#ffb84d' : '#8ed3ff');
    label.scale.set(11.5, 2.9, 1);
    label.position.set(0, 5.1, -1.9);
    root.add(label);

    const booth: Booth = {
      index,
      x,
      active: false,
      policy,
      occupiedVehicleId: null,
      root,
      indicator,
      indicatorMaterial,
      serviceLamp,
      serviceLampMaterial,
      serviceLampLight,
    };
    this.booths.push(booth);
    return root;
  }

  public getFocusPoint(): { x: number; y: number; z: number } | null {
    const vehicle = this.vehicles.find((entry) => entry.state !== 'done');
    if (!vehicle) {
      return null;
    }
    return {
      x: vehicle.x,
      y: vehicle.state === 'service' ? 1.6 : 1.05,
      z: vehicle.z,
    };
  }

  private createDashedLine(
    x: number,
    startZ: number,
    endZ: number,
    width: number,
    dashLength: number,
    material: THREE.MeshStandardMaterial,
  ): THREE.Group {
    const group = new THREE.Group();
    const direction = Math.sign(endZ - startZ) || 1;
    const span = Math.abs(endZ - startZ);
    const dashStep = dashLength * 1.5;
    const count = Math.max(1, Math.floor(span / dashStep));
    for (let i = 0; i <= count; i += 1) {
      const z = startZ + direction * i * dashStep;
      const dash = new THREE.Mesh(new THREE.BoxGeometry(width, 0.02, dashLength), material);
      dash.position.set(x, -0.015, z);
      group.add(dash);
    }
    return group;
  }

  private seedTraffic(count: number): void {
    for (let i = 0; i < count; i += 1) {
      const vehicle = this.createVehicle(this.seedFrontZ - i * this.queueGap);
      this.vehicles.push(vehicle);
      this.root.add(vehicle.mesh);
    }
    this.updateBoothLights();
  }

  private createVehicle(initialZ: number): Vehicle {
    const kind = getVehicleKind();
    const { group, spec } = createVehicleMesh(kind);
    group.position.set(0, 0, initialZ);
    group.rotation.y = 0;
    return {
      id: this.nextVehicleId++,
      kind,
      spec,
      state: 'approach',
      mesh: group,
      x: 0,
      z: initialZ,
      serviceRemaining: 0,
      serviceDuration: spec.serviceBase * randomRange(SERVICE_DURATION_MIN, SERVICE_DURATION_MAX),
      boothIndex: null,
    };
  }

  private spawnTrafficIfNeeded(): void {
    while (this.spawnAccumulator >= this.nextSpawnDelay) {
      if (this.vehicles.length >= this.maxVehicles || !this.canSpawn()) {
        this.spawnAccumulator = Math.min(this.spawnAccumulator, this.nextSpawnDelay);
        break;
      }

      this.spawnAccumulator -= this.nextSpawnDelay;
      this.nextSpawnDelay = randomRange(SPAWN_DELAY_MIN, SPAWN_DELAY_MAX);
      const vehicle = this.createVehicle(this.spawnZ);
      this.vehicles.push(vehicle);
      this.root.add(vehicle.mesh);
    }
  }

  private canSpawn(): boolean {
    const approach = this.getApproachVehicles();
    if (approach.length === 0) {
      return true;
    }
    const rear = approach[approach.length - 1];
    return rear.z > this.spawnZ + this.queueGap * 0.85;
  }

  private updateApproachVehicles(dt: number): void {
    const approach = this.getApproachVehicles();
    approach.forEach((vehicle, index) => {
      const targetZ = this.stopLineZ - index * this.queueGap;
      const speed = this.approachSpeed * vehicle.spec.speedScale;
      vehicle.z = moveAxis(vehicle.z, targetZ, speed * dt);
      vehicle.x = moveAxis(vehicle.x, 0, speed * 0.75 * dt);
      vehicle.mesh.position.set(vehicle.x, 0, vehicle.z);
      vehicle.mesh.rotation.y = 0;
    });
  }

  private updateTransitVehicles(dt: number): void {
    for (const vehicle of this.vehicles) {
      if (vehicle.state === 'done' || vehicle.state === 'approach') {
        continue;
      }

      if (vehicle.state === 'toBooth') {
        const booth = this.getBooth(vehicle.boothIndex);
        if (!booth) {
          continue;
        }
        const target = moveTowardsPoint(
          vehicle.x,
          vehicle.z,
          booth.x,
          this.boothServiceZ,
          this.approachSpeed * 1.05 * vehicle.spec.speedScale,
          dt,
        );
        vehicle.x = target.x;
        vehicle.z = target.z;
        vehicle.mesh.position.set(vehicle.x, 0, vehicle.z);
        vehicle.mesh.rotation.y = Math.atan2(booth.x - vehicle.x, this.boothServiceZ - vehicle.z);
        if (target.arrived) {
          vehicle.state = 'service';
          vehicle.serviceRemaining = vehicle.serviceDuration;
          vehicle.mesh.rotation.y = 0;
        }
        continue;
      }

      if (vehicle.state === 'service') {
        vehicle.serviceRemaining -= dt;
        vehicle.mesh.position.set(vehicle.x, 0, vehicle.z);
        if (vehicle.serviceRemaining <= 0) {
          const booth = this.getBooth(vehicle.boothIndex);
          if (booth) {
            booth.occupiedVehicleId = null;
          }
          vehicle.state = 'exitMerge';
        }
        continue;
      }

      if (vehicle.state === 'exitMerge') {
        const target = moveTowardsPoint(
          vehicle.x,
          vehicle.z,
          0,
          this.mergeZ,
          this.mergeSpeed * vehicle.spec.speedScale,
          dt,
        );
        vehicle.x = target.x;
        vehicle.z = target.z;
        vehicle.mesh.position.set(vehicle.x, 0, vehicle.z);
        vehicle.mesh.rotation.y = Math.atan2(-vehicle.x, this.mergeZ - vehicle.z);
        if (target.arrived) {
          vehicle.state = 'exitRoad';
          this.outputHistory.push(this.simTime);
          vehicle.mesh.rotation.y = 0;
        }
        continue;
      }

      if (vehicle.state === 'exitRoad') {
        vehicle.z = moveAxis(vehicle.z, this.despawnZ, this.exitSpeed * vehicle.spec.speedScale * dt);
        vehicle.x = moveAxis(vehicle.x, 0, this.exitSpeed * 0.5 * dt);
        vehicle.mesh.position.set(vehicle.x, 0, vehicle.z);
        vehicle.mesh.rotation.y = 0;
        if (vehicle.z >= this.despawnZ - 0.05) {
          vehicle.state = 'done';
        }
      }
    }
  }

  private assignFrontVehicles(): void {
    while (true) {
      const approach = this.getApproachVehicles();
      if (approach.length === 0) {
        return;
      }

      const front = approach[0];
      if (front.z < this.stopLineZ - 0.15) {
        return;
      }

      const booth = this.findAvailableBooth(front);
      if (!booth) {
        return;
      }

      front.state = 'toBooth';
      front.boothIndex = booth.index;
      booth.occupiedVehicleId = front.id;
      front.mesh.rotation.y = Math.atan2(booth.x - front.x, this.boothServiceZ - front.z);
    }
  }

  private findAvailableBooth(vehicle: Vehicle): Booth | null {
    const eligibleBooths = this.booths.filter(
      (booth) => booth.active && booth.occupiedVehicleId === null && this.canVehicleUseBooth(vehicle, booth),
    );
    if (eligibleBooths.length === 0) {
      return null;
    }

    if (isTruckKind(vehicle.kind)) {
      return eligibleBooths.find((booth) => booth.policy === 'universal') ?? null;
    }

    return eligibleBooths.find((booth) => booth.policy === 'carOnly') ?? eligibleBooths[0] ?? null;
  }

  private canVehicleUseBooth(vehicle: Vehicle, booth: Booth): boolean {
    if (booth.policy === 'universal') {
      return true;
    }
    return !isTruckKind(vehicle.kind);
  }

  private getBooth(index: number | null): Booth | null {
    if (index === null) {
      return null;
    }
    return this.booths[index] ?? null;
  }

  private getApproachVehicles(): Vehicle[] {
    return this.vehicles.filter((vehicle) => vehicle.state === 'approach');
  }

  private cleanupVehicles(): void {
    for (let index = this.vehicles.length - 1; index >= 0; index -= 1) {
      const vehicle = this.vehicles[index];
      if (vehicle.state !== 'done') {
        continue;
      }
      this.root.remove(vehicle.mesh);
      this.vehicles.splice(index, 1);
    }
  }

  private purgeOutputHistory(): void {
    const cutoff = this.simTime - ISSUE_RATE_WINDOW_SECONDS;
    while (this.outputHistory.length > 0 && this.outputHistory[0] < cutoff) {
      this.outputHistory.shift();
    }
  }

  private updateBoothLights(): void {
    for (const booth of this.booths) {
      let color = 0xff5d57;
      let emissive = 0x2f0606;
      let emissiveIntensity = 1.05;
      const serviceLightColor = booth.policy === 'universal' ? 0xffc35c : 0x8ed3ff;
      const vehicle =
        booth.occupiedVehicleId === null
          ? null
          : this.vehicles.find((entry) => entry.id === booth.occupiedVehicleId) ?? null;
      const isStoppedUnderBooth = vehicle?.state === 'service';

      if (booth.occupiedVehicleId !== null) {
        color = 0xf6b65d;
        emissive = 0x3f2208;
        emissiveIntensity = 1.25;
      } else if (booth.active) {
        if (booth.policy === 'universal') {
          color = 0xffb84d;
          emissive = 0x3f2208;
          emissiveIntensity = 1.35;
        } else {
          color = 0x8ed3ff;
          emissive = 0x0f2940;
          emissiveIntensity = 1.3;
        }
      }

      booth.indicatorMaterial.color.setHex(color);
      booth.indicatorMaterial.emissive.setHex(emissive);
      booth.indicatorMaterial.emissiveIntensity = emissiveIntensity;
      booth.indicator.scale.setScalar(1 + (booth.occupiedVehicleId !== null ? 0.12 : 0.02));

      booth.serviceLampMaterial.color.setHex(isStoppedUnderBooth ? serviceLightColor : 0x171b22);
      booth.serviceLampMaterial.emissive.setHex(serviceLightColor);
      booth.serviceLampMaterial.emissiveIntensity = isStoppedUnderBooth ? 1.8 : 0.08;
      booth.serviceLampLight.color.setHex(serviceLightColor);
      booth.serviceLampLight.intensity = isStoppedUnderBooth ? 3.4 : 0;
      booth.serviceLamp.scale.setScalar(isStoppedUnderBooth ? 1.12 : 0.92);
    }
  }

  private redrawSign(): void {
    const canvas = this.signCanvas;
    const ctx = this.signCtx;
    canvas.width = 1024;
    canvas.height = 256;

    const background = ctx.createLinearGradient(0, 0, 1024, 256);
    background.addColorStop(0, '#172436');
    background.addColorStop(0.65, '#0f1723');
    background.addColorStop(1, '#1d2f45');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 1024, 256);

    ctx.strokeStyle = this.modeAccent;
    ctx.lineWidth = 14;
    ctx.strokeRect(20, 20, 984, 216);

    ctx.fillStyle = this.modeAccent;
    ctx.font = '700 26px "IBM Plex Mono", monospace';
    ctx.fillText(`${this.modeBannerText} MODE`, 64, 66);

    ctx.fillStyle = '#f2f7fb';
    ctx.font = '700 58px "Space Grotesk", sans-serif';
    ctx.fillText(this.modeTitle, 62, 120);

    ctx.font = '600 34px "IBM Plex Mono", monospace';
    ctx.fillStyle = this.modeAccent;
    const laneText = this.laneMode === 1 ? '1 UNIVERSAL LANE' : '4 ISSUE LANES';
    ctx.fillText(laneText, 64, 158);

    ctx.fillStyle = '#d2deeb';
    ctx.font = '500 21px "Space Grotesk", sans-serif';
    ctx.fillText(this.modeCopy, 64, 204);

    ctx.fillStyle = this.laneMode === 4 ? '#49ea8c' : '#ffb84d';
    ctx.fillRect(832, 64, 132, 112);

    ctx.fillStyle = '#0c141f';
    ctx.font = '800 60px "IBM Plex Mono", monospace';
    ctx.fillText(String(this.laneMode), 873, 138);

    this.signTexture.needsUpdate = true;
  }
}
