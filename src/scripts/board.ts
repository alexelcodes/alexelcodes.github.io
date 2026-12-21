import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';
import {
  S,
  canCapacitor,
  chip,
  chipCapacitor,
  chipResistor,
  choke,
  diode,
  drivePort,
  expansionSlot,
  fanHeader,
  heatsink,
  inductor,
  memorySlot,
  pinHeader,
  pipe,
  powerSocket,
  powerStage,
  regulator,
  screw,
  tantalum,
  transistor,
  type ChipKind,
} from './components';
import { Model, Prints, modelMaterial, placed } from './model';
import { SUBSTRATE, SUB_THICK, SUB_TOP } from './package';

// Motherboard around the CPU socket, in the same units as the rest of the scene.
// All parts are generated in code: placement first, then one canvas texture for the
// copper, pads and silkscreen under them, then instanced meshes for the parts themselves.

export const BOARD_Y = -1.3;
const B = { x0: -36, x1: 48, z0: -32, z1: 28 };
const SOCKET = { x0: SUBSTRATE.x0 - 1.6, x1: SUBSTRATE.x1 + 1.6, z0: SUBSTRATE.z0 - 1.6, z1: SUBSTRATE.z1 + 1.6 };
const SOCKET_TOP = SUB_TOP - SUB_THICK + 0.14;
const DIMM_X = [19, 21.6, 25.6, 28.2];
const DIMM_Z = [-18, 14] as const;
const PCIE_Z = 21;

type Rect = { x0: number; x1: number; z0: number; z1: number };
type Path = [number, number][];
/** A placed part: centre, rotated 90 degrees when r = 1, footprint w along x and d along z before rotation. */
type Part = { x: number; z: number; r: number; w: number; d: number };

const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0, x1, z0, z1 });

/** Areas taken by the large parts; small parts are scattered around them. */
const KEEP_OUT: Rect[] = [
  rect(SOCKET.x0 - 1.4, SOCKET.z0 - 1.4, SOCKET.x1 + 3.6, SOCKET.z1 + 2.4),
  rect(-12.5, -23, 13.5, -14.6),
  rect(-23, -12.5, -14.6, 10.5),
  rect(18, -19.2, 29.3, 15.2),
  rect(-30.6, 19.8, 6.6, 22.2),
  rect(33.5, -10.4, 36.6, 2.4),
  rect(-28.8, -27.6, -23.2, -24.4),
  rect(18.6, 18.6, 25.4, 25.4),
  rect(-35.5, -22, -28.5, 12),
  rect(-30.5, 14.8, -20.5, 18.2),
  rect(43, 6, 47, 22),
  rect(29.2, 15.2, 32.8, 18.8),
  rect(43.9, -9.2, 45.1, -4.8),
  rect(-2.9, 26, 0.9, 27.2),
  rect(8.6, 18.2, 12.4, 19.8),
  rect(15, 25.4, 17, 26.6),
  rect(-13, -26.6, -11, -25.4),
  rect(7, -28.1, 9, -26.9),
  rect(42.2, -14.6, 43.8, -13.4),
  rect(40, 25.4, 42, 26.6),
];

/** Room for the large printed labels. */
const LETTERING: Rect[] = [
  rect(-30.2, 18.5, -25.6, 19.6),
  rect(-30.2, 13.6, -28.2, 14.5),
  rect(SOCKET.x0 - 1, SOCKET.z1 + 1.5, SOCKET.x0 + 1.2, SOCKET.z1 + 2.4),
  rect(33.2, -12, 37, -11),
  rect(-28.8, -29, -25.6, -28),
  rect(27.8, 25.6, 35.6, 26.6),
  rect(29.4, 19.2, 31, 19.9),
];

