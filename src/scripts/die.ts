import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CurvePath,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineCurve3,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Points,
  PointsMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Material,
} from 'three';
import { S } from './components';
import { Model, modelMaterial } from './model';
import { blocks, decor, dieOnly, DIE_SIZE, LAYER, UNITS_PER_MM, type DieBlock, type Rect } from '../data/die';

// World units are millimetres. The die is centred on the origin and lies in the XZ plane,
// die "y" maps to world +z (towards the viewer), height goes up along +y.
export const MM = 1 / UNITS_PER_MM;
/** Width of the bright cut along the upper edges of the parts on a block. */
const EDGE = 0.012;
const HALF = (DIE_SIZE * MM) / 2;
/** Vertical exaggeration, so the blocks read as 3D structures. */
export const LIFT = 1.3 * MM;

export const wx = (x: number) => x * MM - HALF;
export const wz = (y: number) => y * MM - HALF;

export interface Die {
  group: Group;
  setActive(id: string | null): void;
  tick(t: number): void;
}

/** Deterministic pseudo-random numbers, so the die looks the same on every visit. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

// ---------- labels ----------

/** All text labels, so their strength can follow the screen size and the section text. */
export const labelSprites: Sprite[] = [];

/** Text label rendered into a sprite, sized in millimetres. */
function label(text: string, opts: { size?: number; color?: string; weight?: number } = {}) {
  const { size = 0.16, color = '#9fb5ad', weight = 500 } = opts;
  const px = 64;
  const font = `${weight} ${px}px "JetBrains Mono Variable", ui-monospace, monospace`;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 8;
  canvas.width = w;
  canvas.height = px + 16;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 4, canvas.height / 2);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.85, toneMapped: false });
  const sprite = new Sprite(mat);
  labelSprites.push(sprite);
  sprite.scale.set((size * canvas.width) / canvas.height, size, 1);
  return sprite;
}

// ---------- surface patterns ----------
// What the blocks are covered with, as seen under a microscope. Each pattern is a small tile that
// repeats, so the surface stays sharp up close without large textures.

type Pattern = 'logic' | 'sram' | 'caps' | 'fill';
const TILE = 512;
/** Width of one tile on the die, in millimetres. */
const TILE_MM: Record<Pattern, number> = { logic: 0.9, sram: 0.6, caps: 0.5, fill: 1.6 };

/**
 * Cross-section of the wiring, seen on the walls of the blocks: metal layers in the colours of a
 * layout editor, thin and dense at the bottom, thick at the top, joined by vias.
 */
