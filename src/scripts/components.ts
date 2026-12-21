import { CatmullRomCurve3, TubeGeometry, Vector3 } from 'three';
import { Model, type Print, type Prints, type Surface } from './model';

// Electronic components, modelled on their real packages. Each small part is built once, standing
// on y = 0 around the origin with its long side along x, and then repeated all over the board.

const surface = (c: number, r: number, m = 0): Surface => ({ c, r, m });

export const S = {
  tin: surface(0xa2a7af, 0.4, 1),
  solder: surface(0x8c9199, 0.42, 1),
  gold: surface(0xe0aa52, 0.28, 1),
  copper: surface(0xc67c4a, 0.3, 1),
  steel: surface(0x949aa3, 0.3, 1),
  aluminium: surface(0xa9aeb7, 0.36, 1),
  anodised: surface(0x1a1d23, 0.4, 0.85),
  machined: surface(0x59606c, 0.26, 1),
  nickel: surface(0xb9b2a6, 0.22, 1),
  plastic: surface(0x0e1013, 0.62),
  plasticGrey: surface(0x24272d, 0.55),
  epoxy: surface(0x121316, 0.48),
  void: surface(0x020203, 0.9),
  ceramic: surface(0x94714c, 0.5),
  alumina: surface(0xcfcabd, 0.6),
  glaze: surface(0x0a0a0c, 0.3),
  ferrite: surface(0x2f3238, 0.6, 0.35),
  powder: surface(0x363a41, 0.5, 0.55),
  amber: surface(0xc27f14, 0.42),
  amberBand: surface(0x5f3806, 0.45),
  bone: surface(0xcfc8b6, 0.6),
  fr4: surface(0x0a0d12, 0.5),
  green: surface(0x12291f, 0.5, 0.1),
  underfill: surface(0x0b0908, 0.8),
} satisfies Record<string, Surface>;

/** Solder that climbs from the pad up the end of a part. dir is the side the part is on. */
function fillet(m: Model, x: number, w: number, d: number, h: number) {
  m.box(x, 0, 0, w, h, d, S.solder, 0, Math.min(w, d) * 0.3, 0.8);
}

/** Ceramic chip capacitor: ceramic body, tinned end caps, solder at both ends. */
export function chipCapacitor(w: number, h: number, d: number, bevel: number) {
  const m = new Model();
  const cap = w * 0.23;
  m.box(0, 0.015, 0, w - cap * 1.6, h - 0.015, d * 0.95, S.ceramic, bevel * 0.7);
  for (const side of [-1, 1]) {
    m.box(side * (w - cap) * 0.5, 0.01, 0, cap, h, d, S.tin, bevel);
    fillet(m, side * (w * 0.5 + 0.015), w * 0.2, d * 1.08, h * 0.4);
  }
  return m;
}

/** Chip resistor: white ceramic base, black glaze on top, tinned ends. */
export function chipResistor(w: number, h: number, d: number, bevel: number) {
  const m = new Model();
  const cap = w * 0.2;
  m.box(0, 0.01, 0, w - cap, h * 0.8, d * 0.98, S.alumina);
  m.box(0, h * 0.8, 0, w - cap * 1.7, h * 0.2, d * 0.9, S.glaze, 0, h * 0.06, 1);
  for (const side of [-1, 1]) {
    m.box(side * (w - cap) * 0.5, 0.01, 0, cap, h * 0.9, d, S.tin, bevel);
    fillet(m, side * (w * 0.5 + 0.015), w * 0.2, d * 1.08, h * 0.45);
  }
  return m;
}

/** Bent lead of a chip: out of the body, down, and flat on the pad. It points along +z. */
function lead(m: Model, x: number, z: number, angle: number, w: number, top: number, reach: number) {
  m.at(x, 0, z, angle, () => {
    m.box(0, top - 0.03, reach * 0.2, w, 0.03, reach * 0.4, S.tin, 0, 0, 1);
    m.box(0, 0.02, reach * 0.42, w, top - 0.03, 0.035, S.tin, 0, 0, 0.8);
    m.box(0, 0.01, reach * 0.72, w, 0.035, reach * 0.56, S.tin, 0, 0, 0.8);
  });
}

/** Moulded chip body: widest at the middle, where the two halves of the mould met. */
function moulded(m: Model, w: number, h: number, d: number, lift: number, s: Surface, bevel: number) {
  const lean = h * 0.12;
  m.box(0, lift, 0, w - lean * 2, h * 0.45, d - lean * 2, s, 0, -lean, 0.6);
  m.box(0, lift + h * 0.45, 0, w, h * 0.55, d, s, bevel, lean, 1);
}

