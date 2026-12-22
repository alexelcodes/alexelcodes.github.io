import { BackSide, Mesh, Scene, ShaderMaterial, SphereGeometry } from 'three';

// The light studio that every surface reflects: a dark room with soft boxes, the way product
// shots are lit. It is rendered into the reflection map once at start and costs nothing later.

/** A soft box: where it hangs (degrees), its half size (degrees), brightness and colour. */
interface SoftBox {
  turn: number;
  up: number;
  w: number;
  h: number;
  power: number;
  tint?: [number, number, number];
}

const BOXES: SoftBox[] = [
  // Large overhead box behind the subject. It hangs above the angle the camera sees mirrored in
  // flat tops, so they catch only its soft lower edge: a gradient instead of an even white.
  { turn: 180, up: 66, w: 60, h: 20, power: 4.2 },
  // Long low strip behind: a crisp line along bevels and rounded metal edges.
  { turn: 195, up: 9, w: 70, h: 3.5, power: 5, tint: [0.86, 0.93, 1] },
  // Side boxes give round parts a bright edge on both sides and a dark core between them.
  { turn: -82, up: 34, w: 12, h: 26, power: 4, tint: [0.84, 0.92, 1] },
  { turn: 84, up: 30, w: 10, h: 24, power: 4.4, tint: [1, 0.95, 0.89] },
  // Fill from the camera side, so walls facing the viewer keep their shape.
  { turn: 0, up: 34, w: 55, h: 18, power: 1.5 },
];

const f = (n: number) => n.toFixed(4);

export function createStudio() {
  const rad = Math.PI / 180;
  const boxes = BOXES.map(
    ({ turn, up, w, h, power, tint = [1, 1, 1] }) =>
      `light += softBox(d, ${f(turn * rad)}, ${f(up * rad)}, vec2(${f(w * rad)}, ${f(h * rad)})) * ${f(power)} * vec3(${tint.map(f).join(', ')});`,
  ).join('\n');
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 dir;
      void main() {
        dir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 dir;
      // Turns the direction into the frame of the box, then fades it out at the edges.
      float softBox(vec3 d, float turn, float up, vec2 size) {
        float c = cos(turn), s = sin(turn);
        vec3 p = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
        float cu = cos(up), su = sin(up);
        p = vec3(p.x, p.y * cu - p.z * su, p.y * su + p.z * cu);
        vec2 a = vec2(atan(p.x, p.z), asin(clamp(p.y, -1.0, 1.0)));
        vec2 e = smoothstep(size * 1.15, size * 0.7, abs(a));
        // Brighter towards the top, like a real box with the lamp behind its upper half.
        return e.x * e.y * mix(0.7, 1.15, clamp(a.y / size.y * 0.5 + 0.5, 0.0, 1.0));
      }
      void main() {
        vec3 d = normalize(dir);
        vec3 light = mix(vec3(0.05, 0.06, 0.085), vec3(0.26, 0.29, 0.36), smoothstep(-0.25, 0.9, d.y));
        ${boxes}
        gl_FragColor = vec4(light, 1.0);
      }`,
  });
  const scene = new Scene();
  scene.add(new Mesh(new SphereGeometry(10, 48, 32), material));
  return scene;
}
