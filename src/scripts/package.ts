import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  BackSide,
  FrontSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { S, chipCapacitor } from './components';
import { Model, Prints, modelMaterial, placed } from './model';

// Package around the die, in millimetres. The die occupies x, z in [-5, 5] with its top at y = 0.
// Everything here is built from primitives and canvas textures: no image files to download.

export const SUB_TOP = -0.3;
export const SUB_THICK = 0.45;

/** Outer edge of the lid (flange included), centred slightly to the right to make room for memory. */
const LID = { x0: -7.1, x1: 9.1, z0: -7.1, z1: 7.1 };
const LID_W = LID.x1 - LID.x0;
const LID_D = LID.z1 - LID.z0;
const LID_CX = (LID.x0 + LID.x1) / 2;
const LID_CZ = (LID.z0 + LID.z1) / 2;
/** Height of the top plate above the substrate. */
const LID_H = 1.1;
const FLANGE = 0.55;
/** Width of the sloped shoulder between the flange and the top plate. */
const RAMP = 1.3;
const CORNER = 2.3;

/** Substrate outline, also used by the socket on the board. */
export const SUBSTRATE = { x0: LID.x0 - 1.1, x1: LID.x1 + 1.1, z0: LID.z0 - 1.1, z1: LID.z1 + 1.1 };

