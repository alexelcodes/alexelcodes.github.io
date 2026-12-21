import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Points,
  PointsMaterial,
  SRGBColorSpace,
} from 'three';

// Background around the board: a cold glow far behind it and dust floating in the light.

function glowTexture(stops: [number, string][]) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function glow(w: number, h: number, stops: [number, string][], x: number, y: number, z: number) {
  const m = new Mesh(
    new PlaneGeometry(w, h),
    new MeshBasicMaterial({
      map: glowTexture(stops),
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: AdditiveBlending,
      toneMapped: false,
    }),
  );
  m.position.set(x, y, z);
  // Drawn first and without depth test, so it acts as a painted backdrop behind everything.
  m.renderOrder = -10;
  (m.material as MeshBasicMaterial).depthTest = false;
  return m;
}

export function createAtmosphere() {
  const group = new Group();

  // Wide blue-violet haze behind the board, with a smaller magenta spill to the right.
  group.add(
    glow(150, 60, [
      [0, 'rgba(60, 80, 190, 0.34)'],
      [0.5, 'rgba(50, 40, 130, 0.1)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ], 4, 2, -62),
  );
  group.add(
    glow(70, 34, [
      [0, 'rgba(200, 50, 170, 0.13)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ], 40, 2, -50),
  );
  group.add(
    glow(60, 30, [
      [0, 'rgba(40, 190, 230, 0.1)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ], -40, 2, -46),
  );

  // Dust: slow drifting specks above the board.
  const COUNT = 700;
  const box = { x0: -45, x1: 55, y0: -1, y1: 16, z0: -40, z1: 30 };
  const pos = new Float32Array(COUNT * 3);
  const speed = new Float32Array(COUNT);
  let seed = 3;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < COUNT; i++) {
    pos[i * 3] = box.x0 + rand() * (box.x1 - box.x0);
    pos[i * 3 + 1] = box.y0 + rand() * (box.y1 - box.y0);
    pos[i * 3 + 2] = box.z0 + rand() * (box.z1 - box.z0);
    speed[i] = 0.05 + rand() * 0.15;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  const dust = new Points(
    geo,
    new PointsMaterial({
      size: 0.09,
      color: 0x9fb8ff,
      map: glowTexture([
        [0, 'rgba(255,255,255,1)'],
        [1, 'rgba(255,255,255,0)'],
      ]),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  );
  dust.frustumCulled = false;
  group.add(dust);

  let last = 0;
  return {
    group,
    tick(t: number) {
      const dt = Math.min(t - last, 0.1);
      last = t;
      for (let i = 0; i < COUNT; i++) {
        const s = speed[i]!;
        let y = pos[i * 3 + 1]! + s * dt;
        if (y > box.y1) y = box.y0;
        pos[i * 3 + 1] = y;
        pos[i * 3] = pos[i * 3]! + Math.sin(t * 0.3 + i) * s * dt * 0.6;
      }
      geo.attributes.position!.needsUpdate = true;
    },
  };
}
