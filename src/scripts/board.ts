import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Group,
  InstancedMesh,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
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
];

function rng(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

function free(x: number, z: number, m: number, taken: Rect[]) {
  if (x < B.x0 + 1.5 || x > B.x1 - 1.5 || z < B.z0 + 1.5 || z > B.z1 - 1.5) return false;
  return !taken.some((r) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m);
}

// ---------- layout ----------

function layout() {
  const rand = rng(11);
  const taken = [...KEEP_OUT];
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
  for (const [x, z, w, d] of icSpots) {
    const p = tryPlace(x, z, w, d);
    if (p) parts.ics.push(p);
  }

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

function traces(): { paths: Path[]; power: Path[]; minor: Path[] } {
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
  return { paths, power, minor };
}

// ---------- textures ----------

function boardTextures(parts: ReturnType<typeof layout>, tr: ReturnType<typeof traces>) {
  const W = 4096;
  const px = W / (B.x1 - B.x0);
  const H = Math.round((B.z1 - B.z0) * px);
  const X = (x: number) => (x - B.x0) * px;
  const Z = (z: number) => (z - B.z0) * px;

  const color = document.createElement('canvas');
  color.width = W;
  color.height = H;
  const c = color.getContext('2d')!;
  // Bump: white where copper raises the solder mask.
  const bump = document.createElement('canvas');
  bump.width = W / 2;
  bump.height = H / 2;
  const b = bump.getContext('2d')!;
  b.scale(0.5, 0.5);
  b.fillStyle = '#000';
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
    b.fillStyle = 'rgba(255,255,255,0.25)';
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
      [b, 'rgba(255,255,255,0.9)'],
    ] as const) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width * px;
      ctx.beginPath();
      p.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Z(z)) : ctx.moveTo(X(x), Z(z))));
      ctx.stroke();
    }
  };
  tr.paths.forEach((p) => stroke(p, 0.12, 0.26));
  tr.power.forEach((p) => stroke(p, 0.9, 0.1));
  tr.minor.forEach((p) => stroke(p, 0.09, 0.16));

  // Vias: plated holes stitched between the layers.
  const via = (x: number, z: number, r: number) => {
    c.fillStyle = 'rgba(200, 160, 110, 0.55)';
    c.beginPath();
    c.arc(X(x), Z(z), r * px, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#030405';
    c.beginPath();
    c.arc(X(x), Z(z), r * 0.45 * px, 0, Math.PI * 2);
    c.fill();
  };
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
    c.save();
    c.translate(X(p.x), Z(p.z));
    c.rotate(p.r ? Math.PI / 2 : 0);
    c.fillStyle = 'rgba(205, 210, 214, 0.75)';
    c.fillRect((-p.w / 2 - 0.05) * px, (-p.d / 2) * px, padW * px, p.d * px);
    c.fillRect((p.w / 2 + 0.05 - padW) * px, (-p.d / 2) * px, padW * px, p.d * px);
    if (gap) {
      c.strokeStyle = 'rgba(225, 230, 235, 0.35)';
      c.lineWidth = 0.04 * px;
      c.strokeRect((-p.w / 2 - gap) * px, (-p.d / 2 - gap) * px, (p.w + gap * 2) * px, (p.d + gap * 2) * px);
    }
    c.restore();
  };
  parts.resistors.forEach((p) => pads(p, 0.14, 0));
  parts.capsSmd.forEach((p) => pads(p, 0.14, 0));
  parts.diodes.forEach((p) => pads(p, 0.25, 0.12));
  parts.sot23.forEach((p) => pads(p, 0.12, 0.12));
  parts.inductors.forEach((p) => pads(p, 0.3, 0.12));
  parts.ics.forEach((p) => pads(p, 0.2, 0.3));
  parts.tiny.forEach((p) => pads(p, 0.1, 0));
  parts.tantalum.forEach((p) => pads(p, 0.2, 0.1));
  parts.ldo.forEach((p) => pads(p, 0.3, 0.12));
  parts.drmos.forEach((p) => pads(p, 0.25, 0.15));
  // Gold test points.
  for (const p of parts.testPoints) {
    c.fillStyle = 'rgba(222, 182, 100, 0.9)';
    c.beginPath();
    c.arc(X(p.x), Z(p.z), 0.13 * px, 0, Math.PI * 2);
    c.fill();
  }

  const hole = (x: number, z: number, r: number) => {
    c.fillStyle = 'rgba(214, 170, 110, 0.85)';
    c.beginPath();
    c.arc(X(x), Z(z), r * px, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#010203';
    c.beginPath();
    c.arc(X(x), Z(z), r * 0.55 * px, 0, Math.PI * 2);
    c.fill();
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
  const ref = rng(3);
  const label = (list: Part[], prefix: string) =>
    list.forEach((p, i) => {
      if (ref() < 0.18) text(`${prefix}${100 + i}`, p.x + 0.5, p.z - 0.3, 0.32);
    });
  label(parts.resistors, 'R');
  label(parts.capsSmd, 'C');
  label(parts.sot23, 'Q');
  label(parts.diodes, 'D');
  label(parts.inductors, 'L');
  parts.ics.forEach((p, i) => text(`U${10 + i}`, p.x - p.w / 2, p.z - p.d / 2 - 0.4, 0.4));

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
  map.anisotropy = 8;
  return { map, bumpMap: new CanvasTexture(bump) };
}

/** Top marking for a chip or a choke. */
function markTexture(lines: string[], bg = '#141518') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = 'rgba(190, 196, 204, 0.55)';
  ctx.textAlign = 'center';
  lines.forEach((s, i) => {
    ctx.font = `500 ${i ? 24 : 34}px "JetBrains Mono Variable", ui-monospace, monospace`;
    ctx.fillText(s, 128, 110 + i * 38);
  });
  ctx.beginPath();
  ctx.arc(34, 34, 10, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fill();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function ventTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#c9ced5';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(60, 64, 70, 0.8)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(30, 30);
  ctx.lineTo(98, 98);
  ctx.moveTo(98, 30);
  ctx.lineTo(30, 98);
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(64, 64, 56, 0, Math.PI * 2);
  ctx.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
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
  const { map, bumpMap } = boardTextures(parts, tr);

  const pcb = new Mesh(
    new BoxGeometry(B.x1 - B.x0, 1.6, B.z1 - B.z0),
    new MeshPhysicalMaterial({
      color: 0xffffff,
      map,
      bumpMap,
      bumpScale: 1.2,
      roughness: 0.62,
      metalness: 0.1,
      clearcoat: 0.55,
      clearcoatRoughness: 0.35,
    }),
  );
  pcb.position.set((B.x0 + B.x1) / 2, BOARD_Y - 0.8, (B.z0 + B.z1) / 2);
  pcb.receiveShadow = true;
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

  const plastic = new MeshStandardMaterial({ color: 0x131518, roughness: 0.62, metalness: 0.05 });
  const plasticGrey = new MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.55, metalness: 0.05 });
  const steel = new MeshStandardMaterial({ color: 0xa3a9b1, roughness: 0.28, metalness: 1 });
  const alu = new MeshStandardMaterial({ color: 0xc3c8cf, roughness: 0.32, metalness: 1 });
  const darkMetal = new MeshStandardMaterial({ color: 0x1c1f25, roughness: 0.35, metalness: 0.85 });
  const tin = new MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.25, metalness: 1 });
  const neon = new MeshStandardMaterial({ color: 0x000000, emissive: 0x35e0ff, emissiveIntensity: 0.9, toneMapped: false });

  const box = (w: number, h: number, d: number, mat: Material, x: number, y: number, z: number) => {
    const m = new Mesh(new BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };

  const m4 = new Matrix4();
  const q = new Quaternion();
  const e = new Euler();
  const s = new Vector3();
  const p3 = new Vector3();
  /** One instanced draw call for a list of parts; h is the height, dy lifts it above the board. */
  const instanced = (
    geo: BufferGeometry,
    mat: Material,
    list: Part[],
    opts: { h: number; dy?: number; sx?: number; sz?: number },
  ) => {
    const mesh = new InstancedMesh(geo, mat, list.length);
    list.forEach((p, i) => {
      q.setFromEuler(e.set(0, p.r ? Math.PI / 2 : 0, 0));
      s.set(p.w * (opts.sx ?? 1), opts.h, p.d * (opts.sz ?? 1));
      p3.set(p.x, BOARD_Y + (opts.dy ?? 0) + opts.h / 2, p.z);
      mesh.setMatrixAt(i, m4.compose(p3, q, s));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const unit = new BoxGeometry(1, 1, 1);
  const unitRound = new RoundedBoxGeometry(1, 1, 1, 2, 0.12);

  // ---------- small parts ----------
  // Passives: tinned end caps under a coloured body, the way 0402 and 0603 parts look up close.
  // Each part also gets a low, slightly wider solder fillet on its pads.
  const solder = new MeshStandardMaterial({ color: 0xc9cdd2, roughness: 0.18, metalness: 1 });
  const ceramic = new MeshStandardMaterial({ color: 0x8c7458, roughness: 0.55 });
  const resistorBody = new MeshStandardMaterial({ color: 0x0d0d0f, roughness: 0.5 });
  for (const list of [parts.capsSmd, parts.resistors, parts.tiny]) instanced(unit, solder, list, { h: 0.05, sx: 1.14, sz: 1.12 });
  instanced(unitRound, tin, parts.capsSmd, { h: 0.22 });
  instanced(unitRound, ceramic, parts.capsSmd, { h: 0.24, sx: 0.7, sz: 1.02 });
  instanced(unitRound, tin, parts.resistors, { h: 0.14 });
  instanced(unitRound, resistorBody, parts.resistors, { h: 0.16, sx: 0.74, sz: 1.02 });
  instanced(unit, tin, parts.tiny, { h: 0.15 });
  instanced(unit, ceramic, parts.tiny, { h: 0.16, sx: 0.66, sz: 1.02 });

  // Tantalum capacitors: amber body with a darker polarity band.
  instanced(unit, tin, parts.tantalum, { h: 0.12, sz: 0.6 });
  instanced(unitRound, new MeshStandardMaterial({ color: 0xc58a1c, roughness: 0.5 }), parts.tantalum, { h: 0.38, sx: 0.78 });
  instanced(
    unit,
    new MeshStandardMaterial({ color: 0x6b4108, roughness: 0.5 }),
    parts.tantalum.map((p) => ({ ...p, x: p.x + (p.r ? 0 : 0.22), z: p.z + (p.r ? 0.22 : 0), w: 0.12 })),
    { h: 0.385, sz: 0.98 },
  );

  // Linear regulators (SOT-223): body with three legs and a wide tab.
  instanced(unitRound, new MeshStandardMaterial({ color: 0x17181b, roughness: 0.55 }), parts.ldo, { h: 0.4, dy: 0.05, sx: 0.72, sz: 0.55 });
  const ldoLegs: Part[] = [];
  for (const p of parts.ldo) {
    for (const [a, c, w] of [
      [-0.4, 0.5, 0.16],
      [0, 0.5, 0.16],
      [0.4, 0.5, 0.16],
      [0, -0.5, 0.75],
    ] as const) {
      const [dx, dz] = p.r ? [c, a] : [a, c];
      ldoLegs.push({ x: p.x + dx, z: p.z + dz, r: p.r, w, d: 0.25 });
    }
  }
  instanced(unit, tin, ldoLegs, { h: 0.06 });

  // DrMOS power stages: QFN packages with an exposed pad and a printed marking.
  const drmosMat = new MeshStandardMaterial({ color: 0xffffff, map: markTexture(['DrMOS', '90A'], '#1a1b1f'), roughness: 0.45 });
  instanced(unitRound, drmosMat, parts.drmos, { h: 0.28, sx: 0.9, sz: 0.9 });
  instanced(unit, solder, parts.drmos, { h: 0.04, sx: 1.05, sz: 1.05 });

  // Transistors (SOT-23): black body with three legs.
  instanced(unit, plastic, parts.sot23, { h: 0.3, dy: 0.05, sx: 0.8, sz: 0.55 });
  const legs: Part[] = [];
  for (const p of parts.sot23) {
    for (const [a, c] of [
      [-0.22, -0.32],
      [0.22, -0.32],
      [0, 0.32],
    ] as const) {
      const [dx, dz] = p.r ? [c, a] : [a, c];
      legs.push({ x: p.x + dx, z: p.z + dz, r: p.r, w: 0.12, d: 0.18 });
    }
  }
  instanced(unit, tin, legs, { h: 0.06 });

  // Diodes (SMA): black body, tinned leads and a grey cathode band.
  instanced(unit, tin, parts.diodes, { h: 0.1 });
  instanced(unit, plastic, parts.diodes, { h: 0.34, sx: 0.7, sz: 0.92 });
  instanced(
    unit,
    new MeshStandardMaterial({ color: 0x9a9ea5, roughness: 0.5 }),
    parts.diodes.map((p) => ({ ...p, x: p.x + (p.r ? 0 : -0.24), z: p.z + (p.r ? -0.24 : 0), w: 0.1 })),
    { h: 0.345, sz: 0.93 },
  );

  // Small shielded power inductors with a copper winding showing on top.
  instanced(unitRound, new MeshStandardMaterial({ color: 0x2b2e34, roughness: 0.45, metalness: 0.5 }), parts.inductors, { h: 0.55 });
  instanced(
    new CylinderGeometry(0.5, 0.5, 1, 20),
    new MeshStandardMaterial({ color: 0xa06b3c, roughness: 0.4, metalness: 0.9 }),
    parts.inductors,
    { h: 0.02, dy: 0.55, sx: 0.62, sz: 0.62 },
  );

  // ICs with pins on all four sides.
  const icMat = new MeshStandardMaterial({ color: 0xffffff, map: markTexture(['SB', 'IO-7A', '2612']), roughness: 0.5 });
  instanced(unitRound, icMat, parts.ics, { h: 0.32, sx: 0.86, sz: 0.86 });
  const pins: Part[] = [];
  for (const ic of parts.ics) {
    const n = Math.max(4, Math.round(ic.w / 0.3));
    for (let i = 0; i < n; i++) {
      const tx = -ic.w * 0.38 + (i / (n - 1)) * ic.w * 0.76;
      const tz = -ic.d * 0.38 + (i / (n - 1)) * ic.d * 0.76;
      pins.push({ x: ic.x + tx, z: ic.z - ic.d * 0.46, r: 0, w: 0.09, d: 0.2 });
      pins.push({ x: ic.x + tx, z: ic.z + ic.d * 0.46, r: 0, w: 0.09, d: 0.2 });
      pins.push({ x: ic.x - ic.w * 0.46, z: ic.z + tz, r: 0, w: 0.2, d: 0.09 });
      pins.push({ x: ic.x + ic.w * 0.46, z: ic.z + tz, r: 0, w: 0.2, d: 0.09 });
    }
  }
  instanced(unit, tin, pins, { h: 0.05 });

  // LEDs, bright enough to bloom.
  const ledColors = [0x35e0ff, 0xff3dbb, 0x4d8dff];
  const leds = instanced(
    unit,
    new MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveIntensity: 16, toneMapped: false }),
    parts.leds,
    { h: 0.2 },
  );
  parts.leds.forEach((_, i) => leds.setColorAt(i, new Color(ledColors[i % ledColors.length]!)));

  // ---------- socket ----------
  // Black plastic body with a cavity for the substrate, a steel retention frame and a lever.
  const sh = SOCKET_TOP - BOARD_Y;
  const sy = BOARD_Y + sh / 2;
  const scx = (SOCKET.x0 + SOCKET.x1) / 2;
  const sw = SOCKET.x1 - SOCKET.x0;
  const sd = SOCKET.z1 - SOCKET.z0;
  const wall = SUBSTRATE.x0 - SOCKET.x0 - 0.1;
  box(sw, sh, wall, plastic, scx, sy, SOCKET.z0 + wall / 2);
  box(sw, sh, wall, plastic, scx, sy, SOCKET.z1 - wall / 2);
  box(wall, sh, sd - wall * 2, plastic, SOCKET.x0 + wall / 2, sy, 0);
  box(wall, sh, sd - wall * 2, plastic, SOCKET.x1 - wall / 2, sy, 0);
  box(sw - wall * 2, 0.1, sd - wall * 2, plastic, scx, SUB_TOP - SUB_THICK - 0.05, 0);
  for (const z of [-4, 4]) box(0.5, 0.25, 0.6, plasticGrey, SOCKET.x0 + wall / 2, SOCKET_TOP + 0.1, z);

  const fw = 0.9;
  const fh = 0.22;
  const fy = BOARD_Y + fh / 2;
  const F = { x0: SOCKET.x0 - fw, x1: SOCKET.x1 + fw, z0: SOCKET.z0 - fw, z1: SOCKET.z1 + fw };
  box(F.x1 - F.x0, fh, fw, steel, scx, fy, F.z0 + fw / 2);
  box(F.x1 - F.x0, fh, fw, steel, scx, fy, F.z1 - fw / 2);
  box(fw, fh, sd, steel, F.x0 + fw / 2, fy, 0);
  box(fw, fh, sd, steel, F.x1 - fw / 2, fy, 0);
  const screw = new CylinderGeometry(0.32, 0.32, 0.18, 20);
  for (const [x, z] of [
    [F.x0 + 0.45, F.z0 + 0.45],
    [F.x1 - 0.45, F.z0 + 0.45],
    [F.x0 + 0.45, F.z1 - 0.45],
    [F.x1 - 0.45, F.z1 - 0.45],
  ] as const) {
    const m = new Mesh(screw, darkMetal);
    m.position.set(x, BOARD_Y + fh + 0.09, z);
    group.add(m);
  }

  const leverX = F.x1 + 0.35;
  const rod = new Mesh(new CylinderGeometry(0.16, 0.16, F.z1 - F.z0, 16), steel);
  rod.rotation.x = Math.PI / 2;
  rod.position.set(leverX, BOARD_Y + 0.3, 0);
  group.add(rod);
  const bend = new Mesh(new TorusGeometry(0.6, 0.16, 12, 16, Math.PI / 2), steel);
  bend.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  bend.position.set(leverX + 0.6, BOARD_Y + 0.3, F.z1);
  group.add(bend);
  const handle = new Mesh(new CylinderGeometry(0.16, 0.16, 2.2, 16), steel);
  handle.rotation.z = Math.PI / 2;
  handle.position.set(leverX + 1.7, BOARD_Y + 0.3, F.z1 + 0.6);
  group.add(handle);
  box(0.6, 0.5, 1.2, steel, leverX, BOARD_Y + 0.25, F.z0 + 0.3);

  // ---------- VRM: chokes, power stages under finned heatsinks, solid capacitors ----------
  const chokes: Part[] = [];
  for (let x = -9; x <= 12; x += 3) chokes.push({ x, z: -16, r: 0, w: 2.2, d: 2.2 });
  for (let z = -10; z <= 8; z += 3) chokes.push({ x: -16, z, r: 0, w: 2.2, d: 2.2 });
  const chokeMat = new MeshStandardMaterial({ color: 0xffffff, map: markTexture(['R22'], '#3c4047'), roughness: 0.42, metalness: 0.65 });
  instanced(new RoundedBoxGeometry(1, 1, 1, 3, 0.08), chokeMat, chokes, { h: 1.7 });

  const fins: Part[] = [];
  for (let i = 0; i < 24; i++) fins.push({ x: -11.5 + i, z: -20, r: 0, w: 0.35, d: 5 });
  for (let i = 0; i < 22; i++) fins.push({ x: -20, z: -11.5 + i, r: 0, w: 5, d: 0.35 });
  instanced(unit, darkMetal, fins, { h: 2.4, dy: 0.6 });
  box(24.4, 0.6, 5.4, darkMetal, 0, BOARD_Y + 0.3, -20);
  box(5.4, 0.6, 22.4, darkMetal, -20, BOARD_Y + 0.3, -1);

  const caps: Part[] = [];
  for (let x = -8; x <= 11; x += 1.5) caps.push({ x, z: -12.7, r: 0, w: 1, d: 1 });
  for (let z = -9; z <= 8; z += 1.5) caps.push({ x: -13, z, r: 0, w: 1, d: 1 });
  for (let i = 0; i < 10; i++) caps.push({ x: 31 + (i % 5) * 1.5, z: -16 + Math.floor(i / 5) * 1.6, r: 0, w: 1, d: 1 });
  for (let i = 0; i < 6; i++) caps.push({ x: 9 + i * 1.5, z: 16.6, r: 0, w: 1, d: 1 });
  // Solid capacitors: aluminium can with a scored vent on top and a printed sleeve at the base.
  const can = new CylinderGeometry(0.5, 0.5, 1, 32);
  instanced(can, alu, caps, { h: 1.25 });
  const capTop = new CylinderGeometry(0.47, 0.47, 1, 32);
  instanced(capTop, new MeshStandardMaterial({ color: 0xffffff, map: ventTexture(), roughness: 0.3, metalness: 1 }), caps, { h: 0.02, dy: 1.25 });
  instanced(
    new CylinderGeometry(0.5, 0.5, 1, 32, 1, true),
    new MeshStandardMaterial({ color: 0xffffff, map: sleeveTexture(), roughness: 0.45 }),
    caps,
    { h: 0.55, sx: 1.04, sz: 1.04 },
  );
  // Rubber seal ring at the bottom.
  instanced(can, plastic, caps, { h: 0.08, sx: 1.06, sz: 1.06 });

  // ---------- memory slots ----------
  const dimmLen = DIMM_Z[1] - DIMM_Z[0];
  const dimmCz = (DIMM_Z[0] + DIMM_Z[1]) / 2;
  const slotGap = new MeshStandardMaterial({ color: 0x050505 });
  DIMM_X.forEach((x, i) => {
    box(0.8, 1.1, dimmLen, i % 2 ? plasticGrey : plastic, x, BOARD_Y + 0.55, dimmCz);
    box(0.25, 0.05, dimmLen - 1, slotGap, x, BOARD_Y + 1.11, dimmCz);
    box(1.0, 1.5, 0.9, plasticGrey, x, BOARD_Y + 0.75, DIMM_Z[0] - 0.3);
    box(1.0, 1.5, 0.9, plasticGrey, x, BOARD_Y + 0.75, DIMM_Z[1] + 0.3);
  });

  // ---------- slots, connectors, I/O ----------
  box(36.4, 1.2, 1.2, steel, -12, BOARD_Y + 0.6, PCIE_Z);
  box(35.6, 0.1, 0.3, plastic, -12, BOARD_Y + 1.21, PCIE_Z);
  // M.2 drive with its controller and flash chips.
  box(9.6, 0.08, 2.6, new MeshStandardMaterial({ color: 0x0c0f14, roughness: 0.5 }), -25.5, BOARD_Y + 0.3, 16.5);
  box(1, 0.5, 2.8, plastic, -30.3, BOARD_Y + 0.25, 16.5);
  const nand = new MeshStandardMaterial({ color: 0xffffff, map: markTexture(['NAND', '1TB']), roughness: 0.45 });
  for (const x of [-27.6, -24.8]) box(2.2, 0.16, 1.8, nand, x, BOARD_Y + 0.42, 16.5);
  box(1.4, 0.16, 1.4, icMat, -22.4, BOARD_Y + 0.42, 16.5);
  // Power connectors.
  box(2.4, 1.8, 12, plastic, 35, BOARD_Y + 0.9, -4);
  for (let i = 0; i < 12; i++) box(1.8, 0.02, 0.5, slotGap, 35, BOARD_Y + 1.81, -9.4 + i * 0.98);
  box(5, 1.6, 2.4, plastic, -26, BOARD_Y + 0.8, -26);
  // Chipset under a low finned heatsink.
  box(5.5, 0.4, 5.5, darkMetal, 22, BOARD_Y + 0.2, 22);
  for (let i = 0; i < 9; i++) box(5.5, 0.5, 0.25, darkMetal, 22, BOARD_Y + 0.65, 19.6 + i * 0.6);
  // CMOS battery.
  const cell = new Mesh(new CylinderGeometry(1.5, 1.5, 0.35, 40), tin);
  cell.position.set(31, BOARD_Y + 0.2, 17);
  group.add(cell);
  // Rear I/O shroud along the left edge, with its own light strip.
  const shroud = new Mesh(new RoundedBoxGeometry(6.4, 3.2, 33, 3, 0.25), darkMetal);
  shroud.position.set(-32, BOARD_Y + 1.6, -5);
  group.add(shroud);
  box(0.1, 0.06, 30, neon, -28.78, BOARD_Y + 2.6, -5);
  // SATA ports and fan headers.
  for (let i = 0; i < 4; i++) box(2.6, 1.1, 0.9, plasticGrey, 45, BOARD_Y + 0.55, 8 + i * 3.6);
  const header = new MeshStandardMaterial({ color: 0xd9d4c6, roughness: 0.6 });
  for (const [x, z] of [
    [-12, -26],
    [8, -27.5],
    [43, -14],
    [41, 26],
  ] as const) {
    box(1.4, 0.8, 0.6, header, x, BOARD_Y + 0.4, z);
    for (let k = 0; k < 4; k++) box(0.08, 0.5, 0.08, tin, x - 0.45 + k * 0.3, BOARD_Y + 0.9, z);
  }
  // Crystal oscillator.
  const xtal = new Mesh(new RoundedBoxGeometry(1.6, 0.4, 0.7, 3, 0.18), tin);
  xtal.position.set(16, BOARD_Y + 0.2, 26);
  group.add(xtal);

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

  const ribbon = (width: number, glow: number, lift: number) => {
    const verts = PULSES * (SEG + 1) * 2;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(verts * 3), 3));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(verts * 3), 3));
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
  const core = ribbon(0.13, 9, 0.06);
  const spill = ribbon(0.6, 0.35, 0.055);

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
            const f = fall * r.glow * alive;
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
