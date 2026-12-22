import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Group,
  Mesh,
  Points,
  PointsMaterial,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
} from 'three';

// Background around the board: a soft light behind it and dust floating in the light.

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

/**
 * The backdrop: one wide studio light behind the board. It is brightest right at the far edge and
 * fades upwards, so the board stands out against it from every camera position. The height is
 * measured where the view leaves an imaginary round wall just outside the board.
 */
function backdrop() {
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        // Pinned to the far end of the view, so it only fills what nothing else covers.
        gl_Position = (projectionMatrix * viewMatrix * world).xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      const float WALL = 46.0;
      const vec2 CENTRE = vec2(5.0, -2.0);

      void main() {
        vec3 dir = normalize(vWorld - cameraPosition);
        vec2 from = cameraPosition.xz - CENTRE;
        float a = max(dot(dir.xz, dir.xz), 1e-4);
        float b = dot(from, dir.xz);
        float t = (-b + sqrt(max(b * b - a * (dot(from, from) - WALL * WALL), 0.0))) / a;
        float up = max(cameraPosition.y + dir.y * t + 1.3, 0.0);
        vec2 side = (from + dir.xz * t) / WALL;

        // Strongest behind the board, weaker around the sides.
        float back = 0.2 + 0.8 * smoothstep(0.1, 1.0, -side.y);
        vec3 near = mix(vec3(0.010, 0.032, 0.088), vec3(0.028, 0.022, 0.088), smoothstep(-0.8, 0.8, side.x));
        vec3 far = vec3(0.005, 0.011, 0.038);
        vec3 color = vec3(0.0022, 0.0032, 0.0075);
        color += back * (near * exp(-up / 6.5) + far * exp(-up / 20.0));

        // Fine grain hides the steps a dark gradient would show on the screen.
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
        color += grain * (0.0005 + color * 0.03);
        gl_FragColor = vec4(max(color, 0.0), 1.0);
      }
    `,
  });
  const m = new Mesh(new SphereGeometry(95, 24, 16), material);
  // Drawn after the solid parts: the pixels they cover are skipped.
  m.renderOrder = 5;
  m.frustumCulled = false;
  return m;
}

export function createAtmosphere() {
  const group = new Group();

  group.add(backdrop());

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