export interface Package {
  group: Group;
  /** 0 = closed, 1 = lid peeled off and carried away. */
  setLid(p: number): void;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Distance from (x, z) to the lid outline, positive inside. The outline is a rounded rectangle. */
function inside(x: number, z: number) {
  const hx = LID_W / 2 - CORNER;
  const hz = LID_D / 2 - CORNER;
  const qx = Math.abs(x - LID_CX) - hx;
  const qz = Math.abs(z - LID_CZ) - hz;
  const out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
  return CORNER - out;
}

/** Lid height above the substrate: a thin rim, the flange, then a soft shoulder up to the top plate. */
function lidHeight(d: number) {
  if (d <= 0) return 0.02;
  if (d < 0.08) return 0.02 + (d / 0.08) * 0.1;
  const shoulder = smooth(FLANGE, FLANGE + RAMP, d);
  return 0.12 + shoulder * (LID_H - 0.12);
}

/** Brushed nickel finish; the laser marking is only on the outer side. */
function lidTexture(marked: boolean) {
  const W = 2048;
  const H = Math.round((W * LID_D) / LID_W);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  // Nickel-plated copper: bright, neutral silver with a faint warm tint.
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#d2d5da');
  g.addColorStop(0.5, '#bfc3c9');
  g.addColorStop(1, '#d8dadd');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Fine brushed finish.
  for (let i = 0; i < 2600; i++) {
    const y = Math.random() * H;
    const shade = 200 + Math.random() * 50;
    ctx.strokeStyle = `rgba(${shade}, ${shade + 2}, ${shade + 6}, ${0.05 + Math.random() * 0.08})`;
    ctx.lineWidth = 1 + Math.random() * 1.5;
    const x = Math.random() * W;
    ctx.beginPath();
    ctx.moveTo(x - 400, y);
    ctx.lineTo(x + 400, y);
    ctx.stroke();
  }

  if (!marked) return finish(c);

  // Laser marking, on the front half of the top plate.
  const px = W / LID_W;
  const left = (FLANGE + RAMP + 0.8) * px;
  ctx.fillStyle = 'rgba(52, 55, 62, 0.85)';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 ${0.95 * px}px "JetBrains Mono Variable", ui-monospace, monospace`;
  ctx.fillText('SOC-01', left, H * 0.62);
  ctx.font = `500 ${0.45 * px}px "JetBrains Mono Variable", ui-monospace, monospace`;
  ctx.fillText('alexelcodes', left + 0.04 * px, H * 0.62 + 0.8 * px);
  ctx.font = `500 ${0.32 * px}px "JetBrains Mono Variable", ui-monospace, monospace`;
  ctx.fillText('RV32I · N3 · 2612A', left + 0.04 * px, H * 0.62 + 1.35 * px);

  // Pin 1 triangle in the back-left corner of the top plate.
  const t = (FLANGE + RAMP + 0.5) * px;
  ctx.beginPath();
  ctx.moveTo(t, t);
  ctx.lineTo(t + 0.7 * px, t);
  ctx.lineTo(t, t + 0.7 * px);
  ctx.closePath();
  ctx.fill();

  return finish(c);
}

/** Green solder mask with the tracks that fan out from the die, and the ring of glue the lid sat on. */
function substrateTexture() {
  const W = 2048;
  const px = W / (SUBSTRATE.x1 - SUBSTRATE.x0);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Math.round((SUBSTRATE.z1 - SUBSTRATE.z0) * px);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#12291f';
  ctx.fillRect(0, 0, W, c.height);
  // From here on everything is drawn in millimetres, with the die centre as the origin.
  ctx.scale(px, px);
  ctx.translate(-SUBSTRATE.x0, -SUBSTRATE.z0);
  let seed = 23;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  ctx.lineJoin = 'round';
  const line = (pts: [number, number][], width: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
    ctx.stroke();
  };
  const via = (x: number, z: number, r: number) => {
    ctx.fillStyle = '#2f5a40';
    ctx.beginPath();
    ctx.arc(x, z, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0a1812';
    ctx.beginPath();
    ctx.arc(x, z, r * 0.45, 0, Math.PI * 2);
    ctx.fill();
  };
  // Every side of the die: straight out, a 45 degree spread, then on to the edge.
  const reach = { x: [SUBSTRATE.x0 + 0.3, SUBSTRATE.x1 - 0.3], z: [SUBSTRATE.z0 + 0.3, SUBSTRATE.z1 - 0.3] } as const;
  for (const axis of ['x', 'z'] as const)
    for (const side of [0, 1]) {
      const dir = side ? 1 : -1;
      const edge = reach[axis][side]!;
      for (let k = -34; k <= 34; k++) {
        const a = k * 0.14;
        const spread = k * 0.045;
        const start = 4.8;
        const turn = 5.35 + (34 - Math.abs(k)) * 0.018;
        const stop = Math.abs(edge) - rand() * 1.6;
        const pts: [number, number][] = [
          [dir * start, a],
          [dir * turn, a],
          [dir * (turn + Math.abs(spread)), a + spread],
          [dir * stop, a + spread],
        ];
        const path = axis === 'x' ? pts : pts.map(([u, v]) => [v, u] as [number, number]);
        line(path, k % 6 ? 0.045 : 0.11, k % 6 ? '#1a3b2b' : '#1f4431');
        const [ex, ez] = path[3]!;
        via(ex, ez, 0.07);
      }
    }
  for (let i = 0; i < 900; i++) {
    const x = SUBSTRATE.x0 + 0.3 + rand() * (SUBSTRATE.x1 - SUBSTRATE.x0 - 0.6);
    const z = SUBSTRATE.z0 + 0.3 + rand() * (SUBSTRATE.z1 - SUBSTRATE.z0 - 0.6);
    if (Math.max(Math.abs(x), Math.abs(z)) > 5.4) via(Math.round(x * 5) / 5, Math.round(z * 5) / 5, 0.05);
  }

  // Sealant left where the flange was glued down, with a gap for air on two sides.
  const o = FLANGE / 2;
  ctx.strokeStyle = 'rgba(17, 20, 22, 0.94)';
  ctx.lineWidth = FLANGE * 0.72;
  ctx.lineCap = 'round';
  ctx.save();
  ctx.beginPath();
  ctx.rect(SUBSTRATE.x0, SUBSTRATE.z0, 40, 40);
  for (const x of [LID.x0, LID.x1]) ctx.rect(x - 0.6, -0.5, 1.2, 1);
  ctx.clip('evenodd');
  ctx.beginPath();
  ctx.roundRect(LID.x0 + o, LID.z0 + o, LID_W - o * 2, LID_D - o * 2, CORNER - o);
  ctx.stroke();
  ctx.restore();

  // Print in the corners: name, a pin 1 mark and a small data matrix.
  ctx.fillStyle = 'rgba(222, 230, 224, 0.75)';
  ctx.font = '600 0.3px "JetBrains Mono Variable", ui-monospace, monospace';
  ctx.fillText('SOC-01 REV B', SUBSTRATE.x0 + 0.35, SUBSTRATE.z1 - 0.78);
  ctx.beginPath();
  ctx.moveTo(SUBSTRATE.x0 + 0.2, SUBSTRATE.z0 + 0.75);
  ctx.lineTo(SUBSTRATE.x0 + 0.65, SUBSTRATE.z0 + 0.75);
  ctx.lineTo(SUBSTRATE.x0 + 0.2, SUBSTRATE.z0 + 1.2);
  ctx.fill();
  for (let i = 0; i < 12; i++)
    for (let j = 0; j < 12; j++) if (i === 0 || j === 11 || rand() > 0.5) ctx.fillRect(SUBSTRATE.x1 - 0.95 + i * 0.055, SUBSTRATE.z1 - 1.6 + j * 0.055, 0.055, 0.055);

  return finish(c);
}

function finish(c: HTMLCanvasElement) {
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * The lid is one thin metal sheet stored as a grid. Grid points near the corners are pulled onto
 * the rounded outline, so the shoulders curve around the corners instead of meeting at a seam.
 */
function lidGeometry() {
  const nx = 150;
  const nz = Math.round((nx * LID_D) / LID_W);
  const count = (nx + 1) * (nz + 1);
  const base = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const normal = new Vector3();
  const height = (x: number, z: number) => lidHeight(inside(x, z));
  const ease = (v: number) => 0.5 - 0.5 * Math.cos(Math.PI * v);
  let k = 0;
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      // Denser rows near the edges, where the shoulder bends.
      const fu = 0.35 * (i / nx) + 0.65 * ease(i / nx);
      const fv = 0.35 * (j / nz) + 0.65 * ease(j / nz);
      let x = LID.x0 + fu * LID_W;
      let z = LID.z0 + fv * LID_D;

      // Square corner cells are mapped onto a quarter disc.
      const cx = Math.min(Math.max(x, LID.x0 + CORNER), LID.x1 - CORNER);
      const cz = Math.min(Math.max(z, LID.z0 + CORNER), LID.z1 - CORNER);
      const dx = x - cx;
      const dz = z - cz;
      if (dx !== 0 && dz !== 0) {
        const s = Math.max(Math.abs(dx), Math.abs(dz)) / Math.hypot(dx, dz);
        x = cx + dx * s;
        z = cz + dz * s;
      }
      base[k * 3] = x;
      base[k * 3 + 1] = SUB_TOP + height(x, z);
      base[k * 3 + 2] = z;
      // The slope comes from the shape itself. Averaging the triangles instead leaves small specks
      // where the corner cells change direction.
      const e = 0.04;
      normal
        .set(height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e))
        .normalize()
        .toArray(normals, k * 3);
      uv[k * 2] = (x - LID.x0) / LID_W;
      uv[k * 2 + 1] = 1 - (z - LID.z0) / LID_D;
      k++;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(base, 3));
  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setAttribute('uv', new BufferAttribute(uv, 2));
  geo.setIndex(index);
  return geo;
}

export function createPackage(): Package {
  const group = new Group();
  const { x0: sx0, x1: sx1, z0: sz0, z1: sz1 } = SUBSTRATE;

  // ---------- substrate ----------
  const substrate = new Mesh(
    new RoundedBoxGeometry(sx1 - sx0, SUB_THICK, sz1 - sz0, 4, 0.12),
    new MeshStandardMaterial({ color: 0x12291f, roughness: 0.5, metalness: 0.15 }),
  );
  substrate.position.set((sx0 + sx1) / 2, SUB_TOP - SUB_THICK / 2, (sz0 + sz1) / 2);
  substrate.renderOrder = 1;
  group.add(substrate);

  // Gold test pads along the substrate edge.
  const mtx = new Matrix4();
  const goldMat = new MeshStandardMaterial({ color: 0xd4a85a, roughness: 0.3, metalness: 1 });
  const padCount = Math.floor((sx1 - sx0 - 1) / 0.45);
  const pads = new InstancedMesh(new BoxGeometry(0.22, 0.02, 0.4), goldMat, padCount * 2);
  for (let i = 0; i < padCount; i++) {
    const x = sx0 + 0.5 + i * 0.45;
    pads.setMatrixAt(i * 2, mtx.makeTranslation(x, SUB_TOP + 0.01, sz0 + 0.4));
    pads.setMatrixAt(i * 2 + 1, mtx.makeTranslation(x, SUB_TOP + 0.01, sz1 - 0.4));
  }
  group.add(pads);

  // Printed circuit on top of the substrate.
  const face = new Mesh(
    new PlaneGeometry(sx1 - sx0 - 0.16, sz1 - sz0 - 0.16),
    new MeshStandardMaterial({ map: substrateTexture(), roughness: 0.42, metalness: 0.15, envMapIntensity: 0.6 }),
  );
  face.rotation.x = -Math.PI / 2;
  // Drawn after the parts standing on it, so the pixels they cover are skipped.
  face.renderOrder = 1;
  face.position.set((sx0 + sx1) / 2, SUB_TOP + 0.004, (sz0 + sz1) / 2);
  group.add(face);

  // ---------- memory packages and the epoxy that holds the die ----------
  const fine = window.innerWidth >= 760;
  const material = modelMaterial();
  const fixed = new Model();
  const prints = new Prints(512, 256);
  const marking = prints.text(['LP5X-9600', '16 GB', '2612 A7'], { w: 250, h: 170, size: 38, color: 'rgba(150, 156, 166, 0.42)' });
  for (const z of [-2.45, 2.45]) {
    // Thin green carrier with solder balls under it, black moulded top.
    fixed.box(6.75, SUB_TOP + 0.05, z, 2.3, 0.1, 4.3, S.green, 0.01);
    for (let i = 0; i < 18; i++) for (const x of [-1.08, 1.08]) fixed.box(6.75 + x, SUB_TOP, z - 2.04 + i * 0.24, 0.1, 0.06, 0.12, S.solder);
    fixed.box(6.75, SUB_TOP + 0.15, z, 2.2, 0.4, 4.2, S.epoxy, 0.05, 0.02);
    fixed.turned(5.95, SUB_TOP + 0.551, z + 1.8, 16, [[0.1, 0, S.void], [0, 0, S.void]], 1);
    prints.place(marking, 6.8, SUB_TOP + 0.553, z, 2.5, Math.PI / 2);
  }
  fixed.box(0, SUB_TOP, 0, 10.8, 0.2, 10.8, S.underfill, 0, 0.37, 1);
  const solid = new Mesh(fixed.build(), material);
  group.add(solid, prints.build(fine ? 8 : 2));

  // ---------- capacitors around the die ----------
  const row = (model: Model, list: [number, number, number][]) => {
    const mesh = new InstancedMesh(model.build(), material, list.length);
    list.forEach(([x, z, r], i) => mesh.setMatrixAt(i, placed(mtx, x, SUB_TOP, z, r)));
    group.add(mesh);
  };
  const caps: [number, number, number][] = [];
  for (let x = -4.6; x <= 7.3; x += 0.62) caps.push([x, -5.8, 0], [x, 5.8, 0]);
  for (let z = -4.6; z <= 4.6; z += 0.62) caps.push([-5.8, z, 1]);
  row(chipCapacitor(0.42, 0.2, 0.24, 0.02), caps);
  const small: [number, number, number][] = [];
  for (let x = -4.7; x <= 6.1; x += 0.36) if (Math.round(x * 100) % 7) small.push([x, -6.22, 1], [x, 6.22, 1]);
  for (let z = -4.7; z <= 4.7; z += 0.36) small.push([-6.22, z, 0]);
  row(chipCapacitor(0.24, 0.11, 0.13, 0.011), small);

  // ---------- lid (integrated heat spreader) ----------
  // Both sides are the same nickel-plated metal; the marking is only printed on the outside.
  const metal = { color: 0xffffff, metalness: 1, roughness: 0.34, envMapIntensity: 0.9 };
  const lidMat = new MeshStandardMaterial({ ...metal, map: lidTexture(true), side: FrontSide });
  const backMat = new MeshStandardMaterial({ ...metal, map: lidTexture(false), side: BackSide });
  const geo = lidGeometry();
  const lidHolder = new Group();
  const depthMat = new MeshDepthMaterial();
  const sheets = [lidMat, backMat].map((mat) => new Mesh(geo, mat));
  for (const sheet of sheets) {
    sheet.customDepthMaterial = depthMat;
    // The bend happens on the GPU, so the stored bounds only fit the closed lid.
    sheet.frustumCulled = false;
  }
  lidHolder.add(...sheets);
  group.add(lidHolder);

  // The sheet is peeled back from the front-right corner, like the lid of a tin can.
  // The flat sheet bends over a soft fold of radius BEND that travels across the lid; past
  // maxAngle the peeled part stays straight. The stamped relief (shoulders, flange) is carried
  // along the bent surface's normal, so the shape bends as a whole instead of crumpling.
  const ax = -Math.SQRT1_2;
  const az = -Math.SQRT1_2;
  const U_MAX = (LID.x0 - LID.x1) * ax + (LID.z0 - LID.z1) * az;
  const BEND = 3.2;
  const fold = { foldFront: { value: 0 }, foldAngle: { value: 0 } };
  const f = (v: number) => v.toFixed(6);

  // The vertex shader bends the sheet: the grid is uploaded once, and a scroll step only changes
  // the two numbers above. Rebuilding the grid on every step stalls phones.
  const bend = /* glsl */ `
    uniform float foldFront;
    uniform float foldAngle;

    void bendLid(inout vec3 p, inout vec3 n) {
      const vec2 a = vec2(${f(ax)}, ${f(az)});
      float u = dot(p.xz - vec2(${f(LID.x1)}, ${f(LID.z1)}), a);
      float l = foldFront - u;
      if (l <= 0.0) return;
      float arc = ${f(BEND)} * foldAngle;
      float theta = min(l / ${f(BEND)}, foldAngle);
      float rest = max(l - arc, 0.0);
      float sn = sin(theta);
      float cs = cos(theta);
      // Position of the sheet's base line in the (along a, up) plane, relative to the fold start.
      float s = ${f(BEND)} * sn + rest * cs;
      float h = ${f(BEND)} * (1.0 - cs) + rest * sn;
      // Relief offset along the bent normal (sin, cos).
      float relief = p.y - (${f(SUB_TOP)});
      p.xz += a * (foldFront - s + relief * sn - u);
      p.y = ${f(SUB_TOP)} + h + relief * cs;
      // The normal turns with the sheet. Inside the fold the relief is also squeezed along the
      // bend, which makes its slopes steeper.
      float na = dot(n.xz, a);
      float steep = na / (l < arc ? 1.0 - relief / ${f(BEND)} : 1.0);
      n.xz += a * (steep * cs + n.y * sn - na);
      n.y = n.y * cs - steep * sn;
      n = normalize(n);
    }
  `;
  const bendable = (mat: Material) => {
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, fold);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${bend}`)
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
          vec3 unbent = position;
          bendLid(unbent, objectNormal);`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 unusedNormal = vec3(0.0, 1.0, 0.0);
          bendLid(transformed, unusedNormal);`,
        );
    };
  };
  for (const mat of [lidMat, backMat, depthMat]) bendable(mat);

  let last = -1;

  return {
    group,
    setLid(p) {
      if (p === last) return;
      last = p;
      // The fold travels across the whole lid while the bend slowly opens up past vertical.
      const t = smooth(0, 0.7, p);
      fold.foldFront.value = t * (U_MAX + 2);
      fold.foldAngle.value = 0.2 + t * 1.9;
      // As the last of it comes free, the sheet drifts up and away to the left, out of view.
      const away = smooth(0.5, 1, p);
      lidHolder.position.set(-away * 12, away * 7, -away * 5);
      lidHolder.rotation.z = away * 0.25;
      lidHolder.visible = p < 0.999;
    },
  };
}
