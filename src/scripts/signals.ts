import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial } from 'three';

// Light running along copper. Every trace gets one flat strip that follows its corners; the
// graphics card works out where the light is, so nothing has to be updated between frames.
// The strip carries a thin bright line, as wide as the copper, and a faint glow on its surroundings.

export interface Signal {
  /** Corners of the trace, [x, z] in millimetres. */
  path: [number, number][];
  color: Color;
  /** Millimetres per second. */
  speed: number;
  /** Where the light starts, in millimetres. */
  offset: number;
  /** Distance between two lights on the same trace. */
  gap: number;
}

export interface SignalStyle {
  /** Height of the strip above the origin. */
  y: number;
  /** Width of the bright line. */
  line: number;
  /** Width of the glow around it. */
  glow: number;
  /** Length of the fading tail. */
  tail: number;
  /** Brightness of the line and of the glow. */
  power: [line: number, glow: number];
}

const vertexShader = /* glsl */ `
  attribute vec4 run;    // distance along the trace, middle of this piece, half its length, trace length
  attribute vec3 motion; // speed, offset, gap
  attribute vec3 tint;
  attribute float side;
  uniform float time;
  uniform float tail;
  uniform float front;
  varying float vBehind;
  varying float vSide;
  varying float vEnds;
  varying vec3 vTint;
  void main() {
    float head = time * motion.x + motion.y;
    // How far this piece is behind the light, kept the same for all its corners.
    float middle = mod(head - run.y + front + run.z, motion.z) - front - run.z;
    vBehind = middle + run.y - run.x;
    vSide = side;
    vTint = tint;
    // Lights appear and leave softly at both ends of the trace.
    vEnds = min(run.x, run.w - run.x);
    // Pieces without light shrink to a point and cost nothing to draw.
    bool dark = middle - run.z > tail;
    gl_Position = dark ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float tail;
  uniform float front;
  uniform float line;
  uniform vec2 power;
  varying float vBehind;
  varying float vSide;
  varying float vEnds;
  varying vec3 vTint;
  void main() {
    float along = clamp(1.0 - vBehind / tail, 0.0, 1.0);
    float light = smoothstep(-front, front, vBehind) * along * along * along * along * smoothstep(0.0, front * 2.0, vEnds);
    float across = abs(vSide);
    // Far away the line gets thinner than a pixel: keep it a pixel wide and dim it instead.
    float pixel = fwidth(vSide);
    float width = max(line, pixel);
    float core = (1.0 - smoothstep(width - pixel, width + pixel, across)) * line / width;
    float glow = (1.0 - across) * (1.0 - across) * (1.0 - across);
    // The hottest part turns towards white, as bright light does.
    vec3 hot = mix(vTint, vec3(1.0), 0.4 * light * light * light);
    gl_FragColor = vec4(hot * core * light * power.x + vTint * glow * light * power.y, 1.0);
  }
`;

export function createSignals(signals: Signal[], style: SignalStyle) {
  const [position, run, motion, tint, side, index]: number[][] = [[], [], [], [], [], []];
  const half = style.glow / 2;
  const piece = style.tail / 3;

  for (const s of signals) {
    const dirs = s.path.slice(1).map(([x, z], i) => {
      const [dx, dz] = [x - s.path[i]![0], z - s.path[i]![1]];
      const len = Math.hypot(dx, dz) || 1;
      return { x: dx / len, z: dz / len, len };
    });
    const total = dirs.reduce((sum, d) => sum + d.len, 0);
    // Sideways direction at every corner, so two pieces of the strip meet without a gap.
    const across = s.path.map((_, i) => {
      const a = dirs[Math.max(i - 1, 0)]!;
      const b = dirs[Math.min(i, dirs.length - 1)]!;
      const [x, z] = [-(a.z + b.z), a.x + b.x];
      const k = Math.min(2 / Math.max(x * x + z * z, 0.001), 2);
      return [x * k, z * k] as const;
    });
    let start = 0;
    dirs.forEach((d, i) => {
      const [ax, az] = s.path[i]!;
      const cuts = Math.max(Math.ceil(d.len / piece), 1);
      // Inside a straight run the strip is square; only its ends follow the corners.
      const inner = [-d.z, d.x] as const;
      const reach = Math.min(half * 1.5, d.len / 2);
      const stops = [0, reach];
      for (let c = 1; c < cuts; c++) if ((c / cuts) * d.len > reach && (c / cuts) * d.len < d.len - reach) stops.push((c / cuts) * d.len);
      if (d.len - reach > reach) stops.push(d.len - reach);
      stops.push(d.len);
      for (let c = 0; c < stops.length - 1; c++) {
        const [from, to] = [stops[c]!, stops[c + 1]!];
        const base = side.length;
        for (const at of [from, to]) {
          const n = at === 0 ? across[i]! : at === d.len ? across[i + 1]! : inner;
          for (const e of [-1, 1]) {
            position.push(ax + d.x * at + n[0] * half * e, style.y, az + d.z * at + n[1] * half * e);
            run.push(start + at, start + (from + to) / 2, (to - from) / 2, total);
            motion.push(s.speed, s.offset, s.gap);
            tint.push(s.color.r, s.color.g, s.color.b);
            side.push(e);
          }
        }
        index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
      start += d.len;
    });
  }

  const geo = new BufferGeometry();
  for (const [name, data, size] of [['position', position, 3], ['run', run, 4], ['motion', motion, 3], ['tint', tint, 3], ['side', side, 1]] as const)
    geo.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  geo.setIndex(index);

  const uniforms = {
    time: { value: 0 },
    tail: { value: style.tail },
    front: { value: style.tail * 0.05 },
    line: { value: style.line / style.glow },
    power: { value: style.power },
  };
  const mesh = new Mesh(
    geo,
    new ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide }),
  );
  mesh.frustumCulled = false;
  return {
    mesh,
    tick(t: number) {
      uniforms.time.value = t;
    },
  };
}
