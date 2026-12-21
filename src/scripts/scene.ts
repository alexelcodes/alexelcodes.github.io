import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DirectionalLight,
  FogExp2,
  Group,
  HalfFloatType,
  Mesh,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createDie, labelSprites, wx, wz, LIFT } from './die';
import { createPackage } from './package';
import { createBoard } from './board';
import { createAtmosphere } from './atmosphere';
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