/** Small transistor in a SOT-23 package. */
export function transistor() {
  const m = new Model();
  moulded(m, 0.6, 0.27, 0.36, 0.04, S.epoxy, 0.02);
  for (const [x, z] of [[-0.19, 1], [0.19, 1], [0, -1]] as const) lead(m, x, z * 0.17, z > 0 ? 0 : Math.PI, 0.1, 0.17, 0.22);
  return m;
}

/** Rectifier diode: moulded block, folded leads and a cathode band. */
export function diode() {
  const m = new Model();
  moulded(m, 0.82, 0.33, 0.54, 0.03, S.epoxy, 0.025);
  m.box(-0.26, 0.24, 0, 0.1, 0.123, 0.5, surface(0x8d9299, 0.5), 0, 0.012, 1);
  for (const side of [-1, 1]) {
    m.box(side * 0.43, 0.02, 0, 0.05, 0.17, 0.3, S.tin, 0, 0, 0.8);
    m.box(side * 0.47, 0.01, 0, 0.18, 0.035, 0.32, S.tin, 0, 0, 0.8);
  }
  return m;
}

/** Voltage regulator in a SOT-223 package: three leads in front, a wide cooling tab behind. */
export function regulator() {
  const m = new Model();
  moulded(m, 1.02, 0.38, 0.72, 0.04, S.epoxy, 0.03);
  for (const x of [-0.36, 0, 0.36]) lead(m, x, 0.35, 0, 0.13, 0.24, 0.3);
  lead(m, 0, -0.35, Math.PI, 0.5, 0.24, 0.32);
  return m;
}

/** Tantalum capacitor: amber block with a polarity band. */
export function tantalum() {
  const m = new Model();
  moulded(m, 0.68, 0.34, 0.44, 0.03, S.amber, 0.025);
  m.box(-0.22, 0.24, 0, 0.1, 0.134, 0.4, S.amberBand, 0, 0.012, 1);
  for (const side of [-1, 1]) m.box(side * 0.36, 0.01, 0, 0.1, 0.15, 0.26, S.tin, 0, 0, 0.8);
  return m;
}

/** Shielded inductor: ferrite frame with the copper winding visible around the drum core. */
export function inductor(seg: number) {
  const m = new Model();
  m.box(0, 0.02, 0, 1.06, 0.5, 1.06, S.ferrite, 0.07);
  m.turned(0, 0.52, 0, seg, [[0.45, 0.004, S.void], [0.4, 0.004, S.copper], [0.37, 0.035, S.copper], [0.31, 0.035, S.copper], [0.28, 0.004, S.ferrite], [0.28, 0.05, S.ferrite], [0.25, 0.07, S.ferrite], [0, 0.07, S.ferrite]], 1);
  for (const side of [-1, 1]) m.box(side * 0.5, 0.01, 0, 0.14, 0.12, 0.5, S.tin, 0, 0, 0.8);
  return m;
}

/** Power stage: flat chip with contacts along its edges. */
export function powerStage() {
  const m = new Model();
  m.box(0, 0.02, 0, 1.16, 0.24, 0.98, S.epoxy, 0.02);
  for (let i = 0; i < 6; i++) for (const z of [-0.5, 0.5]) m.box(-0.45 + i * 0.18, 0.01, z, 0.09, 0.08, 0.07, S.tin, 0, 0, 0.8);
  for (let i = 0; i < 4; i++) for (const x of [-0.59, 0.59]) m.box(x, 0.01, -0.3 + i * 0.2, 0.07, 0.08, 0.1, S.tin, 0, 0, 0.8);
  return m;
}

/** Power choke: pressed metal powder around the coil, with two soldered straps. */
export function choke() {
  const m = new Model();
  m.box(0, 0.06, 0, 2.06, 0.12, 2.06, S.void, 0, 0, 0.6);
  m.box(0, 0.16, 0, 2.2, 1.54, 2.2, S.powder, 0.11, 0.03);
  for (const side of [-1, 1]) {
    m.box(0, 0.01, side * 1.09, 0.9, 0.42, 0.06, S.tin, 0.02, 0, 0.6);
    m.box(0, 0.01, side * 1.15, 1, 0.1, 0.16, S.solder, 0, 0.05, 0.8);
  }
  return m;
}

