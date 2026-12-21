import {
  ACESFilmicToneMapping,
  AmbientLight,
  BoxGeometry,
  DirectionalLight,
  Group,
  MeshPhysicalMaterial,
  PMREMGenerator,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CurvePath,
  Float32BufferAttribute,
  FogExp2,
  LineBasicMaterial,
  LineCurve3,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  Scene,
  Sprite,
  SpriteMaterial,
  PCFSoftShadowMap,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createPackage } from './package';
import { createBoard } from './board';
import { createAtmosphere } from './atmosphere';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { Material } from 'three';
import { blocks, decor, dieOnly, DIE_SIZE, UNITS_PER_MM, type DieBlock, type Rect } from '../data/die';

// World units are millimetres. The die is centred on the origin and lies in the XZ plane,
// die "y" maps to world +z (towards the viewer), height goes up along +y.
const MM = 1 / UNITS_PER_MM;
const HALF = (DIE_SIZE * MM) / 2;
/** Vertical exaggeration, so the blocks read as 3D structures. */
const LIFT = 2 * MM;

const COPPER = 0xe0915f;
const M2 = 0xd65cf2;
const M3 = 0xf2cf4a;
const WHITE = 0xe6f2ee;
const BG = 0x050807;

const wx = (x: number) => x * MM - HALF;
const wz = (y: number) => y * MM - HALF;

/** Collects line segments and turns them into a single draw call. */
class Lines {
  private pts: number[] = [];

  seg(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    this.pts.push(x0, y0, z0, x1, y1, z1);
    return this;
  }

  /** Flat rectangle at height y, in world coordinates. */
  rect(x0: number, z0: number, x1: number, z1: number, y: number) {
    return this.seg(x0, y, z0, x1, y, z0).seg(x1, y, z0, x1, y, z1).seg(x1, y, z1, x0, y, z1).seg(x0, y, z1, x0, y, z0);
  }

  /** Wireframe box between two corners, in world coordinates. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    this.rect(x0, z0, x1, z1, y0).rect(x0, z0, x1, z1, y1);
    for (const [x, z] of [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ] as const)
      this.seg(x, y0, z, x, y1, z);
    return this;
  }

  /** Box from a die-unit rectangle, standing on the die surface. */
  dieBox(r: Rect, h: number, base = 0) {
    return this.box(wx(r.x), base, wz(r.y), wx(r.x + r.w), base + h, wz(r.y + r.h));
  }

  circle(cx: number, cz: number, radius: number, y: number, steps = 64) {
    for (let i = 0; i < steps; i++) {
      const a0 = (i / steps) * Math.PI * 2;
      const a1 = ((i + 1) / steps) * Math.PI * 2;
      this.seg(
        cx + Math.cos(a0) * radius,
        y,
        cz + Math.sin(a0) * radius,
        cx + Math.cos(a1) * radius,
        y,
        cz + Math.sin(a1) * radius,
      );
    }
    return this;
  }

  build(material: Material) {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pts, 3));
    return new LineSegments(g, material);
  }
}

const lineMat = (color: number, opacity: number) =>
  new LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });

/** All text labels, so their strength can follow the screen size and the section text. */
const labelSprites: Sprite[] = [];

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

/** Deterministic pseudo-random numbers, so the die looks the same on every visit. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export interface CameraPose {
  pos: Vector3;
  target: Vector3;
}

export interface Chip {
  render(): void;
  resize(): void;
  /** Called every frame with the elapsed time in seconds. */
  tick(t: number): void;
  setActive(id: string | null): void;
  /** Lid opening, 0 = closed, 1 = gone. Also fades out the idle spin. */
  setLid(p: number): void;
  pose(id: string | null): CameraPose;
  camera: PerspectiveCamera;
}