function stackTexture(anisotropy: number) {
  const [w, h] = [512, 256];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#10131b';
  ctx.fillRect(0, 0, w, h);
  const rand = rng(31);
  // [height from the bottom, thickness, colour], in pixels.
  const layers: [number, number, string][] = [
    [26, 7, LAYER.m1],
    [44, 7, LAYER.m2],
    [62, 8, LAYER.m3],
    [82, 9, LAYER.m4],
    [105, 11, LAYER.m5],
    [134, 15, LAYER.m3],
    [168, 20, LAYER.copper],
    [210, 28, LAYER.copper],
  ];
  // Transistors at the very bottom.
  ctx.fillStyle = '#4a5468';
  for (let x = 0; x < w; x += 8) ctx.fillRect(x + 1, h - 18, 4, 10);
  layers.forEach(([y, t, color], i) => {
    ctx.fillStyle = 'rgba(150, 170, 210, 0.07)';
    ctx.fillRect(0, h - y - t - 3, w, 1);
    ctx.fillStyle = color;
    const unit = 10 + i * 7;
    for (let x = 0; x < w; ) {
      const len = Math.min(unit * (1 + Math.floor(rand() * 5)), w - x);
      ctx.globalAlpha = 0.5 + rand() * 0.4;
      ctx.fillRect(x, h - y - t, len - unit * 0.35, t);
      // Via down to the layer below.
      const below = i ? layers[i - 1]! : [8, 10];
      if (rand() > 0.3) ctx.fillRect(x + unit * 0.15, h - y, unit * 0.22, y - (below[0] as number) - (below[1] as number));
      x += len;
    }
  });
  ctx.globalAlpha = 1;
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

/** Soft darkness on the silicon around the blocks, where they stand in their own light. */
function groundShade(rects: Rect[]) {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const k = size / DIE_SIZE;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.95)';
  ctx.shadowBlur = 11;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
  for (const r of rects) ctx.fillRect(r.x * k, r.y * k, r.w * k, r.h * k);
  const mesh = new Mesh(
    new PlaneGeometry(HALF * 2, HALF * 2),
    new MeshBasicMaterial({ map: new CanvasTexture(c), transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.004;
  mesh.renderOrder = -2;
  return mesh;
}

function patternTile(kind: Pattern, anisotropy: number) {
  const c = document.createElement('canvas');
  c.width = c.height = TILE;
  const ctx = c.getContext('2d')!;
  const rand = rng(kind.length * 97 + 5);
  const grey = (v: number) => `rgb(${v | 0}, ${(v * 1.01) | 0}, ${(v * 1.05) | 0})`;
  const fill = (v: number, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = grey(v);
    ctx.fillRect(x, y, w, h);
  };

  if (kind === 'logic') {
    // Rows of standard cells between power rails, with wiring on top.
    fill(70, 0, 0, TILE, TILE);
    for (let y = 0; y < TILE; y += 16) {
      let x = 0;
      while (x < TILE) {
        const w = 4 + Math.floor(rand() * rand() * 26);
        fill(95 + rand() * 105, x, y + 3, Math.min(w, TILE - x) - 1, 11);
        x += w;
      }
      fill(205, 0, y, TILE, 2);
    }
    for (let i = 0; i < 90; i++) {
      const len = 30 + rand() * 170;
      const at = Math.floor(rand() * 64) * 8;
      const from = rand() * (TILE - len);
      if (rand() > 0.35) fill(215 + rand() * 40, at, from, 2, len);
      else fill(215 + rand() * 40, from, at + 5, len, 2);
    }
  } else if (kind === 'sram') {
    // Bit cells in a perfect grid, split by word-line straps.
    fill(84, 0, 0, TILE, TILE);
    for (let y = 0; y < TILE; y += 8)
      for (let x = 0; x < TILE; x += 8) fill((x + y) % 16 ? 158 : 190, x + 1, y + 1, 6, 5);
    for (let v = 0; v < TILE; v += 128) {
      fill(48, v, 0, 7, TILE);
      fill(226, v + 8, 0, 2, TILE);
      fill(60, 0, v, TILE, 5);
    }
  } else if (kind === 'caps') {
    // Unit capacitors: square plates with a contact in the middle.
    fill(70, 0, 0, TILE, TILE);
    for (let y = 0; y < TILE; y += 64)
      for (let x = 0; x < TILE; x += 64) {
        fill(196, x + 5, y + 5, 54, 54);
        fill(150, x + 11, y + 11, 42, 42);
        fill(238, x + 27, y + 27, 10, 10);
        fill(205, x + 30, y, 4, 8);
      }
  } else {
    // Open silicon between the blocks: dummy metal squares and a few long wires.
    fill(46, 0, 0, TILE, TILE);
    for (let y = 0; y < TILE; y += 16) for (let x = 0; x < TILE; x += 16) fill(70 + rand() * 34, x + 4, y + 4, 8, 8);
    for (let i = 0; i < 26; i++) {
      const at = Math.floor(rand() * 32) * 16 + 13;
      if (rand() > 0.5) fill(150 + rand() * 50, 0, at, TILE, 2);
      else fill(150 + rand() * 50, at, 0, 2, TILE);
    }
  }

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

// ---------- geometry ----------

/** Collects solid boxes standing on the die and turns them into a single draw call. */
class Solids {
  private pos: number[] = [];
  private nor: number[] = [];
  private uvs: number[] = [];
  private col: number[] = [];
  private index: number[] = [];

  /** tile is the size of one pattern repeat, so the surface keeps its scale on every box. */
  constructor(private tile = 1) {}

  private face(p: number[][], n: number[], uv: number[][], c: Color, shade: number | number[]) {
    const at = this.pos.length / 3;
    p.forEach((v, i) => {
      this.pos.push(v[0]!, v[1]!, v[2]!);
      this.nor.push(n[0]!, n[1]!, n[2]!);
      this.uvs.push(uv[i]![0]! / this.tile, uv[i]![1]! / this.tile);
      const k = typeof shade === 'number' ? shade : shade[i]!;
      this.col.push(c.r * k, c.g * k, c.b * k);
    });
    this.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }


  /** Flat rectangle facing up. */
  private lid(x0: number, z0: number, x1: number, z1: number, y: number, c: Color) {
    const top = [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]];
    this.face(top, [0, 1, 0], top.map((v) => [v[0]!, -v[2]!]), c, 1);
  }

  /** Four walls. They are darker towards the foot, where less light gets in. */
  private walls(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: Color, layered: boolean) {
    const side = (ax: number, az: number, bx: number, bz: number, n: number[]) => {
      const len = Math.hypot(bx - ax, bz - az);
      const [v0, v1] = layered ? [0, this.tile] : [y0, y1];
      const p = [[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]];
      this.face(p, n, [[0, v0], [len, v0], [len, v1], [0, v1]], c, [0.3, 0.3, 0.8, 0.8]);
    };
    side(x0, z1, x1, z1, [0, 0, 1]);
    side(x1, z1, x1, z0, [1, 0, 0]);
    side(x1, z0, x0, z0, [0, 0, -1]);
    side(x0, z0, x0, z1, [-1, 0, 0]);
  }

  /**
   * Box from a die-unit rectangle, standing on height base. A bevel cuts the upper edges at 45
   * degrees: they catch the light and make the box look etched instead of drawn.
   */
  die(r: Rect, h: number, base: number, c: Color, bevel = 0) {
    const [x0, x1, z0, z1] = [wx(r.x), wx(r.x + r.w), wz(r.y), wz(r.y + r.h)];
    const y = base + h;
    const b = Math.min(bevel, h * 0.6, (x1 - x0) * 0.25, (z1 - z0) * 0.25);
    this.lid(x0 + b, z0 + b, x1 - b, z1 - b, y, c);
    this.walls(x0, base, z0, x1, y - b, z1, c, false);
    if (!b) return this;
    const edge = (p: number[][], n: number[]) => this.face(p, n, p.map((v) => [v[0]!, -v[2]!]), c, 1.35);
    const [d, k] = [y - b, Math.SQRT1_2];
    edge([[x0, d, z1], [x1, d, z1], [x1 - b, y, z1 - b], [x0 + b, y, z1 - b]], [0, k, k]);
    edge([[x1, d, z1], [x1, d, z0], [x1 - b, y, z0 + b], [x1 - b, y, z1 - b]], [k, k, 0]);
    edge([[x1, d, z0], [x0, d, z0], [x0 + b, y, z0 + b], [x1 - b, y, z0 + b]], [0, k, -k]);
    edge([[x0, d, z0], [x0, d, z1], [x0 + b, y, z1 - b], [x0 + b, y, z0 + b]], [-k, k, 0]);
    return this;
  }

  /** Only the top of a box, for thin metal whose sides would not be seen. */
  flat(r: Rect, y: number, c: Color) {
    this.lid(wx(r.x), wz(r.y), wx(r.x + r.w), wz(r.y + r.h), y, c);
    return this;
  }

  /** Only the walls of a box, with the texture stretched over their full height. */
  shell(r: Rect, h: number, c: Color) {
    this.walls(wx(r.x), 0, wz(r.y), wx(r.x + r.w), h, wz(r.y + r.h), c, true);
    return this;
  }

  build(material: Material) {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setIndex(this.index);
    const mesh = new Mesh(g, material);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
}

/** Outline of a block: its top edge and corners. It lights up while the camera is there. */
function outline(r: Rect, h: number, color: Color) {
  const [x0, x1, z0, z1] = [wx(r.x), wx(r.x + r.w), wz(r.y), wz(r.y + r.h)];
  const y = h + 0.002;
  const pts = [x0, y, z0, x1, y, z0, x1, y, z0, x1, y, z1, x1, y, z1, x0, y, z1, x0, y, z1, x0, y, z0];
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pts, 3));
  return new LineSegments(
    g,
    new LineBasicMaterial({ color, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }),
  );
}

function polyline(points: [number, number][]) {
  const path = new CurvePath<Vector3>();
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    path.add(new LineCurve3(new Vector3(wx(a[0]), 0.06, wz(a[1])), new Vector3(wx(b[0]), 0.06, wz(b[1]))));
  }
  return path;
}

/** Soft round glow for the signals. */
function glowDot() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.18, 'rgba(210, 232, 255, 0.95)');
  g.addColorStop(0.45, 'rgba(110, 170, 255, 0.28)');
  g.addColorStop(1, 'rgba(77, 141, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

/**
 * Thin glass layers over the metal give silicon its colours, which shift with the viewing angle.
 * Kept faint here, so every block still shows the colour of its layer.
 */
function sheen(mat: MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 toEye = normalize(cameraPosition - vPlace);
        float path = toEye.y * 1.4 + toEye.x * 0.8 + (vPlace.x - vPlace.z) * 0.06 + vPlace.y * 1.5;
        vec3 hue = 0.5 + 0.5 * cos(6.2832 * (path + vec3(0.0, 0.3, 0.62)));
        diffuseColor.rgb *= mix(vec3(1.0), hue * 2.0, 0.3);`,
      );
  };
  return mat;
}

export function createDie(): Die {
  const group = new Group();
  const rand = rng(7);
  // Phones get the same blocks with less relief in the surface and fewer contacts.
  const rich = window.innerWidth >= 760;

  const surface = (kind: Pattern) => {
    const map = patternTile(kind, rich ? 8 : 2);
    const mat = new MeshStandardMaterial({ map, vertexColors: true, metalness: 0.78, roughness: 0.42, envMapIntensity: 0.85 });
    // The drawn wires and cells also stand out a little, so light plays on them up close.
    if (rich) Object.assign(mat, { bumpMap: map, bumpScale: 0.9 });
    return sheen(mat);
  };

  const solids: Record<Pattern | 'metal' | 'stack', Solids> = {
    logic: new Solids(TILE_MM.logic),
    sram: new Solids(TILE_MM.sram),
    caps: new Solids(TILE_MM.caps),
    fill: new Solids(TILE_MM.fill),
    metal: new Solids(),
    stack: new Solids(1.1),
  };

  const silicon = new Color(0x3a4258);
  const copper = new Color(LAYER.copper);
  /** Block colour toned down towards bare silicon; k is how much of the layer colour stays. */
  const tint = (color: string | Color, k: number, light = 1) =>
    silicon.clone().lerp(new Color(color), k).multiplyScalar(light);

  // ---------- die slab ----------
  const slab = new Mesh(
    new BoxGeometry(HALF * 2, 0.3, HALF * 2),
    new MeshStandardMaterial({ color: 0x141823, metalness: 0.6, roughness: 0.4 }),
  );
  slab.position.y = -0.151;
  slab.renderOrder = 2;
  slab.castShadow = slab.receiveShadow = true;
  group.add(slab);
  solids.fill.die({ x: 0, y: 0, w: DIE_SIZE, h: DIE_SIZE }, 0.001, 0, new Color(0x39415a));

  // Seal ring: two metal walls around the edge that keep moisture and cracks out.
  for (const [inset, w] of [
    [7, 4],
    [15, 2.5],
  ] as const) {
    const s = DIE_SIZE - inset * 2;
    for (const r of [
      { x: inset, y: inset, w: s, h: w },
      { x: inset, y: DIE_SIZE - inset - w, w: s, h: w },
      { x: inset, y: inset, w, h: s },
      { x: DIE_SIZE - inset - w, y: inset, w, h: s },
    ])
      solids.metal.die(r, 0.012, 0, copper);
  }

  // ---------- pad ring ----------
  // Copper pillars on square pads, all around the edge.
  const padAt: [number, number][] = [];
  for (let p = 79; p <= DIE_SIZE - 79; p += 34) padAt.push([p, 39], [p, DIE_SIZE - 39], [39, p], [DIE_SIZE - 39, p]);
  // Copper pillar with a cap of solder that has melted into a dome.
  const pillar = new Model().turned(0, 0.012, 0, rich ? 24 : 10, [
    [0.088, 0, S.copper],
    [0.08, 0.012, S.copper],
    [0.08, 0.05, S.copper],
    [0.084, 0.055, S.tin],
    [0.076, 0.078, S.tin],
    [0.05, 0.094, S.tin],
    [0, 0.1, S.tin],
  ]);
  const pillars = new InstancedMesh(pillar.build(), modelMaterial(), padAt.length);
  const m4 = new Matrix4();
  padAt.forEach(([x, y], i) => {
    solids.metal.die({ x: x - 12, y: y - 12, w: 24, h: 24 }, 0.012, 0, tint(copper, 0.7, 0.8), 0.006);
    pillars.setMatrixAt(i, m4.makeTranslation(wx(x), 0, wz(y)));
  });
  pillars.castShadow = pillars.receiveShadow = true;
  group.add(pillars);

  // ---------- interconnect ----------
  // Horizontal tracks on M2 and vertical tracks on M3, as preferred routing directions alternate per layer.
  const routes: [number, number, number, number][] = [
    [60, 395, 940, 395],
    [60, 785, 940, 785],
    [705, 60, 705, 785],
    [475, 60, 475, 395],
  ];
  for (const [x0, y0, x1, y1] of routes) {
    const horizontal = y0 === y1;
    const color = tint(horizontal ? LAYER.m2 : LAYER.m3, 0.62);
    const y = horizontal ? 0.016 : 0.026;
    for (let off = -8; off <= 8; off += 4) {
      const r = horizontal
        ? { x: x0, y: y0 + off - 1, w: x1 - x0, h: 2 }
        : { x: x0 + off - 1, y: y0, w: 2, h: y1 - y0 };
      solids.metal.die(r, y, 0, color);
    }
  }

  // Short taps from the buses to the pins of the blocks next to them.
  for (const b of [...blocks, ...dieOnly]) {
    const { x, y, w, h } = b.rect;
    const color = tint(b.color, 0.55);
    const step = rich ? 7 : 14;
    for (const bus of [395, 785])
      for (const [from, to] of [[y + h, bus - 9], [bus + 9, y]] as const)
        if (to > from && to - from < 12) for (let k = x + 12; k < x + w - 10; k += step) solids.metal.flat({ x: k, y: from, w: 2.4, h: to - from }, 0.012, color);
    for (const bus of [475, 705])
      for (const [from, to] of [[x + w, bus - 9], [bus + 9, x]] as const)
        if (to > from && to - from < 12) for (let k = y + 12; k < y + h - 10; k += step) solids.metal.flat({ x: from, y: k, w: to - from, h: 2.4 }, 0.02, color);
  }
  // Alignment crosses in the corners, used to line up the masks.
  for (const x of [58, DIE_SIZE - 58])
    for (const y of [58, DIE_SIZE - 58]) {
      solids.metal.flat({ x: x - 9, y: y - 1.5, w: 18, h: 3 }, 0.008, copper);
      solids.metal.flat({ x: x - 1.5, y: y - 9, w: 3, h: 18 }, 0.008, copper);
    }

  // Signals travelling along the buses.
  const signalPaths = (
    [
      [[60, 395], [705, 395], [705, 785], [940, 785]],
      [[940, 395], [475, 395], [475, 60]],
      [[60, 785], [705, 785], [705, 60]],
      [[940, 395], [60, 395]],
      [[705, 60], [705, 785], [60, 785]],
    ] as [number, number][][]
  ).map(polyline);
  const signalGeo = new BufferGeometry();
  signalGeo.setAttribute('position', new Float32BufferAttribute(new Float32Array(signalPaths.length * 6), 3));
  const signals = new Points(
    signalGeo,
    new PointsMaterial({ size: 0.34, map: glowDot(), transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false }),
  );
  signals.frustumCulled = false;
  group.add(signals);

  // ---------- functional blocks ----------
  const highlight = new Map<string, { edge: LineBasicMaterial; fill: MeshBasicMaterial }>();

  for (const b of [...blocks, ...dieOnly]) {
    const h = b.height * LIFT;
    const color = new Color(b.color);
    // The block stands on a base of routed logic; its macros sit on top.
    // Its walls show the metal layers it is made of.
    solids.logic.flat(b.rect, h, tint(b.color, 0.3, 0.5));
    solids.stack.shell(b.rect, h, new Color(0xffffff));
    pins(b.rect, h, tint(copper, 0.85, 0.9));
    macros(b, h);

    const edge = outline(b.rect, h, color);
    const fill = new Mesh(
      new PlaneGeometry(b.rect.w * MM, b.rect.h * MM),
      new MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending }),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.position.set(wx(b.rect.x + b.rect.w / 2), h + 0.16, wz(b.rect.y + b.rect.h / 2));
    group.add(edge, fill);
    highlight.set(b.id, { edge: edge.material as LineBasicMaterial, fill: fill.material });

    const tag = label(b.name.toUpperCase(), { size: 0.2, color: b.color, weight: 600 });
    // Both lines grow upwards from the block's far edge, so the macros in front never cut into them.
    tag.center.set(0, -0.55);
    tag.position.set(wx(b.rect.x) + 0.05, h + 0.05, wz(b.rect.y) + 0.02);
    const inst = label(`${b.inst} (${b.rect.x},${b.rect.y})`, { size: 0.1 });
    inst.center.set(0, 0);
    inst.position.set(wx(b.rect.x) + 0.05, h + 0.05, wz(b.rect.y) + 0.02);
    group.add(tag, inst);
  }

  for (const d of decor) {
    const r = d.rect;
    solids.logic.flat(r, 0.08, tint('#8fa0c0', 0.3, 0.55));
    solids.stack.shell(r, 0.08, new Color(0xffffff));
    if (d.name === 'PLL') coil(r.x + r.w / 2, r.y + r.h / 2, 24, 4, 0.08);
    else
      for (let x = r.x + 7; x < r.x + r.w - 8; x += 11)
        solids.metal.die({ x, y: r.y + 6, w: 6, h: r.h - 12 }, 0.03, 0.08, tint(copper, 0.8), 0.01);
    const tag = label(d.name, { size: 0.13 });
    tag.center.set(0, 0);
    tag.position.set(wx(r.x) + 0.04, 0.16, wz(r.y) + 0.02);
    group.add(tag);
  }

  for (const kind of ['logic', 'sram', 'caps', 'fill'] as const) {
    const mesh = solids[kind].build(surface(kind));
    // The floor is mostly hidden, so it is drawn last and the covered pixels are skipped.
    if (kind === 'fill') mesh.renderOrder = 1;
    group.add(mesh);
  }
  group.add(groundShade([...blocks, ...dieOnly, ...decor].map((b) => b.rect)));
  group.add(
    solids.stack.build(new MeshStandardMaterial({ map: stackTexture(rich ? 8 : 2), vertexColors: true, metalness: 0.55, roughness: 0.38 })),
    solids.metal.build(new MeshStandardMaterial({ vertexColors: true, metalness: 1, roughness: 0.3, envMapIntensity: 1.1 })),
  );

  /** Square spiral inductor in thick top metal, centred on (cx, cy) in die units. */
  function coil(cx: number, cy: number, half: number, turns: number, base: number) {
    const w = (half / turns) * 0.55;
    for (let k = 0; k < turns; k++) {
      const a = half - (k * half) / turns;
      const c = tint(copper, 0.92);
      solids.metal.die({ x: cx - a, y: cy - a, w: a * 2, h: w }, 0.03, base, c, 0.01);
      solids.metal.die({ x: cx - a, y: cy + a - w, w: a * 2, h: w }, 0.03, base, c, 0.01);
      solids.metal.die({ x: cx - a, y: cy - a, w, h: a * 2 }, 0.03, base, c, 0.01);
      solids.metal.die({ x: cx + a - w, y: cy - a + (k ? 0 : w * 2), w, h: a * 2 - (k ? 0 : w * 2) }, 0.03, base, c, 0.01);
    }
  }

  /** Row of contact pads just inside the edge of a block. */
  function pins(r: Rect, h: number, c: Color) {
    const step = rich ? 9 : 18;
    for (let x = r.x + 9; x < r.x + r.w - 8; x += step)
      for (const y of [r.y + 3, r.y + r.h - 7]) solids.metal.flat({ x, y, w: 4, h: 4 }, h + 0.003, c);
    for (let y = r.y + 12; y < r.y + r.h - 12; y += step)
      for (const x of [r.x + 3, r.x + r.w - 7]) solids.metal.flat({ x, y, w: 4, h: 4 }, h + 0.003, c);
  }

  /** Memory array: banks of bit cells with a strip of sense amplifiers in the gaps. */
  function memory(r: Rect, nx: number, ny: number, up: number, base: number, color: () => Color, gap = 2.5) {
    const [w, d] = [(r.w - gap * (nx - 1)) / nx, (r.h - gap * (ny - 1)) / ny];
    solids.metal.flat(r, base + 0.006, tint(copper, 0.5, 0.55));
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) solids.sram.die({ x: r.x + i * (w + gap), y: r.y + j * (d + gap), w, h: d }, up, base, color(), EDGE);
  }

  /** Synthesised logic: a base with smaller units on it and thick power straps across. */
  function logic(r: Rect, up: number, base: number, color: () => Color, units: number) {
    solids.logic.die(r, up, base, color(), EDGE);
    const top = base + up;
    for (let k = 0; k < units; k++) {
      const [w, d] = [r.w * (0.16 + rand() * 0.24), r.h * (0.16 + rand() * 0.26)];
      const at = { x: r.x + 3 + rand() * (r.w - w - 6), y: r.y + 3 + rand() * (r.h - d - 6), w, h: d };
      solids.logic.die(at, 0.012 + rand() * 0.022, top, color().multiplyScalar(1.15), EDGE * 0.6);
    }
    const upright = r.h > r.w;
    const n = Math.max(1, Math.floor((upright ? r.w : r.h) / 22));
    for (let k = 1; k <= n; k++) {
      const at = k / (n + 1);
      solids.metal.flat(
        upright ? { x: r.x + r.w * at - 0.8, y: r.y + 2, w: 1.6, h: r.h - 4 } : { x: r.x + 2, y: r.y + r.h * at - 0.8, w: r.w - 4, h: 1.6 },
        top + 0.003,
        tint(copper, 0.75),
      );
    }
  }

  /** The macros inside a block: what makes a CPU, a cache or an FPGA recognisable from above. */
  function macros(b: DieBlock, h: number) {
    const r = b.rect;
    const shade = (k: number) => tint(b.color, k * 0.92, 0.6 + rand() * 0.28);
    const strap = tint(copper, 0.7, 0.85);
    switch (b.kind) {
      case 'cpu': {
        const gap = 16;
        const head = 40;
        const cw = (r.w - gap * 3) / 2;
        const ch = (r.h - head - gap * 2) / 2;
        // Each core: [x, y, w, h] as fractions, height, and the banks of a memory (none for logic).
        const parts: [number, number, number, number, number, [number, number] | null][] = [
          [0, 0, 0.3, 0.5, 0.085, null],
          [0.32, 0, 0.3, 0.28, 0.065, null],
          [0.32, 0.31, 0.3, 0.19, 0.05, [4, 1]],
          [0.64, 0, 0.36, 0.24, 0.07, [4, 2]],
          [0.64, 0.26, 0.36, 0.24, 0.07, [4, 2]],
          [0, 0.54, 0.2, 0.46, 0.06, null],
          [0.22, 0.54, 0.26, 0.22, 0.055, null],
          [0.22, 0.79, 0.26, 0.21, 0.045, [3, 2]],
          [0.5, 0.54, 0.24, 0.46, 0.09, [2, 5]],
          [0.76, 0.54, 0.24, 0.46, 0.09, [2, 5]],
        ];
        for (let i = 0; i < 4; i++) {
          const cx = r.x + gap + (i % 2) * (cw + gap);
          const cy = r.y + head + Math.floor(i / 2) * (ch + gap);
          for (const [x, y, w, d, up, banks] of parts) {
            const at = { x: cx + x * cw, y: cy + y * ch, w: w * cw, h: d * ch };
            if (banks) memory(at, banks[0], banks[1], up, h, () => shade(0.62));
            else logic(at, up, h, () => shade(0.45), 3);
          }
        }
        // Ring bus between the cores.
        for (const o of [-4, 0, 4]) {
          solids.metal.flat({ x: r.x + r.w / 2 + o - 1, y: r.y + head, w: 2, h: r.h - head - gap }, h + 0.006, strap);
          solids.metal.flat({ x: r.x + gap, y: r.y + head + ch + gap / 2 + o - 1, w: r.w - gap * 2, h: 2 }, h + 0.009, strap);
        }
        break;
      }
      case 'sram': {
        // Banks of bit cells either side of the decoder spine.
        const top = r.y + 40;
        const rows = 7;
        const bh = (r.h - 52) / rows;
        const spine = 14;
        const bw = (r.w - 24 - spine - 8) / 2;
        for (let k = 0; k < rows; k++) {
          for (const side of [0, 1])
            memory({ x: r.x + 12 + side * (bw + spine + 8), y: top + k * bh, w: bw, h: bh - 6 }, 4, 2, 0.08, h, () => shade(0.62));
          solids.logic.die({ x: r.x + 16 + bw, y: top + k * bh, w: spine, h: bh - 6 }, 0.06, h, shade(0.4), EDGE);
        }
        break;
      }
      case 'fpga': {
        const cols = 16;
        const rows = 8;
        const cw = (r.w - 32) / cols;
        const ch = (r.h - 56) / rows;
        const [left, top] = [r.x + 16, r.y + 40];
        // Routing channels between the tiles, with a switch box at every crossing.
        for (let c = 0; c <= cols; c++)
          for (const o of [-1.8, 1]) solids.metal.flat({ x: left + c * cw + o - 0.4, y: top, w: 0.9, h: rows * ch }, h + 0.006, strap);
        for (let k = 0; k <= rows; k++)
          for (const o of [-1.8, 1]) solids.metal.flat({ x: left, y: top + k * ch + o - 0.4, w: cols * cw, h: 0.9 }, h + 0.009, tint(b.color, 0.8, 1.1));
        for (let c = 1; c < cols; c++)
          for (let k = 1; k < rows; k++) solids.metal.die({ x: left + c * cw - 2.6, y: top + k * ch - 2.6, w: 5.2, h: 5.2 }, 0.022, h, strap);
        for (let c = 0; c < cols; c++) {
          // Two columns of block RAM and one of multipliers between the logic tiles.
          const ram = c === 5 || c === 11;
          const dsp = c === 8;
          for (let k = 0; k < rows; k++) {
            const tile = { x: left + c * cw + 4, y: top + k * ch + 4, w: cw - 8, h: ch - 8 };
            if (ram) memory(tile, 2, 3, 0.09, h, () => shade(0.75));
            else if (dsp) {
              solids.caps.die({ ...tile, h: tile.h * 0.47 }, 0.075, h, shade(0.55), EDGE);
              solids.logic.die({ ...tile, y: tile.y + tile.h * 0.53, h: tile.h * 0.47 }, 0.06, h, shade(0.6), EDGE);
            } else {
              // Logic block: a column of lookup tables next to its flip-flops and carry chain.
              const n = 4;
              for (let j = 0; j < n; j++)
                solids.logic.die({ x: tile.x, y: tile.y + (j * tile.h) / n, w: tile.w * 0.6, h: tile.h / n - 1.4 }, 0.05 + rand() * 0.012, h, shade(0.52), EDGE * 0.7);
              solids.sram.die({ x: tile.x + tile.w * 0.67, y: tile.y, w: tile.w * 0.33, h: tile.h - 1.4 }, 0.034, h, shade(0.36), EDGE * 0.7);
            }
          }
        }
        break;
      }
      case 'gpu': {
        // Array of processing elements: a multiplier, its accumulator and a scrap of memory each.
        const cols = 4;
        const rows = 11;
        const cw = (r.w - 28) / cols;
        const ch = (r.h - 54) / rows;
        for (let c = 0; c < cols; c++) {
          for (let k = 0; k < rows; k++) {
            const tile = { x: r.x + 14 + c * cw + 3, y: r.y + 40 + k * ch + 2, w: cw - 6, h: ch - 5 };
            solids.logic.die({ ...tile, w: tile.w * 0.4 }, 0.07, h, shade(0.5), EDGE);
            solids.logic.die({ ...tile, x: tile.x + tile.w * 0.44, w: tile.w * 0.22 }, 0.055, h, shade(0.38), EDGE);
            for (const j of [0, 1]) solids.sram.die({ x: tile.x + tile.w * 0.71, y: tile.y + j * tile.h * 0.52, w: tile.w * 0.29, h: tile.h * 0.46 }, 0.045, h, shade(0.6), EDGE * 0.7);
          }
          solids.metal.flat({ x: r.x + 14 + c * cw - 0.8, y: r.y + 40, w: 1.6, h: rows * ch }, h + 0.006, strap);
        }
        for (let k = 0; k <= rows; k++) solids.metal.flat({ x: r.x + 14, y: r.y + 40 + k * ch - 1.2, w: r.w - 28, h: 1.2 }, h + 0.009, tint(b.color, 0.7));
        break;
      }
      case 'io': {
        // Twelve lanes: driver, receiver, clamps against static, and a bump row in thick metal.
        const n = 12;
        const lw = (r.w - 32) / n;
        for (let i = 0; i < n; i++) {
          const x = r.x + 16 + i * lw + 4;
          const w = lw - 8;
          const y = r.y + 36;
          const d = r.h - 46;
          logic({ x, y, w, h: d * 0.36 }, 0.06, h, () => shade(0.48), 2);
          solids.caps.die({ x, y: y + d * 0.42, w: w * 0.48, h: d * 0.26 }, 0.06, h, shade(0.55), EDGE);
          for (const j of [0, 1, 2]) solids.logic.die({ x: x + w * (0.54 + j * 0.16), y: y + d * 0.42, w: w * 0.13, h: d * 0.26 }, 0.045, h, shade(0.5), EDGE);
          for (let k = 0; k < 4; k++) {
            const pad = { x: x + (k * w) / 4 + 1, y: y + d * 0.76, w: w / 4 - 3, h: d * 0.24 };
            solids.metal.die(pad, 0.045, h, tint(copper, 0.85), 0.012);
            solids.metal.flat({ x: pad.x + pad.w / 2 - 1, y: y + d * 0.68, w: 2, h: d * 0.08 }, h + 0.006, strap);
          }
          solids.metal.flat({ x: x + w + 3.2, y, w: 1.6, h: d }, h + 0.006, strap);
        }
        break;
      }
      case 'rom': {
        // Mask ROM: two arrays with the word-line decoder between them.
        const y = r.y + 30;
        const d = r.h - 40;
        memory({ x: r.x + 10, y, w: r.w * 0.4, h: d }, 5, 2, 0.07, h, () => shade(0.72));
        solids.logic.die({ x: r.x + r.w * 0.48, y, w: r.w * 0.05, h: d }, 0.055, h, shade(0.45), EDGE);
        memory({ x: r.x + r.w * 0.56, y, w: r.w * 0.39, h: d }, 5, 2, 0.07, h, () => shade(0.72));
        break;
      }
      case 'afe': {
        // Capacitor array, an input coil, the resistor ladder and a strip of control logic.
        const [n, cell] = [8, 11.4];
        solids.metal.flat({ x: r.x + 12, y: r.y + 36, w: n * cell, h: 7 * cell + 4 }, h + 0.004, tint(copper, 0.5, 0.5));
        for (let i = 0; i < n; i++)
          for (let j = 0; j < 7; j++) solids.caps.die({ x: r.x + 13 + i * cell, y: r.y + 38 + j * cell, w: cell - 2.2, h: cell - 2.2 }, 0.075, h, shade(0.62), EDGE);
        coil(r.x + 152, r.y + 74, 34, 5, h);
        logic({ x: r.x + 12, y: r.y + 128, w: 92, h: 40 }, 0.05, h, () => shade(0.42), 4);
        // The ladder folds back and forth, joined at alternate ends.
        for (let k = 0; k < 9; k++) {
          const x = r.x + 118 + k * 8;
          solids.metal.die({ x, y: r.y + 122, w: 4.5, h: 46 }, 0.03, h, tint(b.color, 0.6), 0.008);
          if (k < 8) solids.metal.die({ x: x + 4.5, y: k % 2 ? r.y + 122 : r.y + 163.5, w: 3.5, h: 4.5 }, 0.022, h, tint(b.color, 0.6));
        }
        break;
      }
    }
  }

  let active: string | null = null;

  return {
    group,
    setActive(id) {
      active = id;
    },
    tick(t) {
      const pos = signalGeo.getAttribute('position') as BufferAttribute;
      let i = 0;
      signalPaths.forEach((path, k) => {
        for (let j = 0; j < 2; j++) {
          const p = path.getPointAt((t * (0.08 + k * 0.015) + j * 0.5 + k * 0.17) % 1);
          pos.setXYZ(i++, p.x, p.y, p.z);
        }
      });
      pos.needsUpdate = true;

      for (const [id, { edge, fill }] of highlight) {
        const on = id === active;
        edge.opacity += ((on ? 1 : active ? 0.25 : 0.45) - edge.opacity) * 0.12;
        fill.opacity += ((on ? 0.04 + Math.sin(t * 3) * 0.012 : 0) - fill.opacity) * 0.12;
      }
    },
  };
}