/** Solid capacitor: aluminium can, crimped above the rubber seal, rounded at the top. */
export function canCapacitor(seg: number) {
  const m = new Model();
  const a = S.aluminium;
  m.box(0, 0, 0, 1.06, 0.1, 1.06, S.plastic, 0.03);
  m.turned(0, 0, 0, seg, [
    [0.47, 0.1, a],
    [0.47, 0.17, a],
    [0.43, 0.2, a],
    [0.43, 0.24, a],
    [0.48, 0.28, a],
    [0.48, 1.19, a],
    [0.465, 1.235, a],
    [0.435, 1.25, a],
    [0.415, 1.235, a],
    [0, 1.235, a],
  ]);
  for (const side of [-1, 1]) m.box(side * 0.53, 0.01, 0, 0.16, 0.04, 0.3, S.tin, 0, 0, 0.8);
  return m;
}

// ---------- one-off parts, built straight into the board ----------

export type ChipKind = 'qfp' | 'qfn' | 'soic';

/** Larger chip with contacts on four sides, or on two for the narrow package. */
export function chip(m: Model, prints: Prints, mark: Print, kind: ChipKind, x: number, y: number, z: number, w: number, d: number) {
  m.at(x, y, z, 0, () => {
    const flat = kind === 'qfn';
    const [bw, bd] = flat ? [w * 0.94, d * 0.94] : [w * 0.82, kind === 'soic' ? d * 0.96 : d * 0.82];
    if (flat) m.box(0, 0.02, 0, bw, 0.26, bd, S.epoxy, 0.025);
    else moulded(m, bw, 0.3, bd, 0.05, S.epoxy, 0.03);
    const pitch = 0.2;
    const side = (len: number, off: number, angle: number) => {
      const n = Math.floor((len * 0.88) / pitch);
      m.at(0, 0, 0, angle, () => {
        for (let i = 0; i < n; i++) {
          const at = (i - (n - 1) / 2) * pitch;
          if (flat) m.box(at, 0.01, off, 0.1, 0.07, 0.08, S.tin, 0, 0, 0.8);
          else lead(m, at, off - 0.02, 0, 0.09, 0.2, 0.3);
        }
      });
    };
    side(bd, bw / 2, Math.PI / 2);
    side(bd, bw / 2, -Math.PI / 2);
    if (kind !== 'soic') {
      side(bw, bd / 2, 0);
      side(bw, bd / 2, Math.PI);
    }
    // Moulding dimple next to pin 1.
    m.turned(-bw / 2 + 0.25, flat ? 0.281 : 0.351, -bd / 2 + 0.25, 12, [[0.08, 0, S.void], [0, 0, S.void]], 1);
  });
  const size = Math.min(w, d * mark.aspect) * 0.72;
  prints.place(mark, x, y + (kind === 'qfn' ? 0.283 : 0.353), z, size);
}

/** Domed screw with a cross recess and a washer. */
export function screw(m: Model, x: number, y: number, z: number, r: number, seg: number, s = S.nickel) {
  m.turned(x, y, z, seg, [[r * 1.5, 0, s], [r * 1.5, r * 0.18, s], [r, r * 0.18, s], [r, r * 0.5, s], [r * 0.75, r * 0.72, s], [0, r * 0.78, s]], 0.7);
  for (const a of [0.4, 0.4 + Math.PI / 2]) m.at(x, y + r * 0.7, z, a, () => m.box(0, 0, 0, r * 1.05, r * 0.1, r * 0.22, S.void, 0, 0, 1));
}

/**
 * Finned heatsink, len along x and depth along z. Every fin is cut across twice and steps down
 * towards the front, with the cuts left in bare metal.
 */
export function heatsink(m: Model, x: number, y: number, z: number, angle: number, len: number, depth: number, height: number, pitch: number, seg: number) {
  m.at(x, y, z, angle, () => {
    m.box(0, 0.12, 0, len, 0.5, depth, S.anodised, 0.08);
    m.box(0, 0.62, 0, len - 0.3, 0.05, depth - 0.3, S.machined, 0, 0, 1);
    const n = Math.floor((len - 2.4) / pitch);
    const rows = [
      { at: -0.33, size: 0.3, h: 1 },
      { at: 0.01, size: 0.32, h: 0.94 },
      { at: 0.335, size: 0.27, h: 0.74 },
    ];
    for (let i = 0; i < n; i++) {
      const fx = (i - (n - 1) / 2) * pitch;
      for (const row of rows) {
        const h = (height - 0.62) * row.h;
        m.box(fx, 0.62, row.at * depth, pitch * 0.42, h - 0.05, row.size * depth, S.anodised, 0, 0.02, 0.35);
        m.box(fx, 0.57 + h, row.at * depth, pitch * 0.42 - 0.04, 0.05, row.size * depth - 0.04, S.machined, 0, 0.012, 1);
      }
    }
    for (const side of [-1, 1]) for (const end of [-1, 1]) screw(m, side * (len / 2 - 0.55), 0.62, end * depth * 0.3, 0.26, seg);
  });
}