function rng(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

function free(x: number, z: number, m: number, taken: Rect[]) {
  if (x < B.x0 + 1.5 || x > B.x1 - 1.5 || z < B.z0 + 1.5 || z > B.z1 - 1.5) return false;
  return !taken.some((r) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m);
}

// ---------- layout ----------

/** What is written on the larger chips and which package each of them has, in order of placement. */
const CHIPS: [string[], ChipKind][] = [
  [['LAN-2G5', 'A612 TW'], 'qfn'],
  [['CLK-100', '2612'], 'qfn'],
  [['SIO-668', 'EC 1.4', '2610'], 'qfp'],
  [['USB4', 'RT-40'], 'qfn'],
  [['FLASH', '256M-SPI'], 'soic'],
  [['PWM-12P', 'DIGITAL'], 'qfn'],
  [['FAN-CTL', '2608'], 'qfp'],
  [['DRV', '0.7A'], 'soic'],
  [['MUX-8', 'PCIe 5'], 'qfn'],
  [['CODEC', 'HD-1220', '2611'], 'qfp'],
  [['TPM', '2.0'], 'qfn'],
];

function layout() {
  const rand = rng(11);
  const taken = [...KEEP_OUT, ...LETTERING];
  const tryPlace = (x: number, z: number, w: number, d: number, r = 0): Part | null => {
    const hw = (r ? d : w) / 2;
    const hd = (r ? w : d) / 2;
    const corners: [number, number][] = [
      [x - hw, z - hd],
      [x + hw, z - hd],
      [x - hw, z + hd],
      [x + hw, z + hd],
    ];
    if (!corners.every(([cx, cz]) => free(cx, cz, 0.12, taken))) return null;
    taken.push(rect(x - hw - 0.1, z - hd - 0.1, x + hw + 0.1, z + hd + 0.1));
    return { x, z, r, w, d };
  };

  const parts = {
    resistors: [] as Part[],
    capsSmd: [] as Part[],
    sot23: [] as Part[],
    diodes: [] as Part[],
    inductors: [] as Part[],
    ics: [] as Part[],
    leds: [] as Part[],
    /** Which entry of CHIPS each placed chip is. */
    icKind: [] as number[],
    /** Occupied areas, so printed labels can stay clear of the parts. */
    taken,
    tiny: [] as Part[],
    drmos: [] as Part[],
    ldo: [] as Part[],
    tantalum: [] as Part[],
    testPoints: [] as Part[],
  };

  // Medium ICs first: controllers for LAN, audio, super I/O, BIOS flash, clock generator.
  const icSpots: [number, number, number, number][] = [
    [-14, 25, 3.2, 3.2],
    [-6, 25.5, 2.4, 2.4],
    [12, 24.5, 3.6, 3.6],
    [31, 22.5, 2.8, 2.8],
    [38, 15, 2, 3.4],
    [39, -20, 3, 3],
    [14.5, -27, 2.6, 2.6],
    [-6, -28, 2.2, 3.4],
    [33, 8, 2.4, 2.4],
    [-26, -16, 2.6, 2.6],
    [-26, 4, 2.2, 2.2],
  ];
  icSpots.forEach(([x, z, w, d], i) => {
    const p = tryPlace(x, z, w, d);
    if (!p) return;
    parts.ics.push(p);
    parts.icKind.push(i);
  });

  // Power stages: one DrMOS package between each choke and the socket.
  for (let x = -9; x <= 12; x += 3) {
    const p = tryPlace(x, -14.1, 1.3, 1.1);
    if (p) parts.drmos.push(p);
  }
  for (let z = -10; z <= 8; z += 3) {
    const p = tryPlace(-14.3, z, 1.3, 1.1, 1);
    if (p) parts.drmos.push(p);
  }

  // Rings of tiny 0402 decoupling capacitors hugging the socket on every side.
  for (let k = 0; k < 3; k++) {
    const o = 1.75 + k * 0.42;
    for (let x = SOCKET.x0 - 1; x <= SOCKET.x1 + 1; x += 0.4) {
      for (const z of [SOCKET.z0 - o, SOCKET.z1 + o + 0.85]) {
        const p = tryPlace(x, z, 0.34, 0.18);
        if (p) parts.tiny.push(p);
      }
    }
    for (let z = SOCKET.z0 - 1; z <= SOCKET.z1 + 1; z += 0.4) {
      for (const x of [SOCKET.x0 - o, SOCKET.x1 + o + 2.1]) {
        const p = tryPlace(x, z, 0.34, 0.18, 1);
        if (p) parts.tiny.push(p);
      }
    }
  }

  // Dense decoupling around the socket and the memory slots, in neat rows like on a real board.
  const rows: [number, number, number, number][] = [
    [SOCKET.x0, SOCKET.z1 + 3.4, SOCKET.x1, 0.7],
    [SOCKET.x0, SOCKET.z1 + 4.4, SOCKET.x1, 0.7],
    [SOCKET.x0 + 0.3, -13.4, SOCKET.x1, 0.7],
    [30.5, -17, 32.5, 0.7],
  ];
  for (const [x0, z, x1, step] of rows) {
    for (let x = x0; x <= x1; x += step) {
      const p = tryPlace(x, z, 0.5, 0.28);
      if (p) (rand() > 0.35 ? parts.capsSmd : parts.resistors).push(p);
    }
  }
  for (let z = SOCKET.z0; z <= SOCKET.z1; z += 0.62) {
    for (const x of [SOCKET.x1 + 4.2, SOCKET.x1 + 5.1, -13.6]) {
      const p = tryPlace(x, z, 0.5, 0.28, 1);
      if (p) (rand() > 0.4 ? parts.capsSmd : parts.resistors).push(p);
    }
  }
  for (const x of DIMM_X) {
    for (let z = DIMM_Z[0]; z <= DIMM_Z[1]; z += 1.1) {
      const p = tryPlace(x + 1.3, z, 0.5, 0.28, 1);
      if (p) parts.capsSmd.push(p);
    }
  }

  // Clusters of small parts: transistors, diodes, inductors, resistors and capacitors.
  const cluster = (cx: number, cz: number, radius: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2;
      const d = radius * (0.5 + rand() * 0.8);
      const x = Math.round((cx + Math.cos(a) * d) * 5) / 5;
      const z = Math.round((cz + Math.sin(a) * d) * 5) / 5;
      const r = rand() > 0.5 ? 1 : 0;
      const roll = rand();
      let p: Part | null;
      if (roll < 0.03) {
        if ((p = tryPlace(x, z, 1.4, 1.3, r))) parts.ldo.push(p);
      } else if (roll < 0.06) {
        if ((p = tryPlace(x, z, 0.8, 0.5, r))) parts.tantalum.push(p);
      } else if (roll < 0.09) {
        if ((p = tryPlace(x, z, 0.3, 0.3))) parts.testPoints.push(p);
      } else if (roll < 0.14) {
        if ((p = tryPlace(x, z, 0.75, 0.7, r))) parts.sot23.push(p);
      } else if (roll < 0.2) {
        if ((p = tryPlace(x, z, 1.1, 0.6, r))) parts.diodes.push(p);
      } else if (roll < 0.25) {
        if ((p = tryPlace(x, z, 1.1, 1.1))) parts.inductors.push(p);
      } else if (roll < 0.45) {
        if ((p = tryPlace(x, z, 0.34, 0.18, r))) parts.tiny.push(p);
      } else if (roll < 0.68) {
        if ((p = tryPlace(x, z, 0.5, 0.28, r))) parts.resistors.push(p);
      } else if ((p = tryPlace(x, z, 0.5, 0.28, r))) parts.capsSmd.push(p);
    }
  };
  for (const ic of parts.ics.slice()) cluster(ic.x, ic.z, 3.2, 70);
  cluster(-8, -26, 5, 120);
  cluster(-28, -6, 4, 80);
  cluster(38, -4, 5, 90);
  cluster(40, 24, 5, 80);
  cluster(-24, 25, 5, 90);
  cluster(4, 16.6, 3, 50);
  cluster(32, -26, 5, 80);
  cluster(-3, -27, 4, 90);
  cluster(15, 10, 2, 40);
  cluster(-26, 10, 3, 60);
  cluster(42, 2, 4, 80);
  for (let i = 0; i < 1400; i++) {
    cluster(B.x0 + 2 + rand() * (B.x1 - B.x0 - 4), B.z0 + 2 + rand() * (B.z1 - B.z0 - 4), 0.6, 1);
  }

  // Status LEDs: a row by the power connector and a few debug LEDs.
  for (let i = 0; i < 6; i++) {
    const p = tryPlace(32.2, -9 + i * 1.1, 0.5, 0.3, 1);
    if (p) parts.leds.push(p);
  }
  for (const [x, z] of [
    [15.8, 17.6],
    [16.6, 17.6],
    [-22, 13.4],
    [42, -28],
    [42.8, -28],
    [-31, 26],
  ] as const) {
    const p = tryPlace(x, z, 0.5, 0.3);
    if (p) parts.leds.push(p);
  }

  return parts;
}

// ---------- copper traces, shared by the texture and the moving signals ----------

function traces(): { paths: Path[]; power: Path[]; minor: Path[]; buses: Path[] } {
  const paths: Path[] = [];
  for (let i = 0; i < 26; i++) {
    const z = -8 + i * 0.6;
    const bend = 15 + (i % 13) * 0.18;
    const target = DIMM_X[i % DIMM_X.length]!;
    paths.push([
      [SOCKET.x1 - 1, z],
      [bend, z],
      [bend + 1.2, z - 1.2],
      [target - 0.7, z - 1.2],
      [target - 0.7, DIMM_Z[0] + 1],
    ]);
  }
  for (let i = 0; i < 18; i++) {
    const x = -6 + i * 0.6;
    paths.push([
      [x, SOCKET.z1 - 1],
      [x, 14 + (i % 6) * 0.25],
      [x - 2.5, 16.5 + (i % 6) * 0.25],
      [x - 2.5, PCIE_Z - 0.6],
      [x - 22, PCIE_Z - 0.6],
    ]);
  }
  // Wide power rails from the VRM into the socket.
  const power: Path[] = [];
  for (let i = 0; i < 8; i++) power.push([[-12 + i * 3, -17], [-12 + i * 3, SOCKET.z0 - 1]]);
  for (let i = 0; i < 7; i++) power.push([[-17, -9 + i * 3], [SOCKET.x0 - 1, -9 + i * 3]]);

  const minor: Path[] = [];
  const rand = rng(29);
  const clampX = (x: number) => Math.max(B.x0 + 1, Math.min(B.x1 - 1, x));
  const clampZ = (z: number) => Math.max(B.z0 + 1, Math.min(B.z1 - 1, z));
  for (let i = 0; i < 160; i++) {
    let x = B.x0 + 2 + rand() * (B.x1 - B.x0 - 4);
    let z = B.z0 + 2 + rand() * (B.z1 - B.z0 - 4);
    if (!free(x, z, 0.5, KEEP_OUT.slice(0, 1))) continue;
    const pts: Path = [[x, z]];
    for (let k = 0; k < 4; k++) {
      // Manhattan routing with short 45 degree corners.
      const len = 2 + rand() * 9;
      const sx = rand() > 0.5 ? 1 : -1;
      const sz = rand() > 0.5 ? 1 : -1;
      x = clampX(x + sx * 0.6);
      z = clampZ(z + sz * 0.6);
      pts.push([x, z]);
      if (k % 2 === 0) x = clampX(x + sx * len);
      else z = clampZ(z + sz * len * 0.6);
      pts.push([x, z]);
    }
    minor.push(pts);
  }

  // Buses: groups of thin parallel tracks that turn together at 45 degrees.
  const buses: Path[] = [];
  for (let i = 0; i < 64; i++) {
    const n = 5 + Math.floor(rand() * 11);
    const x = B.x0 + 3 + rand() * (B.x1 - B.x0 - 22);
    const z = B.z0 + 4 + rand() * (B.z1 - B.z0 - 14);
    const [run, jump, end] = [2 + rand() * 7, 1 + rand() * 4, 2 + rand() * 7];
    const dir = rand() > 0.5 ? 1 : -1;
    const upright = rand() > 0.55;
    for (let k = 0; k < n; k++) {
      const o = k * 0.17;
      const bend = run - o * 0.41 * dir;
      const p: Path = [[0, o], [bend, o], [bend + jump, o + jump * dir], [run + jump + end, o + jump * dir]];
      buses.push(p.map(([a, c]) => (upright ? [clampX(x + c), clampZ(z + a)] : [clampX(x + a), clampZ(z + c)]) as [number, number]));
    }
  }
  return { paths, power, minor, buses };
}

