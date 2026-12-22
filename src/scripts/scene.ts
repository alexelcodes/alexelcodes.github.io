import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DirectionalLight,
  FogExp2,
  Group,
  HalfFloatType,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
} from 'three';
import { createDie, callouts, wx, wz, LIFT } from './die';
import { createPackage } from './package';
import { createBoard } from './board';
import { createAtmosphere } from './atmosphere';
import { createStudio } from './studio';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { blocks, type Rect } from '../data/die';

export interface CameraPose {
  pos: Vector3;
  target: Vector3;
}

export interface Chip {
  render(): void;
  resize(): void;
  /** Draws fewer pixels from now on, for graphics cards that cannot keep up. */
  lighten(): void;
  /** Called every frame with the elapsed time in seconds. */
  tick(t: number): void;
  setActive(id: string | null): void;
  /** Lid opening, 0 = closed, 1 = gone. Also fades out the idle spin. */
  setLid(p: number): void;
  pose(id: string | null): CameraPose;
  camera: PerspectiveCamera;
}

/** The most pixels to draw per frame. Large sharp screens would ask for twice as many, and the
 *  graphics card could not keep every frame on time. The page text is not affected. */
const MAX_PIXELS = 2.9e6;

/** Height of a block name with its margins, in pixels: on wide screens and on phones. */
const NAME_HEIGHT = [27, 22] as const;

export function createChip(canvas: HTMLCanvasElement): Chip {
  const shadows = window.innerWidth >= 760;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new Scene();
  // Deep blue fog, so the far edge of the board melts into the haze behind it.
  scene.fog = new FogExp2(0x0a0e1e, 0.018);
  scene.background = new Color(0x0a0e1e);
  // Soft studio reflections for the metal lid and the glossy silicon, generated in code.
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(createStudio(), 0.015).texture;
  pmrem.dispose();

  const camera = new PerspectiveCamera(42, 1, 0.05, 200);

  const die = createDie();
  scene.add(die.group);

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

  // A material only listens to its own reflection strength when it holds the map itself.
  root.traverse((o) => {
    if (o instanceof Mesh && o.material instanceof MeshStandardMaterial) o.material.envMap = scene.environment;
  });

  // Dark scene: a neutral key light for the metal, plus cold cyan and magenta rim lights.
  scene.add(new AmbientLight(0xffffff, 0.08));
  const key = new DirectionalLight(0xffffff, 1.05);
  key.position.set(6, 12, 8);
  scene.add(key);
  // Real shadows from the key light on larger screens; phones skip them to stay smooth.
  if (shadows) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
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
  // The scene is drawn into a buffer first, so edges are smoothed there. Phones skip that:
  // their pixels are too small for the steps to show.
  const composer = new EffectComposer(renderer, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: shadows ? 4 : 0 }));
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

  let lid = 0;
  let time = 0;
  let sway = 0;
  let shadowsMove = true;

  let width = 0;
  let height = 0;
  /** Pixels this graphics card has shown it can handle; 0 until it falls behind. */
  let budget = 0;
  // Page elements the block names must not run into.
  const content = document.querySelectorAll('.hud > *, .section > *');
  const names = callouts.map((c) => ({ ...c, shown: false, strength: 0 }));
  for (const n of names) n.text.frustumCulled = n.line.frustumCulled = n.dot.frustumCulled = false;
  let nameHeight: number = NAME_HEIGHT[0];
  let frame = 0;
  let last = 0;
  const labelPos = new Vector3();

  /** Shows only the names that stand free: off the page text, off each other and fully on screen. */
  function placeNames() {
    const taken: { left: number; right: number; top: number; bottom: number }[] = [];
    if (lid > 0.6)
      for (const el of content) {
        const r = el.getBoundingClientRect();
        if (r.width && r.bottom > 0 && r.top < height) taken.push(r);
      }
    for (const n of names) {
      const v = n.text.getWorldPosition(labelPos).project(camera);
      const [x, y] = [((v.x + 1) / 2) * width, ((1 - v.y) / 2) * height];
      const half = (nameHeight * n.ratio) / 2;
      const box = { left: x - half, right: x + half, top: y - nameHeight * 1.1, bottom: y + 14 };
      const gap = 8;
      n.shown =
        lid > 0.6 && v.z < 1 && box.left > gap && box.right < width - gap && box.top > gap && box.bottom < height - gap &&
        !taken.some((r) => box.left < r.right + gap && box.right > r.left - gap && box.top < r.bottom + gap && box.bottom > r.top - gap);
      if (n.shown) taken.push(box);
    }
  }

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    // New buffers are expensive: skip resize events that leave the canvas as it was.
    if (w === width && h === height) return;
    width = w;
    height = h;
    const sharpest = Math.min(window.devicePixelRatio, 2);
    const pixels = budget || Math.max(MAX_PIXELS, w * h);
    renderer.setPixelRatio(Math.min(sharpest, Math.sqrt(pixels / (w * h))));
    renderer.setSize(w, h, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    bloom.resolution.set(w / 2, h / 2);
    camera.aspect = w / h;
    // Wider field of view on narrow screens, so the blocks still fit.
    camera.fov = w < 760 ? 58 : 42;
    camera.updateProjectionMatrix();
    // The names keep one size on the screen, whatever the distance.
    nameHeight = NAME_HEIGHT[w < 760 ? 1 : 0];
    const unit = 2 / (h * camera.projectionMatrix.elements[5]!);
    for (const { text, dot, ratio } of names) {
      text.scale.set(nameHeight * ratio * unit, nameHeight * unit, 1);
      dot.scale.setScalar(6 * unit);
    }
  }

  return {
    camera,
    render: () => composer.render(),
    resize,
    lighten() {
      budget = canvas.width * canvas.height * 0.8;
      width = 0;
      resize();
    },
    tick(t) {
      // Slow turn of the closed chip on the first screen, settling as the lid opens.
      root.rotation.y = Math.sin(t * 0.25) * 0.28 * (1 - Math.min(lid * 1.5, 1));
      // The key light sways on the right side only, so the lid's glint never sits under the text.
      // It comes to rest while the lid lifts off. With nothing left to move the shadows, they are
      // drawn one last time and then kept, which halves the triangles during the long flights.
      sway += (t - time) * 0.4 * (1 - lid);
      time = t;
      key.position.set(8 + Math.sin(sway) * 3, 12, 8);
      const moving = lid < 1;
      if (shadowsMove && !moving) renderer.shadowMap.needsUpdate = true;
      renderer.shadowMap.autoUpdate = shadowsMove = moving;
      // The very first picture includes every name, still fully transparent. Otherwise the graphics
      // card would prepare them when they first show up, in the middle of the lid's opening.
      const first = frame === 0;
      if (frame++ % 6 === 0) placeNames();
      const now = performance.now();
      const fade = 1 - Math.exp((last - now) / 180);
      last = now;
      for (const n of names) {
        n.strength += ((n.shown ? 1 : 0) - n.strength) * fade;
        n.text.visible = n.line.visible = n.dot.visible = first || n.strength > 0.01;
        // Kept quiet: the names are part of the background.
        n.text.material.opacity = n.strength * 0.85;
        n.dot.material.opacity = n.strength * 0.65;
        n.line.material.opacity = n.strength * 0.5;
      }
      board.tick(t);
      atmosphere.tick(t);
      die.tick(t);
    },
    setActive(id) {
      die.setActive(id);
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