/** Heat pipe through the given points. */
export function pipe(m: Model, points: [number, number, number][], r: number, s: Surface, steps: number, seg: number) {
  const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), false, 'catmullrom', 0.35);
  m.add(new TubeGeometry(curve, steps, r, seg), s);
}

/** Slot for a memory stick, length along z: ribbed body, two rows of contacts, a key and latches. */
export function memorySlot(m: Model, x: number, y: number, z: number, len: number, body: Surface, pitch: number) {
  m.at(x, y, z, 0, () => {
    m.box(0, 0, 0, 0.86, 0.5, len, body, 0.03);
    for (const side of [-1, 1]) {
      m.box(side * 0.29, 0.5, 0, 0.22, 0.6, len, body, 0.04, 0, 0.7);
      for (let k = 0; k < len / 1.4; k++) m.box(side * 0.43, 0.1, -len / 2 + 0.7 + k * 1.4, 0.07, 0.75, 0.16, body, 0, 0, 0.6);
    }
    m.box(0, 0.5, 0, 0.36, 0.05, len, S.void, 0, 0, 1);
    // Key that only lets the right kind of stick in, a little off the middle.
    m.box(0, 0.5, len * 0.06, 0.4, 0.54, 0.35, body, 0, 0, 1);
    for (let k = pitch; k < len - pitch; k += pitch) {
      const at = k - len / 2;
      if (Math.abs(at - len * 0.06) < 0.35) continue;
      for (const side of [-1, 1]) m.box(side * 0.15, 0.55, at, 0.07, 0.42, pitch * 0.45, S.gold, 0, 0, 0.35);
    }
    for (const end of [-1, 1])
      m.at(0, 0, end * (len / 2 + 0.38), end > 0 ? 0 : Math.PI, () => {
        m.box(0, 0, 0, 1, 0.9, 0.8, S.plasticGrey, 0.05);
        for (const side of [-1, 1]) m.box(side * 0.36, 0.9, 0, 0.2, 0.55, 0.62, S.plasticGrey, 0.05, 0, 0.8);
        // The latch leans outwards and has a ridged thumb rest.
        m.box(0, 0.55, 0.14, 0.44, 1.05, 0.42, body, 0.05, 0.03, 0.6);
        for (let k = 0; k < 3; k++) m.box(0, 1.6, 0.02 + k * 0.11, 0.36, 0.03, 0.05, body, 0, 0, 1);
      });
  });
}

/** Expansion slot, length along x: steel shell pinned to the board around a plastic body. */
export function expansionSlot(m: Model, x: number, y: number, z: number, len: number, pitch: number) {
  m.at(x, y, z, 0, () => {
    m.box(0, 0, 0, len, 0.55, 0.9, S.plastic, 0.03);
    for (const side of [-1, 1]) {
      m.box(0, 0.55, side * 0.29, len, 0.6, 0.24, S.plastic, 0.03, 0, 0.7);
      m.box(0, 0.06, side * 0.52, len - 0.4, 1.02, 0.06, S.steel, 0.02, 0, 0.55);
      m.box(0, 1.08, side * 0.46, len - 0.4, 0.06, 0.18, S.steel, 0.02, 0, 1);
      for (let k = 0; k < len / 2.6; k++) {
        const at = -len / 2 + 1.3 + k * 2.6;
        m.box(at, 0.02, side * 0.56, 0.5, 0.5, 0.05, S.steel, 0.02, 0, 0.7);
        m.box(at + 1.3, 0.62, side * 0.555, 0.7, 0.14, 0.012, S.void, 0, 0, 1);
      }
    }
    m.box(0, 0.55, 0, len, 0.05, 0.36, S.void, 0, 0, 1);
    m.box(-len * 0.35, 0.55, 0, 0.45, 0.55, 0.4, S.plastic, 0, 0, 1);
    for (let k = pitch; k < len - pitch; k += pitch) {
      const at = k - len / 2;
      if (Math.abs(at + len * 0.35) < 0.4) continue;
      for (const side of [-1, 1]) m.box(at, 0.6, side * 0.14, pitch * 0.45, 0.4, 0.07, S.gold, 0, 0, 0.35);
    }
    // Retention clip at the far end.
    m.box(len / 2 + 0.45, 0, 0, 0.9, 0.7, 1, S.plasticGrey, 0.06);
    m.box(len / 2 + 0.6, 0.7, 0, 0.35, 0.8, 0.8, S.plasticGrey, 0.08, 0.04, 0.8);
  });
}