export function createChip(canvas: HTMLCanvasElement): Chip {
  const shadows = window.innerWidth >= 760;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;

  const scene = new Scene();
  // Deep blue fog, so the far edge of the board melts into the haze behind it.
  scene.fog = new FogExp2(0x0a0e1e, 0.018);
  scene.background = new Color(0x0a0e1e);
  // Soft studio reflections for the metal lid and the glossy silicon, generated in code.
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const camera = new PerspectiveCamera(42, 1, 0.05, 200);

  const faint = lineMat(WHITE, 0.14);
  const mid = lineMat(WHITE, 0.38);
  const copper = lineMat(COPPER, 0.55);
  const copperDim = lineMat(COPPER, 0.3);

  const rand = rng(7);

  // ---------- die slab ----------
  // Polished silicon with a thin-film sheen, like a real die under light.
  const slab = new Mesh(
    new BoxGeometry(HALF * 2, 0.3, HALF * 2),
    new MeshPhysicalMaterial({
      color: 0x080a14,
      metalness: 0.5,
      roughness: 0.64,
      envMapIntensity: 0.7,
      iridescence: 0.3,
      iridescenceIOR: 1.45,
      iridescenceThicknessRange: [380, 520],
      clearcoat: 0.12,
      clearcoatRoughness: 0.5,
    }),
  );
  slab.position.y = -0.15;
  scene.add(slab);

  const shell = new Lines();
  shell.box(-HALF, -0.3, -HALF, HALF, 0, HALF);
  scene.add(shell.build(mid));

  const seal = new Lines();
  seal.rect(-HALF + 0.08, -HALF + 0.08, HALF - 0.08, HALF - 0.08, 0.002);
  seal.rect(-HALF + 0.16, -HALF + 0.16, HALF - 0.16, HALF - 0.16, 0.002);
  scene.add(seal.build(copperDim));

  // ---------- surface grid ----------
  const surf = new Lines();
  for (let v = 0; v <= DIE_SIZE; v += 50) {
    surf.seg(wx(v), 0.001, -HALF, wx(v), 0.001, HALF).seg(-HALF, 0.001, wz(v), HALF, 0.001, wz(v));
  }
  scene.add(surf.build(lineMat(WHITE, 0.05)));

  // ---------- pad ring ----------
  const pads = new Lines();
  const PAD = 18;
  for (let p = 70; p <= DIE_SIZE - 70 - PAD; p += 34) {
    pads.dieBox({ x: p, y: 26, w: PAD, h: 26 }, 0.04);
    pads.dieBox({ x: p, y: DIE_SIZE - 52, w: PAD, h: 26 }, 0.04);
    pads.dieBox({ x: 26, y: p, w: 26, h: PAD }, 0.04);
    pads.dieBox({ x: DIE_SIZE - 52, y: p, w: 26, h: PAD }, 0.04);
  }
  scene.add(pads.build(copper));

  // ---------- interconnect ----------
  const routes: [number, number][][] = [
    [
      [60, 395],
      [940, 395],
    ],
    [
      [60, 785],
      [940, 785],
    ],
    [
      [705, 60],
      [705, 785],
    ],
    [
      [475, 60],
      [475, 395],
    ],
  ];
  // Horizontal tracks on M2 and vertical tracks on M3, as preferred routing directions alternate per layer.
  const busH = new Lines();
  const busV = new Lines();
  for (const r of routes) {
    const [a, b] = [r[0]!, r[1]!];
    const horizontal = a[1] === b[1];
    for (const off of [-4, 4]) {
      if (horizontal) busH.seg(wx(a[0]), 0.004, wz(a[1] + off), wx(b[0]), 0.004, wz(b[1] + off));
      else busV.seg(wx(a[0] + off), 0.008, wz(a[1]), wx(b[0] + off), 0.008, wz(b[1]));
    }
  }
  scene.add(busH.build(lineMat(M2, 0.5)));
  scene.add(busV.build(lineMat(M3, 0.45)));

  // Signals travelling along the buses.
  const signalPaths = [
    [
      [60, 395],
      [705, 395],
      [705, 785],
      [940, 785],
    ],
    [
      [940, 395],
      [475, 395],
      [475, 60],
    ],
    [
      [60, 785],
      [705, 785],
      [705, 60],
    ],
    [
      [940, 395],
      [60, 395],
    ],
    [
      [705, 60],
      [705, 785],
      [60, 785],
    ],
  ].map((pts) => polyline(pts as [number, number][]));
  const signalCount = signalPaths.length * 2;
  const signalGeo = new BufferGeometry();
  signalGeo.setAttribute('position', new Float32BufferAttribute(new Float32Array(signalCount * 3), 3));
  const signals = new Points(
    signalGeo,
    new PointsMaterial({ color: 0xffffff, size: 0.09, transparent: true, depthWrite: false }),
  );
  scene.add(signals);

  // ---------- functional blocks ----------
  const highlight = new Map<string, { frame: LineSegments; fill: Mesh; color: Color }>();

  const detailMid = new Lines();
  const detailFaint = new Lines();

  for (const b of [...blocks, ...dieOnly]) {
    const h = b.height * LIFT;
    const color = new Color(b.color);
    const frame = new Lines().dieBox(b.rect, h).build(lineMat(color.getHex(), 0.55));
    scene.add(frame);

    const fill = new Mesh(
      new PlaneGeometry(b.rect.w * MM, b.rect.h * MM),
      new MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.position.set(wx(b.rect.x + b.rect.w / 2), h + 0.001, wz(b.rect.y + b.rect.h / 2));
    scene.add(fill);
    highlight.set(b.id, { frame, fill, color });

    const L = { mid: new Lines(), faint: new Lines(), accent: new Lines() };
    blockDetail(b, h, L);
    scene.add(L.mid.build(lineMat(color.getHex(), 0.42)));
    scene.add(L.faint.build(lineMat(color.getHex(), 0.2)));
    scene.add(L.accent.build(lineMat(color.getHex(), 0.75)));

    const tag = label(b.name.toUpperCase(), { size: 0.2, color: b.color, weight: 600 });
    tag.center.set(0, 0);
    tag.position.set(wx(b.rect.x) + 0.05, h + 0.06, wz(b.rect.y) + 0.02);
    scene.add(tag);
    const inst = label(`${b.inst} (${b.rect.x},${b.rect.y})`, { size: 0.1 });
    inst.center.set(0, 1);
    inst.position.set(wx(b.rect.x) + 0.05, h + 0.05, wz(b.rect.y) + 0.02);
    scene.add(inst);
  }

  for (const d of decor) {
    detailMid.dieBox(d.rect, 0.12);
    const cx = wx(d.rect.x + d.rect.w / 2);
    const cz = wz(d.rect.y + d.rect.h / 2);
    if (d.name === 'PLL') {
      for (let r = 0.08; r < 0.4; r += 0.08) detailFaint.circle(cx, cz, r, 0.121, 40);
    } else {
      for (let x = d.rect.x + 8; x < d.rect.x + d.rect.w; x += 8)
        detailFaint.seg(wx(x), 0.121, wz(d.rect.y + 4), wx(x), 0.121, wz(d.rect.y + d.rect.h - 4));
    }
    const tag = label(d.name, { size: 0.13 });
    tag.center.set(0, 0);
    tag.position.set(wx(d.rect.x) + 0.04, 0.16, wz(d.rect.y) + 0.02);
    scene.add(tag);
  }

  scene.add(detailMid.build(mid));
  scene.add(detailFaint.build(faint));

  function blockDetail(b: DieBlock, h: number, L: { mid: Lines; faint: Lines; accent: Lines }) {
    const r = b.rect;
    const top = h + 0.002;
    switch (b.kind) {
      case 'cpu': {
        const gap = 14;
        const head = 40;
        const cw = (r.w - gap * 3) / 2;
        const ch = (r.h - head - gap * 2) / 2;
        for (let i = 0; i < 4; i++) {
          const cx = r.x + gap + (i % 2) * (cw + gap);
          const cy = r.y + head + Math.floor(i / 2) * (ch + gap);
          L.mid.dieBox({ x: cx, y: cy, w: cw, h: ch }, 0.12, h);
          const u = (dx: number, dy: number, w: number, hh: number) =>
            L.faint.rect(
              wx(cx + dx * cw),
              wz(cy + dy * ch),
              wx(cx + (dx + w) * cw),
              wz(cy + (dy + hh) * ch),
              h + 0.122,
            );
          u(0.06, 0.1, 0.4, 0.38);
          u(0.52, 0.1, 0.42, 0.38);
          u(0.06, 0.56, 0.26, 0.34);
          // L1 cache: dense rows
          for (let k = 0; k <= 8; k++) {
            const yy = cy + (0.56 + (0.34 * k) / 8) * ch;
            L.faint.seg(wx(cx + 0.38 * cw), h + 0.122, wz(yy), wx(cx + 0.94 * cw), h + 0.122, wz(yy));
          }
        }
        break;
      }
      case 'sram': {
        for (let y = r.y + 40; y < r.y + r.h - 10; y += 5)
          L.faint.seg(wx(r.x + 40), top, wz(y), wx(r.x + r.w - 14), top, wz(y));
        for (let x = r.x + 40; x <= r.x + r.w - 14; x += 20)
          L.faint.seg(wx(x), top, wz(r.y + 40), wx(x), top, wz(r.y + r.h - 14));
        L.mid.dieBox({ x: r.x + 12, y: r.y + 40, w: 20, h: r.h - 54 }, 0.08, h);
        break;
      }
      case 'fpga': {
        const cols = 16;
        const rows = 8;
        const cw = (r.w - 32) / cols;
        const ch = (r.h - 56) / rows;
        for (let c = 0; c < cols; c++) {
          const bram = c === 5 || c === 11;
          for (let k = 0; k < rows; k++) {
            const tile = { x: r.x + 16 + c * cw + 3, y: r.y + 40 + k * ch + 3, w: cw - 6, h: ch - 6 };
            if (bram) L.accent.dieBox(tile, 0.05, h);
            else if (rand() > 0.62) L.accent.dieBox(tile, 0.14, h);
            else L.faint.dieBox(tile, 0.04, h);
          }
        }
        break;
      }
      case 'gpu': {
        const cols = 4;
        const rows = 11;
        const cw = (r.w - 28) / cols;
        const ch = (r.h - 54) / rows;
        for (let c = 0; c < cols; c++)
          for (let k = 0; k < rows; k++)
            L.faint.dieBox(
              { x: r.x + 14 + c * cw + 3, y: r.y + 40 + k * ch + 3, w: cw - 6, h: ch - 6 },
              0.06 + rand() * 0.08,
              h,
            );
        break;
      }
      case 'io': {
        const n = 12;
        const lw = (r.w - 32) / n;
        for (let i = 0; i < n; i++) {
          const lane = { x: r.x + 16 + i * lw + 4, y: r.y + 40, w: lw - 8, h: r.h - 56 };
          L.mid.dieBox(lane, 0.08, h);
          for (let y = lane.y + 6; y < lane.y + lane.h; y += 6)
            L.faint.seg(wx(lane.x), h + 0.082, wz(y), wx(lane.x + lane.w), h + 0.082, wz(y));
        }
        break;
      }
      case 'rom': {
        // Mask ROM: word lines across, bit lines down, programmed cells as small marks.
        const x0 = r.x + 12;
        const x1 = r.x + r.w - 12;
        const y0 = r.y + 34;
        const y1 = r.y + r.h - 8;
        for (let y = y0; y <= y1; y += 6) L.faint.seg(wx(x0), top, wz(y), wx(x1), top, wz(y));
        for (let x = x0; x <= x1; x += 8) L.faint.seg(wx(x), top, wz(y0), wx(x), top, wz(y1));
        for (let x = x0; x < x1; x += 8)
          for (let y = y0; y < y1; y += 6)
            if (rand() > 0.55) L.accent.dieBox({ x: x + 2, y: y + 1.5, w: 4, h: 3 }, 0.03, h);
        break;
      }
      case 'afe': {
        // Capacitor DAC array (nested plates) and a resistor ladder.
        const cx = r.x + r.w * 0.36;
        const cy = r.y + 36 + (r.h - 48) / 2;
        for (let k = 1; k <= 5; k++) {
          const half = k * 12;
          L.mid.rect(wx(cx - half), wz(cy - half * 0.8), wx(cx + half), wz(cy + half * 0.8), h + 0.004 + k * 0.012);
        }
        const lx = r.x + r.w * 0.78;
        let y = r.y + 40;
        let left = true;
        while (y < r.y + r.h - 14) {
          const nx = left ? lx - 14 : lx + 14;
          L.accent.seg(wx(left ? lx + 14 : lx - 14), top, wz(y), wx(nx), top, wz(y + 8));
          y += 8;
          left = !left;
        }
        L.faint.dieBox({ x: lx - 22, y: r.y + 34, w: 44, h: r.h - 44 }, 0.04, h);
        break;
      }
    }
  }

  // ---------- package, lights ----------
  const pkg = createPackage();
  scene.add(pkg.group);
  const board = createBoard();
  scene.add(board.group);
  const atmosphere = createAtmosphere();
  scene.add(atmosphere.group);
  pkg.group.traverse((o) => {
    if (o instanceof Mesh) o.receiveShadow = o.castShadow = true;
  });

  // Everything built so far turns together during the idle spin on the first screen.
  const root = new Group();
  for (const child of [...scene.children]) root.add(child);
  scene.add(root);

  // Dark scene: a neutral key light for the metal, plus cold cyan and magenta rim lights.
  scene.add(new AmbientLight(0xffffff, 0.08));
  const key = new DirectionalLight(0xffffff, 1.05);
  key.position.set(6, 12, 8);
  scene.add(key);
  // Real shadows from the key light on larger screens; phones skip them to stay smooth.
  if (shadows) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const cam = key.shadow.camera;
    cam.left = cam.bottom = -30;
    cam.right = cam.top = 30;
    cam.near = 1;
    cam.far = 60;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 3;
  }
  const rimCyan = new DirectionalLight(0x35e0ff, 0.5);
  rimCyan.position.set(-20, 6, -14);
  scene.add(rimCyan);
  const rimMagenta = new DirectionalLight(0xff3dbb, 0.45);
  rimMagenta.position.set(24, 5, -18);
  scene.add(rimMagenta);

  // Glow for the LEDs, the light strips and the signals.
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new Vector2(256, 256), 0.7, 0.45, 6);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // ---------- camera poses ----------
  const centre = (r: Rect) => new Vector3(wx(r.x + r.w / 2), 0, wz(r.y + r.h / 2));
  const poses = new Map<string | null, CameraPose>();
  poses.set(null, { pos: new Vector3(7, 15, 25), target: new Vector3(1, 0.5, -1) });
  for (const b of blocks) {
    const c = centre(b.rect);
    poses.set(b.id, {
      pos: c.clone().add(new Vector3(...b.view)),
      target: c.clone().setY(b.height * LIFT * 0.5),
    });
  }

  let active: string | null = null;
  let lid = 0;

  let width = 0;
  let height = 0;
  let labelBase = 0.85;
  let textHalf = 0.5;
  const labelPos = new Vector3();

  return {
    camera,
    render: () => composer.render(),
    resize() {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      // New buffers are expensive: skip resize events that leave the canvas as it was.
      if (w === width && h === height) return;
      width = w;
      height = h;
      renderer.setSize(w, h, false);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
      bloom.resolution.set(w / 2, h / 2);
      camera.aspect = w / h;
      // Wider field of view on narrow screens, so the blocks still fit.
      camera.fov = w < 760 ? 58 : 42;
      camera.updateProjectionMatrix();
      // Label strength on narrow screens comes from --label-alpha-narrow in global.css.
      const narrow = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--label-alpha-narrow'));
      labelBase = w < 760 && !Number.isNaN(narrow) ? narrow : 0.85;
      // Half-width of the centred text column in screen units (44rem column plus a margin).
      textHalf = Math.min(1, (352 + 48) / (w / 2));
    },
    tick(t) {
      // Slow turn of the closed chip on the first screen, settling as the lid opens.
      root.rotation.y = Math.sin(t * 0.25) * 0.28 * (1 - Math.min(lid * 1.5, 1));
      // The key light sways on the right side only, so the lid's glint never sits under the text.
      key.position.set(8 + Math.sin(t * 0.4) * 3, 12, 8);
      // Labels that land behind the section text fade back, the rest stay at full strength.
      for (const sprite of labelSprites) {
        const v = sprite.getWorldPosition(labelPos).project(camera);
        const behindText = Math.abs(v.x) < textHalf && Math.abs(v.y) < 0.8 && v.z < 1;
        const mat = sprite.material;
        const goal = behindText ? labelBase * 0.15 : labelBase;
        mat.opacity += (goal - mat.opacity) * 0.12;
      }
      board.tick(t);
      atmosphere.tick(t);
      const pos = signalGeo.getAttribute('position') as BufferAttribute;
      let i = 0;
      signalPaths.forEach((path, k) => {
        for (let j = 0; j < 2; j++) {
          const u = (t * (0.08 + k * 0.015) + j * 0.5 + k * 0.17) % 1;
          const p = path.getPointAt(u);
          pos.setXYZ(i++, p.x, p.y, p.z);
        }
      });
      pos.needsUpdate = true;

      for (const [id, { frame, fill }] of highlight) {
        const on = id === active;
        const m = frame.material as LineBasicMaterial;
        const fm = fill.material as MeshBasicMaterial;
        m.opacity += ((on ? 1 : active ? 0.3 : 0.55) - m.opacity) * 0.12;
        fm.opacity += ((on ? 0.08 + Math.sin(t * 3) * 0.03 : 0) - fm.opacity) * 0.12;
      }
    },
    setActive(id) {
      active = id;
    },
    setLid(p) {
      lid = p;
      pkg.setLid(p);
    },
    pose(id) {
      return poses.get(id) ?? poses.get(null)!;
    },
  };
}

function polyline(points: [number, number][]) {
  const path = new CurvePath<Vector3>();
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    path.add(new LineCurve3(new Vector3(wx(a[0]), 0.03, wz(a[1])), new Vector3(wx(b[0]), 0.03, wz(b[1]))));
  }
  return path;
}