// ---------- textures ----------

function boardTextures(parts: ReturnType<typeof layout>, tr: ReturnType<typeof traces>, fine: boolean) {
  const W = 4096;
  const px = W / (B.x1 - B.x0);
  const H = Math.round((B.z1 - B.z0) * px);
  const X = (x: number) => (x - B.x0) * px;
  const Z = (z: number) => (z - B.z0) * px;

  const color = document.createElement('canvas');
  color.width = W;
  color.height = H;
  const c = color.getContext('2d')!;
  // Surface data, packed into one texture: red is height, green is roughness, blue is metalness.
  const relief = document.createElement('canvas');
  relief.width = W / 2;
  relief.height = H / 2;
  const b = relief.getContext('2d')!;
  b.scale(0.5, 0.5);
  const MASK = 'rgb(0, 150, 0)';
  const MASK_OVER_COPPER = 'rgb(215, 122, 0)';
  const BARE_METAL = 'rgb(235, 78, 255)';
  b.fillStyle = MASK;
  b.fillRect(0, 0, W, H);

  // Matte black solder mask with a slight blue cast and faint mottling.
  c.fillStyle = '#080b10';
  c.fillRect(0, 0, W, H);
  const rand = rng(41);
  for (let i = 0; i < 4000; i++) {
    c.fillStyle = `rgba(255,255,255,${rand() * 0.012})`;
    c.fillRect(rand() * W, rand() * H, 2 + rand() * 30, 2 + rand() * 30);
  }

  const plane = (r: Rect) => {
    c.fillStyle = 'rgba(160, 105, 60, 0.07)';
    c.fillRect(X(r.x0), Z(r.z0), (r.x1 - r.x0) * px, (r.z1 - r.z0) * px);
    b.fillStyle = 'rgb(60, 138, 0)';
    b.fillRect(X(r.x0), Z(r.z0), (r.x1 - r.x0) * px, (r.z1 - r.z0) * px);
  };
  plane(rect(-23, -24, 15, -13));
  plane(rect(-24, -13, -13, 11));
  plane(rect(30, -24, 46, -12));

  c.lineCap = b.lineCap = 'round';
  c.lineJoin = b.lineJoin = 'round';
  const stroke = (p: Path, width: number, alpha: number) => {
    for (const [ctx, style] of [
      [c, `rgba(185, 120, 72, ${alpha})`],
      [b, MASK_OVER_COPPER],
    ] as const) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width * px;
      ctx.beginPath();
      p.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Z(z)) : ctx.moveTo(X(x), Z(z))));
      ctx.stroke();
    }
  };
  tr.buses.forEach((p) => stroke(p, 0.075, 0.17));
  tr.paths.forEach((p) => stroke(p, 0.12, 0.26));
  tr.power.forEach((p) => stroke(p, 0.9, 0.1));
  tr.minor.forEach((p) => stroke(p, 0.09, 0.16));

  // Vias: plated holes stitched between the layers.
  const ring = (x: number, z: number, r: number, bore: number, style: string) => {
    for (const [ctx, metal, dark] of [
      [c, style, '#030405'],
      [b, BARE_METAL, 'rgb(0, 230, 0)'],
    ] as const) {
      ctx.fillStyle = metal;
      ctx.beginPath();
      ctx.arc(X(x), Z(z), r * px, 0, Math.PI * 2);
      ctx.fill();
      if (!bore) continue;
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.arc(X(x), Z(z), r * bore * px, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  const via = (x: number, z: number, r: number) => ring(x, z, r, 0.45, 'rgb(150, 112, 72)');
  for (let i = 0; i < 1600; i++) {
    const x = B.x0 + 1 + rand() * (B.x1 - B.x0 - 2);
    const z = B.z0 + 1 + rand() * (B.z1 - B.z0 - 2);
    if (free(x, z, 0.2, KEEP_OUT.slice(0, 1))) via(x, z, 0.09);
  }
  for (let x = -21; x < 14; x += 0.55) for (let z = -13.4; z < -12.8; z += 0.5) via(x, z, 0.1);
  tr.minor.forEach((p) => {
    const [x, z] = p[p.length - 1]!;
    via(x, z, 0.12);
  });
  tr.buses.forEach((p, i) => {
    // Ends are staggered, the way tightly packed vias have to be.
    const [x, z] = p[i % 2 ? 0 : p.length - 1]!;
    if (free(x, z, 0.1, KEEP_OUT.slice(0, 1))) via(x, z, 0.075);
  });
  // Stitching around the power stage, where the copper carries the most current.
  for (let x = -22; x < 14; x += 0.8) for (const z of [-17.2, -23.4]) via(x, z, 0.09);
  for (let z = -12; z < 10; z += 0.8) for (const x of [-17.2, -23.4]) via(x, z, 0.09);

  // Soft contact shadows under every part, so nothing looks like it floats above the board.
  const shade = (x: number, z: number, w: number, d: number, blur: number, alpha: number) => {
    c.save();
    c.shadowColor = `rgba(0, 0, 0, ${alpha})`;
    c.shadowBlur = blur * px;
    c.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    c.fillRect(X(x - w / 2), Z(z - d / 2), w * px, d * px);
    c.restore();
  };
  for (const r of KEEP_OUT.slice(1)) shade((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, r.x1 - r.x0 - 0.8, r.z1 - r.z0 - 0.8, 1.2, 0.55);
  shade((SOCKET.x0 + SOCKET.x1) / 2, 0, SOCKET.x1 - SOCKET.x0 + 1.2, SOCKET.z1 - SOCKET.z0 + 1.2, 1.4, 0.6);
  for (const list of [parts.ics, parts.inductors, parts.drmos, parts.ldo, parts.diodes, parts.sot23]) {
    for (const p of list) shade(p.x, p.z, (p.r ? p.d : p.w) + 0.2, (p.r ? p.w : p.d) + 0.2, 0.25, 0.5);
  }

  // Tinned pads and silkscreen outlines under the placed parts.
  const pads = (p: Part, padW: number, gap: number) => {
    for (const [ctx, style] of [
      [c, 'rgb(168, 172, 176)'],
      [b, BARE_METAL],
    ] as const) {
      ctx.save();
      ctx.translate(X(p.x), Z(p.z));
      ctx.rotate(p.r ? Math.PI / 2 : 0);
      ctx.fillStyle = style;
      if (padW) {
        ctx.fillRect((-p.w / 2 - 0.08) * px, (-p.d / 2 - 0.02) * px, padW * px, (p.d + 0.04) * px);
        ctx.fillRect((p.w / 2 + 0.08 - padW) * px, (-p.d / 2 - 0.02) * px, padW * px, (p.d + 0.04) * px);
      }
      if (gap && ctx === c) {
        ctx.strokeStyle = 'rgba(225, 230, 235, 0.4)';
        ctx.lineWidth = 0.04 * px;
        ctx.strokeRect((-p.w / 2 - gap) * px, (-p.d / 2 - gap) * px, (p.w + gap * 2) * px, (p.d + gap * 2) * px);
      }
      ctx.restore();
    }
  };
  parts.resistors.forEach((p) => pads(p, 0.14, 0));
  parts.capsSmd.forEach((p) => pads(p, 0.14, 0));
  parts.diodes.forEach((p) => pads(p, 0.25, 0.12));
  parts.sot23.forEach((p) => pads(p, 0, 0.1));
  parts.inductors.forEach((p) => pads(p, 0.3, 0.12));
  parts.ics.forEach((p) => pads(p, 0, 0.3));
  parts.tiny.forEach((p) => pads(p, 0.1, 0));
  parts.tantalum.forEach((p) => pads(p, 0.2, 0.1));
  parts.ldo.forEach((p) => pads(p, 0, 0.12));
  parts.drmos.forEach((p) => pads(p, 0, 0.15));
  // Gold test points.
  for (const p of parts.testPoints) ring(p.x, p.z, 0.13, 0, 'rgb(214, 172, 92)');

  const hole = (x: number, z: number, r: number) => {
    ring(x, z, r, 0.55, 'rgb(196, 152, 96)');
    // Small vias around the rim tie the mounting hole to ground.
    for (let k = 0; k < 8; k++) via(x + Math.cos((k * Math.PI) / 4) * r * 0.78, z + Math.sin((k * Math.PI) / 4) * r * 0.78, 0.07);
  };
  const cx = (SOCKET.x0 + SOCKET.x1) / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) hole(cx + sx * 15.2, sz * 13.6, 0.75);
  for (const [x, z] of [
    [B.x0 + 2, B.z0 + 2],
    [B.x1 - 2, B.z0 + 2],
    [B.x0 + 2, B.z1 - 2],
    [B.x1 - 2, B.z1 - 2],
    [38, 0],
  ] as const)
    hole(x, z, 1.1);

  // Silkscreen labels.
  c.fillStyle = 'rgba(222, 228, 234, 0.6)';
  c.strokeStyle = 'rgba(222, 228, 234, 0.45)';
  c.lineWidth = 0.07 * px;
  const text = (s: string, x: number, z: number, size = 0.7) => {
    c.font = `500 ${size * px}px "JetBrains Mono Variable", ui-monospace, monospace`;
    c.fillText(s, X(x), Z(z));
  };
  c.strokeRect(X(SOCKET.x0 - 0.9), Z(SOCKET.z0 - 0.9), (SOCKET.x1 - SOCKET.x0 + 1.8) * px, (SOCKET.z1 - SOCKET.z0 + 1.8) * px);
  text('CPU1', SOCKET.x0 - 0.8, SOCKET.z1 + 2.2);
  DIMM_X.forEach((x, i) => text(`DIMM_${'AABB'[i]}${(i % 2) + 1}`, x - 0.9, DIMM_Z[0] - 1.4, 0.5));
  text('PCIE_X16_1', -30, PCIE_Z - 1.7);
  text('M2_1', -30, 14.3);
  text('VRM_VCORE  12 PHASE', -21, -23.6);
  text('ATX_PWR1', 33.4, -11.2);
  text('EPS_12V', -28.6, -28.2);
  text('SB-01  REV 1.0', 28, 26.4, 0.9);
  text('CPU_FAN1', -13.4, -24.7, 0.42);
  text('SYS_FAN2', 6.6, -26.2, 0.42);
  text('F_PANEL', -2.6, 25.7, 0.42);
  text('SATA6G_1', 41.5, 5.6, 0.42);
  text('CMOS', 29.6, 19.7, 0.5);
  // Outlines of the chokes, and circles with a filled negative side under the solid capacitors.
  c.lineWidth = 0.05 * px;
  for (let x = -9; x <= 12; x += 3) c.strokeRect(X(x - 1.3), Z(-17.45), 2.6 * px, 2.9 * px);
  for (let z = -10; z <= 8; z += 3) c.strokeRect(X(-17.3), Z(z - 1.45), 2.6 * px, 2.9 * px);
  // Alignment marks for the machine that places the parts.
  for (const [x, z] of [[-34, 24], [46, -29], [16.5, -30], [-12, 13.4]] as const) {
    ring(x, z, 0.2, 0, 'rgb(190, 194, 198)');
    c.beginPath();
    c.arc(X(x), Z(z), 0.48 * px, 0, Math.PI * 2);
    c.stroke();
  }
  /** Labels go next to their part, on whichever side is free. */
  const beside = (s: string, p: Part, size: number) => {
    const w = s.length * size * 0.6;
    const [hw, hd] = [(p.r ? p.d : p.w) / 2, (p.r ? p.w : p.d) / 2];
    for (const [x, z] of [
      [p.x + hw + 0.12, p.z + size * 0.35],
      [p.x - w / 2, p.z - hd - 0.14],
      [p.x - w / 2, p.z + hd + size * 0.85],
      [p.x - hw - w - 0.12, p.z + size * 0.35],
    ] as const) {
      const busy = parts.taken.some((t) => x < t.x1 && x + w > t.x0 && z - size * 0.75 < t.z1 && z > t.z0);
      if (busy) continue;
      parts.taken.push(rect(x, z - size * 0.75, x + w, z));
      text(s, x, z, size);
      return;
    }
  };
  const ref = rng(3);
  const label = (list: Part[], prefix: string) =>
    list.forEach((p, i) => {
      if (ref() < 0.4) beside(`${prefix}${100 + i}`, p, 0.27);
    });
  label(parts.ics, 'U');
  label(parts.ldo, 'U3');
  label(parts.resistors, 'R');
  label(parts.capsSmd, 'C');
  label(parts.sot23, 'Q');
  label(parts.diodes, 'D');
  label(parts.inductors, 'L');


  // Detail thins out towards the edges, where the board continues as plain solder mask.
  const fade = 9 * px;
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
    [0, 0, fade, 0, 0, 0, fade, H],
    [W, 0, W - fade, 0, W - fade, 0, fade, H],
    [0, 0, 0, fade, 0, 0, W, fade],
    [0, H, 0, H - fade, 0, H - fade, W, fade],
  ] as const) {
    const g = c.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(8, 11, 16, 1)');
    g.addColorStop(1, 'rgba(8, 11, 16, 0)');
    c.fillStyle = g;
    c.fillRect(rx, ry, rw, rh);
  }

  const map = new CanvasTexture(color);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = fine ? 8 : 2;
  return { map, surface: new CanvasTexture(relief) };
}

function sleeveTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2a1838';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = 'rgba(214, 190, 120, 0.85)';
  ctx.font = '600 34px "JetBrains Mono Variable", ui-monospace, monospace';
  ctx.fillText('560 16V', 20, 60);
  ctx.fillText('FP-12K', 276, 60);
  ctx.fillRect(0, 96, 512, 8);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Opaque in the middle, fading out towards the rim: lets the far board melt into the background. */
function fadeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.22, '#fff');
  g.addColorStop(0.5, '#000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new CanvasTexture(c);
}

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

/** Bright along the middle, fading to both sides: gives the glowing ribbons a soft edge. */
function softEdgeTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 1;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 64, 0);
  for (let i = 0; i <= 8; i++) {
    const v = Math.round(255 * Math.sin((i / 8) * Math.PI) ** 2);
    g.addColorStop(i / 8, `rgb(${v}, ${v}, ${v})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 1);
  return new CanvasTexture(c);
}

/** Walks along a polyline by distance. */
class PathWalker {
  private lengths: number[] = [];
  total = 0;
  constructor(private pts: Path) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i]!;
      const [bx, bz] = pts[i + 1]!;
      const l = Math.hypot(bx - ax, bz - az);
      this.lengths.push(l);
      this.total += l;
    }
  }
  at(d: number, out: Vector3) {
    let rest = Math.min(Math.max(d, 0), this.total);
    for (let i = 0; i < this.lengths.length; i++) {
      const l = this.lengths[i]!;
      if (rest <= l || i === this.lengths.length - 1) {
        const [ax, az] = this.pts[i]!;
        const [bx, bz] = this.pts[i + 1]!;
        const t = l ? Math.min(rest / l, 1) : 0;
        return out.set(ax + (bx - ax) * t, BOARD_Y + 0.05, az + (bz - az) * t);
      }
      rest -= l;
    }
    return out;
  }
}

// ---------- board ----------

export interface Board {
  group: Group;
  tick(t: number): void;
}

export function createBoard(): Board {
  const group = new Group();
  const parts = layout();
  const tr = traces();
  // Phones get the same parts with coarser rounding and fewer contacts in the slots.
  const fine = window.innerWidth >= 760;
  const { map, surface } = boardTextures(parts, tr, fine);

  // The lacquer layer is costly on a surface that fills the screen, so phones do without it.
  const lacquer = { clearcoat: 0.4, clearcoatRoughness: 0.3 };
  const pcb = new Mesh(
    new BoxGeometry(B.x1 - B.x0, 1.6, B.z1 - B.z0),
    new (fine ? MeshPhysicalMaterial : MeshStandardMaterial)({
      ...(fine ? lacquer : {}),
      map,
      bumpMap: surface,
      bumpScale: 1.2,
      roughnessMap: surface,
      metalnessMap: surface,
      roughness: 1,
      metalness: 1,
      envMapIntensity: fine ? 0.7 : 0.9,
    }),
  );
  pcb.position.set((B.x0 + B.x1) / 2, BOARD_Y - 0.8, (B.z0 + B.z1) / 2);
  pcb.receiveShadow = true;
  // Drawn after the parts, so the pixels they cover are skipped.
  pcb.renderOrder = 2;
  // Plain board continuing far beyond the detailed area, until it disappears in the fog.
  const outer = new Mesh(
    new PlaneGeometry(400, 400),
    new MeshStandardMaterial({
      color: 0x080b10,
      roughness: 0.85,
      metalness: 0,
      envMapIntensity: 0.15,
      alphaMap: fadeTexture(),
      transparent: true,
    }),
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.set(0, BOARD_Y - 0.01, 0);
  outer.receiveShadow = true;
  group.add(outer);
  group.add(pcb);

  const material = modelMaterial();
  const m4 = new Matrix4();
  const tone = new Color();
  const vary = rng(57);
  /** Repeats a part all over the board in one draw call. spread varies the brightness a little. */
  const repeat = (model: Model, list: { x: number; z: number; r: number }[], spread = 0) => {
    const mesh = new InstancedMesh(model.build(), material, list.length);
    list.forEach((p, i) => {
      mesh.setMatrixAt(i, placed(m4, p.x, BOARD_Y, p.z, p.r));
      if (spread) mesh.setColorAt(i, tone.setScalar(1 - spread + vary() * spread * 2));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  // Everything that exists only once is merged into one mesh, and so are all printed markings.
  const fixed = new Model();
  const prints = new Prints(2048, 1024);
  const seg = fine ? 28 : 16;

  // ---------- small parts ----------
  repeat(chipCapacitor(0.5, 0.25, 0.28, fine ? 0.025 : 0), parts.capsSmd, 0.16);
  repeat(chipCapacitor(0.34, 0.16, 0.18, fine ? 0.015 : 0), parts.tiny, 0.16);
  repeat(chipResistor(0.5, 0.16, 0.28, fine ? 0.02 : 0), parts.resistors);
  repeat(tantalum(), parts.tantalum);
  repeat(regulator(), parts.ldo);
  repeat(powerStage(), parts.drmos);
  repeat(transistor(), parts.sot23);
  repeat(diode(), parts.diodes);
  repeat(inductor(fine ? 24 : 14), parts.inductors);

  const turn = (p: Part) => (p.r ? Math.PI / 2 : 0);
  const codes = ['103', '472', '000', '221', '1R0', '104'].map((c) => prints.text([c], { w: 72, h: 40, size: 34 }));
  parts.resistors.forEach((p, i) => prints.place(codes[i % codes.length]!, p.x, BOARD_Y + 0.163, p.z, 0.27, turn(p)));
  const mark = (list: Part[], lines: string[][], y: number, w: number, opts: { w: number; h: number; size: number; color?: string }) => {
    const cells = lines.map((l) => prints.text(l, opts));
    list.forEach((p, i) => prints.place(cells[i % cells.length]!, p.x, BOARD_Y + y, p.z, w, turn(p)));
  };
  mark(parts.sot23, [['1AM'], ['K72'], ['W1P']], 0.313, 0.4, { w: 96, h: 56, size: 40 });
  mark(parts.diodes, [['SS34'], ['M7']], 0.364, 0.42, { w: 110, h: 60, size: 38 });
  mark(parts.ldo, [['1117', '3V3'], ['1117', '1V8']], 0.424, 0.62, { w: 128, h: 84, size: 38 });
  mark(parts.drmos, [['90A', 'PS-612']], 0.263, 0.75, { w: 128, h: 96, size: 40 });
  mark(parts.tantalum, [['107', '16V']], 0.374, 0.34, { w: 90, h: 84, size: 38, color: 'rgba(60, 32, 4, 0.9)' });

  parts.ics.forEach((p, i) => {
    const [lines, kind] = CHIPS[parts.icKind[i]!]!;
    chip(fixed, prints, prints.text(lines, { w: 200, h: 150, size: 42 }), kind, p.x, BOARD_Y, p.z, p.w, p.d);
  });

  // Status LEDs: a clear lens on a white base. The lens is unlit, bright enough to bloom in its colour.
  const lens = new Model().box(0, 0.05, 0, 0.3, 0.15, 0.24, { c: 0xffffff, r: 1, m: 0 }, 0.03, 0.02, 1);
  const leds = new InstancedMesh(lens.build(), new MeshBasicMaterial({ toneMapped: false }), parts.leds.length);
  const ledColors = [0x0aa8ff, 0xff1478, 0x2050ff];
  parts.leds.forEach((p, i) => {
    leds.setMatrixAt(i, placed(m4, p.x, BOARD_Y, p.z, p.r));
    leds.setColorAt(i, tone.set(ledColors[i % ledColors.length]!).multiplyScalar(3));
    fixed.at(p.x, BOARD_Y, p.z, turn(p), () => {
      fixed.box(0, 0, 0, 0.36, 0.06, 0.28, S.bone);
      for (const side of [-1, 1]) fixed.box(side * 0.22, 0, 0, 0.12, 0.09, 0.28, S.gold);
    });
  });
  group.add(leds);

  // ---------- socket ----------
  // Black plastic body with a cavity for the substrate, a steel retention frame and a lever.
  const sh = SOCKET_TOP - BOARD_Y;
  const scx = (SOCKET.x0 + SOCKET.x1) / 2;
  const sw = SOCKET.x1 - SOCKET.x0;
  const sd = SOCKET.z1 - SOCKET.z0;
  const wall = SUBSTRATE.x0 - SOCKET.x0 - 0.1;
  const rim = 0.45;
  fixed.box(scx, SUB_TOP - SUB_THICK - 0.1, 0, sw - 0.2, 0.1, sd - 0.2, S.plastic);
  for (const side of [-1, 1]) {
    const [ox, oz] = [side * (sw - wall) * 0.5, side * (sd - wall) * 0.5];
    // Lower shelf, then a raised rim on the outside and on the inside, joined by moulded ribs.
    fixed.box(scx, BOARD_Y, oz, sw, sh - 0.12, wall, S.plastic, 0.03);
    fixed.box(scx + ox, BOARD_Y, 0, wall, sh - 0.12, sd, S.plastic, 0.03);
    const [ex, ez] = [side * (sw - rim) * 0.5, side * (sd - rim) * 0.5];
    fixed.box(scx, BOARD_Y + sh - 0.12, ez, sw, 0.12, rim, S.plastic, 0.03, 0, 0.8);
    fixed.box(scx + ex, BOARD_Y + sh - 0.12, 0, rim, 0.12, sd, S.plastic, 0.03, 0, 0.8);
    const [ix, iz] = [side * (sw / 2 - wall + 0.12), side * (sd / 2 - wall + 0.12)];
    fixed.box(scx, BOARD_Y + sh - 0.12, iz, sw - wall * 2 + 0.48, 0.12, 0.24, S.plastic, 0.02, 0, 0.8);
    fixed.box(scx + ix, BOARD_Y + sh - 0.12, 0, 0.24, 0.12, sd - wall * 2 + 0.48, S.plastic, 0.02, 0, 0.8);
    const gap = wall - rim - 0.24;
    for (let x = -sw / 2 + wall; x <= sw / 2 - wall + 0.01; x += (sw - wall * 2) / 30)
      fixed.box(scx + x, BOARD_Y + sh - 0.12, side * (sd / 2 - rim - gap / 2), 0.1, 0.1, gap, S.plastic, 0, 0, 0.8);
    for (let z = -sd / 2 + wall; z <= sd / 2 - wall + 0.01; z += (sd - wall * 2) / 26)
      fixed.box(scx + side * (sw / 2 - rim - gap / 2), BOARD_Y + sh - 0.12, z, gap, 0.1, 0.1, S.plastic, 0, 0, 0.8);
  }
  // Keys that stop the chip from going in the wrong way round.
  for (const z of [-4, 4]) fixed.box(SOCKET.x0 + wall / 2, SOCKET_TOP - 0.02, z, 0.6, 0.22, 0.8, S.plasticGrey, 0.05);

  const fw = 0.9;
  const fh = 0.22;
  const F = { x0: SOCKET.x0 - fw, x1: SOCKET.x1 + fw, z0: SOCKET.z0 - fw, z1: SOCKET.z1 + fw };
  for (const [z, e] of [[F.z0 + fw / 2, -1], [F.z1 - fw / 2, 1]] as const) {
    fixed.box(scx, BOARD_Y, z, F.x1 - F.x0, fh, fw, S.steel, 0.05);
    // Folded edge that stiffens the frame, and stamped slots along it.
    fixed.box(scx, BOARD_Y + fh, z + e * (fw / 2 - 0.08), sw * 0.8, 0.16, 0.14, S.steel, 0.05, 0, 0.8);
    for (let k = -3; k <= 3; k++) if (k) fixed.box(scx + k * 2.6, BOARD_Y + fh, z - e * 0.12, 1.1, 0.004, 0.2, S.void, 0, 0, 1);
  }
  for (const [x, e] of [[F.x0 + fw / 2, -1], [F.x1 - fw / 2, 1]] as const) {
    fixed.box(x, BOARD_Y, 0, fw, fh, sd, S.steel, 0.05);
    fixed.box(x + e * (fw / 2 - 0.08), BOARD_Y + fh, 0, 0.14, 0.16, sd * 0.8, S.steel, 0.05, 0, 0.8);
    for (let k = -3; k <= 3; k++) if (k) fixed.box(x - e * 0.12, BOARD_Y + fh, k * 2.3, 0.2, 0.004, 1, S.void, 0, 0, 1);
  }
  for (const x of [F.x0 + 0.45, F.x1 - 0.45]) for (const z of [F.z0 + 0.45, F.z1 - 0.45]) screw(fixed, x, BOARD_Y + fh, z, 0.3, seg);

  const leverX = F.x1 + 0.35;
  const ly = BOARD_Y + 0.32;
  pipe(
    fixed,
    [[leverX, ly, F.z0 - 0.2], [leverX, ly, -5], [leverX, ly, F.z1 - 1.4], [leverX + 0.12, ly, F.z1 - 0.35], [leverX + 0.7, ly, F.z1 + 0.35], [leverX + 1.5, ly, F.z1 + 0.6], [leverX + 2.7, ly, F.z1 + 0.6]],
    0.16,
    S.steel,
    fine ? 40 : 24,
    fine ? 12 : 8,
  );
  fixed.at(leverX + 2.4, ly - 0.2, F.z1 + 0.6, 0, () => fixed.box(0, 0, 0, 1, 0.42, 0.42, S.plastic, 0.1));
  fixed.box(leverX, BOARD_Y, F.z0 + 0.3, 0.7, 0.62, 1.2, S.steel, 0.08);
  fixed.box(leverX - 0.05, BOARD_Y, 5.5, 0.62, 0.2, 0.7, S.steel, 0.04);
  fixed.box(leverX + 0.24, BOARD_Y + 0.2, 5.5, 0.08, 0.4, 0.7, S.steel, 0.02);

  // ---------- power stage: chokes, finned heatsinks joined by heat pipes, solid capacitors ----------
  const chokes: Part[] = [];
  for (let x = -9; x <= 12; x += 3) chokes.push({ x, z: -16, r: 0, w: 2.2, d: 2.2 });
  for (let z = -10; z <= 8; z += 3) chokes.push({ x: -16, z, r: 1, w: 2.2, d: 2.2 });
  repeat(choke(), chokes, 0.06);
  mark(chokes.map((p) => ({ ...p, r: 0 })), [['R22', '90A 2612']], 1.703, 1.5, { w: 200, h: 130, size: 62 });

  heatsink(fixed, 0, BOARD_Y, -20, 0, 24.4, 5.4, 3, fine ? 0.62 : 0.8, seg);
  heatsink(fixed, -20, BOARD_Y, -1, Math.PI / 2, 22.4, 5.4, 3, fine ? 0.62 : 0.8, seg);
  for (const k of [0, 1]) {
    const o = k * 0.85;
    const y = BOARD_Y + 0.85;
    pipe(
      fixed,
      [[-11, y, -20.9 + o], [-13.5, y, -20.9 + o], [-17, y, -20.4 + o], [-19.9 + o * 0.7, y, -17.6 + o * 0.3], [-20.7 + o, y, -14.5], [-20.7 + o, y, -11]],
      0.3,
      S.copper,
      fine ? 36 : 20,
      fine ? 14 : 8,
    );
  }

  const caps: Part[] = [];
  for (let x = -8; x <= 11; x += 1.5) caps.push({ x, z: -12.7, r: 0, w: 1, d: 1 });
  for (let z = -9; z <= 8; z += 1.5) caps.push({ x: -13, z, r: 0, w: 1, d: 1 });
  for (let i = 0; i < 10; i++) caps.push({ x: 31 + (i % 5) * 1.5, z: -16 + Math.floor(i / 5) * 1.6, r: 0, w: 1, d: 1 });
  for (let i = 0; i < 6; i++) caps.push({ x: 9 + i * 1.5, z: 16.6, r: 0, w: 1, d: 1 });
  repeat(canCapacitor(seg), caps, 0.05);
  // Printed sleeve around the lower half.
  const sleeve = new CylinderGeometry(0.492, 0.492, 0.5, seg, 1, true);
  sleeve.translate(0, 0.56, 0);
  const sleeves = new InstancedMesh(sleeve, new MeshStandardMaterial({ map: sleeveTexture(), roughness: 0.42 }), caps.length);
  caps.forEach((p, i) => sleeves.setMatrixAt(i, m4.makeRotationY((i % 5) * 0.12).setPosition(p.x, BOARD_Y, p.z)));
  sleeves.receiveShadow = true;
  group.add(sleeves);
  // Top of the can: polarity mark, rating and the score lines that let it vent.
  const canTop = prints.draw(180, 180, (ctx) => {
    ctx.beginPath();
    ctx.arc(90, 90, 86, Math.PI * 0.75, Math.PI * 1.75);
    ctx.closePath();
    ctx.fillStyle = 'rgba(36, 18, 56, 0.95)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(20, 22, 28, 0.4)';
    ctx.lineWidth = 3;
    for (const a of [0, Math.PI / 2]) {
      ctx.beginPath();
      ctx.moveTo(90 - Math.cos(a) * 56, 90 - Math.sin(a) * 56);
      ctx.lineTo(90 + Math.cos(a) * 56, 90 + Math.sin(a) * 56);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(24, 26, 32, 0.85)';
    ctx.textAlign = 'center';
    ctx.font = '700 32px "JetBrains Mono Variable", ui-monospace, monospace';
    ctx.fillText('560', 116, 120);
    ctx.font = '600 24px "JetBrains Mono Variable", ui-monospace, monospace';
    ctx.fillText('16V', 112, 146);
  });
  caps.forEach((p) => prints.place(canTop, p.x, BOARD_Y + 1.238, p.z, 0.83));

  // ---------- memory slots ----------
  const dimmLen = DIMM_Z[1] - DIMM_Z[0];
  const dimmCz = (DIMM_Z[0] + DIMM_Z[1]) / 2;
  DIMM_X.forEach((x, i) => memorySlot(fixed, x, BOARD_Y, dimmCz, dimmLen, i % 2 ? S.plasticGrey : S.plastic, fine ? 0.3 : 0.6));

  // ---------- slots, connectors, I/O ----------
  expansionSlot(fixed, -12, BOARD_Y, PCIE_Z, 35.4, fine ? 0.3 : 0.6);
  // M.2 drive: gold fingers in the connector, controller, flash chips, and a screw at the end.
  fixed.box(-30.3, BOARD_Y, 16.5, 1, 0.55, 2.9, S.plastic, 0.04);
  fixed.box(-25.5, BOARD_Y + 0.28, 16.5, 9.6, 0.08, 2.6, S.fr4);
  for (let i = 0; i < 16; i++) fixed.box(-29.6, BOARD_Y + 0.36, 15.4 + i * 0.147, 0.5, 0.006, 0.08, S.gold, 0, 0, 1);
  const nand = prints.text(['NAND 1TB', '3D TLC', '2612'], { w: 200, h: 150, size: 36 });
  for (const x of [-27.6, -25.1]) chip(fixed, prints, nand, 'qfn', x, BOARD_Y + 0.35, 16.5, 2.2, 1.9);
  chip(fixed, prints, prints.text(['CTRL', 'NVMe 5'], { w: 200, h: 150, size: 44 }), 'qfn', -22.8, BOARD_Y + 0.35, 16.5, 1.5, 1.5);
  fixed.at(-20.7, BOARD_Y, 16.5, 0, () => {
    fixed.turned(0, 0, 0, seg, [[0.36, 0, S.nickel], [0.36, 0.37, S.nickel], [0, 0.37, S.nickel]]);
    screw(fixed, 0, 0.37, 0, 0.24, seg);
  });

  powerSocket(fixed, 35, BOARD_Y, -4, Math.PI / 2, 12, 2);
  powerSocket(fixed, -26, BOARD_Y, -26, 0, 4, 2);

  // Chipset under a low heatsink with cross cuts and four spring pins.
  fixed.box(22, BOARD_Y, 22, 5.4, 0.42, 5.4, S.anodised, 0.08);
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 3; j++) {
      if (j === 1 && i > 0 && i < 5) continue;
      fixed.box(20.0 + i * 0.8, BOARD_Y + 0.42, 20.35 + j * 1.65, 0.56, 0.62, 1.4, S.anodised, 0.05, 0.02, 0.4);
    }
  fixed.box(22, BOARD_Y + 0.42, 22, 2.9, 0.66, 1.4, S.machined, 0.05);
  prints.place(prints.text(['SB-01', 'CHIPSET'], { w: 256, h: 112, size: 52, color: 'rgba(16, 18, 24, 0.85)' }), 22, BOARD_Y + 1.083, 22, 2.4);
  for (const x of [-3, 3]) for (const z of [-3, 3]) screw(fixed, 22 + x, BOARD_Y, 22 + z, 0.24, seg);

  // Clock battery in its holder.
  fixed.turned(31, BOARD_Y, 17, seg * 2, [[1.78, 0, S.plastic], [1.74, 0.3, S.plastic], [1.56, 0.3, S.plastic], [1.56, 0.14, S.plastic], [1.5, 0.14, S.nickel], [1.5, 0.36, S.nickel], [1.42, 0.42, S.nickel], [0, 0.42, S.nickel]]);
  fixed.box(32.3, BOARD_Y, 17, 0.8, 0.5, 0.7, S.gold, 0.05);
  prints.place(prints.text(['+', 'CR2032', '3V'], { w: 256, h: 220, size: 64, color: 'rgba(40, 42, 48, 0.75)' }), 30.9, BOARD_Y + 0.424, 17, 2);

  // Rear I/O cover along the left edge: panels, vents, lettering and a light strip.
  fixed.box(-32, BOARD_Y, -5, 6.4, 2.5, 33, S.anodised, 0.12);
  for (const [z, len] of [[-16.2, 10.2], [-4.6, 12.2], [7.2, 10.6]] as const) fixed.box(-32.1, BOARD_Y + 2.5, z, 6, 0.65, len, S.anodised, 0.22, 0.14, 0.4);
  for (let i = 0; i < 13; i++) fixed.box(-32.1, BOARD_Y + 3.15, -20.1 + i * 0.62, 4.2, 0.006, 0.26, S.void, 0, 0, 1);
  for (let i = 0; i < 22; i++) fixed.box(-28.79, BOARD_Y + 0.7, -19 + i * 1.3, 0.02, 1, 0.5, S.void, 0, 0, 1);
  for (const z of [-20.6, 11]) screw(fixed, -29.4, BOARD_Y + 2.5, z, 0.22, seg);
  prints.place(prints.text(['SB-01'], { w: 300, h: 90, size: 84, color: 'rgba(150, 160, 178, 0.6)' }), -32.1, BOARD_Y + 3.155, -4.6, 7, Math.PI / 2);
  const strip = new Mesh(new BoxGeometry(0.06, 0.07, 30), new MeshBasicMaterial({ color: new Color(0x35e0ff).multiplyScalar(0.9), toneMapped: false }));
  strip.position.set(-28.78, BOARD_Y + 2.52, -5);
  group.add(strip);

  for (let i = 0; i < 4; i++) drivePort(fixed, 45, BOARD_Y, 8 + i * 3.6);
  for (const [x, z, pins] of [
    [-12, -26, 4],
    [8, -27.5, 4],
    [43, -14, 3],
    [41, 26, 4],
  ] as const)
    fanHeader(fixed, x, BOARD_Y, z, pins, S.bone);
  pinHeader(fixed, 44.5, BOARD_Y, -7, Math.PI / 2, 10);
  pinHeader(fixed, -1, BOARD_Y, 26.6, 0, 9);

  // Crystal: a pressed steel can with a flange.
  fixed.box(16, BOARD_Y, 26, 1.7, 0.08, 0.8, S.nickel, 0.03);
  fixed.box(16, BOARD_Y + 0.08, 26, 1.5, 0.34, 0.6, S.nickel, 0.13);
  prints.place(prints.text(['25.000'], { w: 150, h: 50, size: 36, color: 'rgba(40, 42, 48, 0.8)' }), 16, BOARD_Y + 0.423, 26, 1.05);

  // Serial number sticker with a barcode.
  const sticker = prints.draw(360, 130, (ctx) => {
    ctx.fillStyle = 'rgba(214, 216, 212, 0.95)';
    ctx.fillRect(0, 0, 360, 130);
    ctx.fillStyle = '#15171b';
    const bars = rng(91);
    for (let x = 16; x < 340; ) {
      const w = 2 + Math.floor(bars() * 3) * 2;
      ctx.fillRect(x, 14, w, 66);
      x += w + 2 + Math.floor(bars() * 3) * 2;
    }
    ctx.font = '600 28px "JetBrains Mono Variable", ui-monospace, monospace';
    ctx.fillText('SB01-2612-000417', 16, 114);
  });
  prints.place(sticker, 10.5, BOARD_Y + 0.012, 19, 3.4);

  const solid = new Mesh(fixed.build(), material);
  solid.castShadow = solid.receiveShadow = true;
  group.add(solid, prints.build(fine ? 8 : 2));

  // ---------- signals running along the copper ----------
  // Each signal is a comet: a flat glowing ribbon that follows the trace around its corners,
  // bright and wide at the head, thinning and fading along the tail, with a soft halo on top
  // and a faint wide glow under it, as if the copper itself lights up.
  const walkers = [...tr.paths, ...tr.minor.slice(0, 70)].map((p) => new PathWalker(p));
  const PULSES = 150;
  const SEG = 18;
  const TAIL = 2.4;
  const palette = [new Color(0x4d8dff), new Color(0x35e0ff), new Color(0xff3dbb)];
  const rand = rng(77);
  const pulses = Array.from({ length: PULSES }, (_, i) => ({
    walker: walkers[i % walkers.length]!,
    speed: 3 + rand() * 6,
    offset: rand() * 100,
    color: palette[i % 7 === 0 ? 2 : i % 3 === 0 ? 1 : 0]!,
  }));

  const soft = softEdgeTexture();
  const ribbon = (width: number, glow: number, lift: number) => {
    const verts = PULSES * (SEG + 1) * 2;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(verts * 3), 3));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(verts * 3), 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(verts * 2).map((_, i) => (i % 4 === 2 ? 1 : 0)), 2));
    const index: number[] = [];
    for (let p = 0; p < PULSES; p++) {
      for (let k = 0; k < SEG; k++) {
        const a = (p * (SEG + 1) + k) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    geo.setIndex(index);
    const mesh = new Mesh(
      geo,
      new MeshBasicMaterial({
        map: soft,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
        side: DoubleSide,
      }),
    );
    mesh.frustumCulled = false;
    group.add(mesh);
    return { geo, width, glow, lift };
  };
  const core = ribbon(0.19, 9, 0.06);
  const spill = ribbon(1.1, 0.5, 0.055);

  // Halo sprites on the heads.
  const haloPos = new Float32Array(PULSES * 3);
  const haloCol = new Float32Array(PULSES * 3);
  const haloGeo = new BufferGeometry();
  haloGeo.setAttribute('position', new BufferAttribute(haloPos, 3));
  haloGeo.setAttribute('color', new BufferAttribute(haloCol, 3));
  const halos = new Points(
    haloGeo,
    new PointsMaterial({
      size: 0.9,
      map: dotTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
    }),
  );
  halos.frustumCulled = false;
  group.add(halos);

  const pts = Array.from({ length: SEG + 1 }, () => new Vector3());

  return {
    group,
    tick(t) {
      const cp = core.geo.attributes.position!.array as Float32Array;
      const cc = core.geo.attributes.color!.array as Float32Array;
      const sp = spill.geo.attributes.position!.array as Float32Array;
      const sc = spill.geo.attributes.color!.array as Float32Array;
      pulses.forEach((p, i) => {
        const total = p.walker.total;
        const head = ((t * p.speed + p.offset) % (total + TAIL + 4)) - 1;
        for (let k = 0; k <= SEG; k++) p.walker.at(head - (k / SEG) * TAIL, pts[k]!);
        // Fade in at the start and out at the end of the trace instead of popping.
        const alive = Math.min(Math.max(head / 0.6, 0), 1) * Math.min(Math.max((total + TAIL - head) / TAIL, 0), 1);
        for (let k = 0; k <= SEG; k++) {
          const a = pts[k]!;
          const b = pts[Math.min(k + 1, SEG)]!;
          const c = pts[Math.max(k - 1, 0)]!;
          let dx = c.x - b.x;
          let dz = c.z - b.z;
          const len = Math.hypot(dx, dz) || 1;
          dx /= len;
          dz /= len;
          const u = k / SEG;
          const fall = (1 - u) * (1 - u);
          for (const r of [core, spill]) {
            const w = (r.width / 2) * (0.25 + 0.75 * (1 - u));
            const j = ((i * (SEG + 1) + k) * 2) * 3;
            const posArr = r === core ? cp : sp;
            const colArr = r === core ? cc : sc;
            posArr[j] = a.x - dz * w;
            posArr[j + 1] = a.y + r.lift - 0.05;
            posArr[j + 2] = a.z + dx * w;
            posArr[j + 3] = a.x + dz * w;
            posArr[j + 4] = a.y + r.lift - 0.05;
            posArr[j + 5] = a.z - dx * w;
            // The wide glow starts softly, so it has no visible front edge.
            const f = fall * r.glow * alive * (r === spill ? Math.min(k / 4, 1) : 1);
            colArr[j] = colArr[j + 3] = p.color.r * f;
            colArr[j + 1] = colArr[j + 4] = p.color.g * f;
            colArr[j + 2] = colArr[j + 5] = p.color.b * f;
          }
        }
        const h = pts[0]!;
        haloPos[i * 3] = h.x;
        haloPos[i * 3 + 1] = h.y + 0.03;
        haloPos[i * 3 + 2] = h.z;
        const f = 3 * alive;
        haloCol[i * 3] = p.color.r * f;
        haloCol[i * 3 + 1] = p.color.g * f;
        haloCol[i * 3 + 2] = p.color.b * f;
      });
      for (const g of [core.geo, spill.geo, haloGeo]) {
        g.attributes.position!.needsUpdate = true;
        g.attributes.color!.needsUpdate = true;
      }
    },
  };
}