/** Power connector with a grid of deep square cells and a pin in each. */
export function powerSocket(m: Model, x: number, y: number, z: number, angle: number, cols: number, rows: number) {
  const cell = 0.95;
  const [w, d] = [cols * cell + 0.15, rows * cell + 0.15];
  m.at(x, y, z, angle, () => {
    m.box(0, 0, 0, w + 0.1, 0.35, d + 0.1, S.plastic, 0.03);
    m.box(0, 0.35, 0, w - 0.02, 0.5, d - 0.02, S.void, 0, 0, 1);
    for (let i = 0; i <= cols; i++) m.box((i - cols / 2) * cell, 0.35, 0, 0.15, 1.4, d, S.plastic, 0.03, 0, 0.5);
    for (let j = 0; j <= rows; j++) m.box(0, 0.35, (j - rows / 2) * cell, w, 1.4, 0.15, S.plastic, 0.03, 0, 0.5);
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) m.box((i - (cols - 1) / 2) * cell, 0.85, (j - (rows - 1) / 2) * cell, 0.2, 0.62, 0.2, S.gold, 0, 0.03, 0.3);
    // Catch for the plug.
    m.box(0, 0.6, d / 2 + 0.08, 1.1, 1.05, 0.16, S.plastic, 0.03, 0, 0.8);
    m.box(0, 1.35, d / 2 + 0.22, 0.8, 0.16, 0.18, S.plastic, 0.03, 0, 0.8);
  });
}

/** Fan header: a keyed housing with bare pins. */
export function fanHeader(m: Model, x: number, y: number, z: number, pins: number, s: Surface) {
  const w = pins * 0.34 + 0.2;
  m.at(x, y, z, 0, () => {
    m.box(0, 0, 0, w, 0.32, 0.72, s, 0.03);
    m.box(0, 0.32, -0.3, w * 0.62, 0.55, 0.12, s, 0.03, 0, 0.9);
    for (let i = 0; i < pins; i++) m.box((i - (pins - 1) / 2) * 0.34, 0.3, 0.04, 0.1, 0.75, 0.1, S.gold, 0, 0.02, 0.7);
  });
}

/** Block of pins in two rows, as used for front panel and debug connectors. */
export function pinHeader(m: Model, x: number, y: number, z: number, angle: number, cols: number) {
  m.at(x, y, z, angle, () => {
    for (let i = 0; i < cols; i++)
      for (const j of [-0.17, 0.17]) {
        m.box((i - (cols - 1) / 2) * 0.34, 0, j, 0.32, 0.26, 0.32, S.plastic, 0, 0.03, 0.6);
        m.box((i - (cols - 1) / 2) * 0.34, 0.26, j, 0.09, 0.6, 0.09, S.gold, 0, 0.015, 0.8);
      }
  });
}

/** Drive port lying on the board with its opening towards +x. */
export function drivePort(m: Model, x: number, y: number, z: number) {
  m.at(x, y, z, 0, () => {
    for (const lift of [0, 0.62]) {
      m.box(0, lift, 0, 2.6, 0.12, 1.7, S.plasticGrey, 0.02);
      for (const side of [-1, 1]) m.box(0, lift + 0.1, side * 0.78, 2.6, 0.5, 0.14, S.plasticGrey, 0, 0, 0.8);
      m.box(0.15, lift + 0.28, 0, 2.2, 0.1, 1.1, S.plastic, 0, 0, 1);
      for (let i = 0; i < 7; i++) m.box(0.3, lift + 0.38, -0.45 + i * 0.15, 1.9, 0.02, 0.06, S.gold, 0, 0, 1);
    }
    m.box(0, 1.24, 0, 2.6, 0.12, 1.7, S.plasticGrey, 0.03, 0, 0.9);
    m.box(-1.2, 0, 0, 0.3, 1.3, 1.7, S.plasticGrey, 0.03);
  });
}
