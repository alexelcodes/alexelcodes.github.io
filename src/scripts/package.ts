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
  SRGBColorSpace,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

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
const CORNER = 1.9;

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
  const uv = new Float32Array(count * 2);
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
      base[k * 3 + 1] = SUB_TOP + lidHeight(inside(x, z));
      base[k * 3 + 2] = z;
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
  geo.setAttribute('uv', new BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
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

  // ---------- memory packages next to the die ----------
  const memMat = new MeshStandardMaterial({ color: 0x15161a, roughness: 0.45, metalness: 0.2 });
  for (const [z0, z1] of [
    [-4.6, -0.3],
    [0.3, 4.6],
  ] as const) {
    const m = new Mesh(new RoundedBoxGeometry(2.3, 0.55, z1 - z0, 3, 0.06), memMat);
    m.position.set(6.75, SUB_TOP + 0.275, (z0 + z1) / 2);
    group.add(m);
  }

  // ---------- SMD capacitors around the die ----------
  const capMat = new MeshStandardMaterial({ color: 0x8a6b4a, roughness: 0.6 });
  const caps: [number, number, number][] = [];
  for (let x = -4.6; x <= 7.9; x += 0.62) caps.push([x, -5.75, 0], [x, 5.75, 0]);
  for (let z = -4.6; z <= 4.6; z += 0.62) caps.push([-5.75, z, Math.PI / 2]);
  const capMesh = new InstancedMesh(new BoxGeometry(0.42, 0.2, 0.24), capMat, caps.length);
  const rot = new Matrix4();
  caps.forEach(([x, z, r], i) => {
    mtx.makeTranslation(x, SUB_TOP + 0.1, z).multiply(rot.makeRotationY(r));
    capMesh.setMatrixAt(i, mtx);
  });
  group.add(capMesh);

  // ---------- lid (integrated heat spreader) ----------
  // Both sides are the same nickel-plated metal; the marking is only printed on the outside.
  const metal = { color: 0xffffff, metalness: 1, roughness: 0.36, envMapIntensity: 0.8, transparent: true };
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
      // As the last of it comes free, the sheet drifts up and away to the left and fades out.
      const away = smooth(0.5, 1, p);
      lidHolder.position.set(-away * 12, away * 7, -away * 5);
      lidHolder.rotation.z = away * 0.25;
      lidMat.opacity = backMat.opacity = 1 - smooth(0.62, 0.97, p);
      lidHolder.visible = p < 0.999;
      // A fading sheet should not leave a solid shadow behind.
      lidHolder.traverse((o) => (o.castShadow = away < 0.3));
    },
  };
}
