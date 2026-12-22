import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';

// Small toolkit for the parts on the board. A part is put together from simple solids, and every
// vertex carries its own colour, roughness and metalness. One material then draws them all, so a
// capacitor with ceramic, tin and solder on it still costs a single draw call.

/** Colour, roughness and metalness of a surface. */
export interface Surface {
  c: number;
  r: number;
  m: number;
}

type V3 = [number, number, number];

const colors = new Map<number, Color>();
const linear = (hex: number) => {
  let c = colors.get(hex);
  if (!c) colors.set(hex, (c = new Color(hex)));
  return c;
};

/** How dark the foot of a part gets, where it meets the board and little light arrives. */
const FOOT = 0.5;

export class Model {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private surf: number[] = [];
  private index: number[] = [];
  private frame = { x: 0, y: 0, z: 0, cos: 1, sin: 0 };

  get triangles() {
    return this.index.length / 3;
  }

  /** Builds something in a local frame: moved to (x, y, z) and turned by angle around the vertical. */
  at(x: number, y: number, z: number, angle: number, build: () => void) {
    const f = this.frame;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    this.frame = {
      x: f.x + x * f.cos + z * f.sin,
      y: f.y + y,
      z: f.z - x * f.sin + z * f.cos,
      cos: f.cos * cos - f.sin * sin,
      sin: f.sin * cos + f.cos * sin,
    };
    build();
    this.frame = f;
    return this;
  }

  private vertex(p: V3, n: V3, s: Surface, shade: number) {
    const f = this.frame;
    const c = linear(s.c);
    this.pos.push(f.x + p[0] * f.cos + p[2] * f.sin, f.y + p[1], f.z - p[0] * f.sin + p[2] * f.cos);
    this.nor.push(n[0] * f.cos + n[2] * f.sin, n[1], -n[0] * f.sin + n[2] * f.cos);
    this.col.push(c.r * shade, c.g * shade, c.b * shade);
    this.surf.push(s.r, s.m);
    return this.pos.length / 3 - 1;
  }

  /** Adds a triangle, turned so that its front side faces along the normal n. */
  private tri(a: number, b: number, c: number) {
    const p = (i: number, k: number) => this.pos[i * 3 + k]!;
    const [ux, uy, uz] = [p(b, 0) - p(a, 0), p(b, 1) - p(a, 1), p(b, 2) - p(a, 2)];
    const [vx, vy, vz] = [p(c, 0) - p(a, 0), p(c, 1) - p(a, 1), p(c, 2) - p(a, 2)];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    let facing = 0;
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) facing += this.nor[i * 3 + k]! * n[k]!;
    if (facing >= 0) this.index.push(a, b, c);
    else this.index.push(a, c, b);
  }

  private quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /**
   * Box standing on height y, centred on (x, z). The bottom is never seen, so it is left out.
   * bevel rounds the upper edges and the corners, taper pulls the top in on every side.
   */
  box(x: number, y: number, z: number, w: number, h: number, d: number, s: Surface, bevel = 0, taper = 0, foot = FOOT) {
    const [hw, hd] = [w / 2, d / 2];
    const [tw, td] = [hw - taper, hd - taper];
    const b = Math.min(bevel, h * 0.9, tw * 0.9, td * 0.9);
    const lean = Math.hypot(h, taper) || 1;
    const [ny, nh] = [taper / lean, h / lean];
    const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sz]) => {
      const nx: V3 = [sx * nh, ny, 0];
      const nz: V3 = [0, ny, sz * nh];
      return {
        top: this.vertex([x + sx * (tw - b), y + h, z + sz * (td - b)], [0, 1, 0], s, 1),
        xTop: this.vertex([x + sx * tw, y + h - b, z + sz * (td - b)], nx, s, 1),
        zTop: this.vertex([x + sx * (tw - b), y + h - b, z + sz * td], nz, s, 1),
        xLow: this.vertex([x + sx * hw, y, z + sz * (hd - b)], nx, s, foot),
        zLow: this.vertex([x + sx * (hw - b), y, z + sz * hd], nz, s, foot),
      };
    });
    const [p0, p1, p2, p3] = corners as [(typeof corners)[0], (typeof corners)[0], (typeof corners)[0], (typeof corners)[0]];
    this.quad(p0.top, p1.top, p2.top, p3.top);
    for (const [a, c] of [[p0, p1], [p3, p2]] as const) {
      this.quad(a.zTop, c.zTop, c.zLow, a.zLow);
      if (b) this.quad(a.top, c.top, c.zTop, a.zTop);
    }
    for (const [a, c] of [[p0, p3], [p1, p2]] as const) {
      this.quad(a.xTop, c.xTop, c.xLow, a.xLow);
      if (b) this.quad(a.top, c.top, c.xTop, a.xTop);
    }
    if (b)
      for (const p of corners) {
        this.tri(p.top, p.xTop, p.zTop);
        this.quad(p.xTop, p.zTop, p.zLow, p.xLow);
      }
    return this;
  }

  /**
   * Solder joint against an upright face at x: climbs h up the face and runs out by reach along
   * side (-1 or 1), in the hollow curve that molten solder leaves. d is the width of the face.
   */
  solder(x: number, side: number, d: number, h: number, reach: number, s: Surface, seg = 3) {
    const rim = Array.from({ length: seg + 1 }, (_, i) => {
      const t = (i / seg) * (Math.PI / 2);
      const [nx, ny] = [h * Math.sin(t), reach * Math.cos(t)];
      const len = Math.hypot(nx, ny);
      const n: V3 = [(side * nx) / len, ny / len, 0];
      const at = (z: number): V3 => [x + side * reach * (1 - Math.sin(t)), h * (1 - Math.cos(t)), z];
      const half = (d / 2) * (1 + 0.12 * Math.cos(t));
      const shade = 0.75 + 0.25 * (i / seg);
      return {
        back: this.vertex(at(-half), n, s, shade),
        front: this.vertex(at(half), n, s, shade),
        backSide: this.vertex(at(-half), [0, 0, -1], s, shade),
        frontSide: this.vertex(at(half), [0, 0, 1], s, shade),
      };
    });
    const heelBack = this.vertex([x, 0, -d / 2], [0, 0, -1], s, FOOT);
    const heelFront = this.vertex([x, 0, d / 2], [0, 0, 1], s, FOOT);
    for (let i = 0; i < seg; i++) {
      const [a, b] = [rim[i]!, rim[i + 1]!];
      this.quad(a.back, a.front, b.front, b.back);
      this.tri(heelBack, a.backSide, b.backSide);
      this.tri(heelFront, a.frontSide, b.frontSide);
    }
    return this;
  }

  /**
   * Turned part around a vertical axis. The profile is a list of [radius, height, surface] from the
   * bottom up and in; each surface covers the band that starts at its point.
   */
  turned(x: number, y: number, z: number, seg: number, profile: [number, number, Surface][], foot = FOOT) {
    for (let k = 0; k < profile.length - 1; k++) {
      const [r0, y0, s] = profile[k]!;
      const [r1, y1] = profile[k + 1]!;
      const len = Math.hypot(r1 - r0, y1 - y0) || 1;
      const [nr, ny] = [(y1 - y0) / len, (r0 - r1) / len];
      const shade = (h: number) => (h < 0.02 ? foot : 1);
      let last: [number, number] | null = null;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const [cos, sin] = [Math.cos(a), Math.sin(a)];
        const n: V3 = [nr * cos, ny, nr * sin];
        const cur: [number, number] = [
          this.vertex([x + r0 * cos, y + y0, z + r0 * sin], n, s, shade(y0)),
          this.vertex([x + r1 * cos, y + y1, z + r1 * sin], n, s, shade(y1)),
        ];
        if (last) {
          if (r1 > 1e-4) this.tri(last[1], cur[1], cur[0]);
          if (r0 > 1e-4) this.tri(last[1], cur[0], last[0]);
        }
        last = cur;
      }
    }
    return this;
  }

  /** Merges a ready-made geometry, such as a bent tube. */
  add(geo: BufferGeometry, s: Surface) {
    const [p, n] = [geo.getAttribute('position'), geo.getAttribute('normal')];
    const first = this.pos.length / 3;
    for (let i = 0; i < p.count; i++)
      this.vertex([p.getX(i), p.getY(i), p.getZ(i)], [n.getX(i), n.getY(i), n.getZ(i)], s, 1);
    const idx = geo.index!;
    for (let i = 0; i < idx.count; i++) this.index.push(first + idx.getX(i));
    return this;
  }

  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('surf', new Float32BufferAttribute(this.surf, 2));
    g.setIndex(this.index);
    return g;
  }
}

/** The one material for all models: roughness and metalness come from the vertices. */
export function modelMaterial() {
  const mat = new MeshStandardMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 surf;\nvarying vec2 vSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurf;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      // Moulded plastic and ceramic are satin, not glossy: half the reflection of a polished
      // surface keeps dark packages dark, while metal keeps its full shine.
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        float satin = mix(0.5, 1.0, metalnessFactor);
        material.specularColor *= satin;
        material.specularColorBlended *= satin;
        material.specularF90 *= satin;`,
      );
  };
  return mat;
}

/** A printed marking in the shared texture: its place there and its shape. */
export interface Print {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** Width divided by height. */
  aspect: number;
}

/** Everything printed on the parts. All markings share one texture and one draw call. */
export class Prints {
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private penX = 0;
  private penY = 0;
  private row = 0;
  private pos: number[] = [];
  private uvs: number[] = [];
  private index: number[] = [];

  constructor(width: number, height: number) {
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d')!;
  }

  /** Draws a marking into free space of the texture. */
  draw(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): Print {
    const { width, height } = this.canvas;
    if (this.penX + w > width) {
      this.penX = 0;
      this.penY += this.row + 4;
      this.row = 0;
    }
    const [x, y] = [this.penX, this.penY];
    this.penX += w + 4;
    this.row = Math.max(this.row, h);
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(x, y, w, h);
    this.ctx.clip();
    this.ctx.translate(x, y);
    paint(this.ctx);
    this.ctx.restore();
    return { u0: x / width, v0: 1 - (y + h) / height, u1: (x + w) / width, v1: 1 - y / height, aspect: w / h };
  }

  /** Centred lines of text, the first one larger, the way chips are laser marked. */
  text(lines: string[], opts: { w?: number; h?: number; size?: number; color?: string; dot?: boolean } = {}) {
    const { w = 160, h = 160, size = 30, color = 'rgba(178, 186, 198, 0.6)', dot = false } = opts;
    return this.draw(w, h, (ctx) => {
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const small = size * 0.68;
      const total = size + (lines.length - 1) * small * 1.35;
      let y = h / 2 - total / 2 + size / 2;
      lines.forEach((s, i) => {
        ctx.font = `600 ${i ? small : size}px "JetBrains Mono Variable", ui-monospace, monospace`;
        ctx.fillText(s, w / 2, y);
        y += (i ? small : (size + small) / 2) * 1.35;
      });
      if (dot) {
        ctx.beginPath();
        ctx.arc(w * 0.1, h * 0.1, w * 0.035, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  /** Lays a marking flat at height y, w wide, turned by angle around the vertical. */
  place(p: Print, x: number, y: number, z: number, w: number, angle = 0, d = w / p.aspect) {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const at = this.pos.length / 3;
    for (const [sx, sz, u, v] of [
      [-0.5, 0.5, p.u0, p.v0],
      [0.5, 0.5, p.u1, p.v0],
      [0.5, -0.5, p.u1, p.v1],
      [-0.5, -0.5, p.u0, p.v1],
    ] as const) {
      const [lx, lz] = [sx * w, sz * d];
      this.pos.push(x + lx * cos + lz * sin, y, z - lx * sin + lz * cos);
      this.uvs.push(u, v);
    }
    this.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }

  build(anisotropy: number) {
    const g = new BufferGeometry();
    const up = new Vector3(0, 1, 0);
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.pos.map((_, i) => up.getComponent(i % 3)), 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
    g.setIndex(this.index);
    const map = new CanvasTexture(this.canvas);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = anisotropy;
    const mesh = new Mesh(
      g,
      new MeshStandardMaterial({
        map,
        transparent: true,
        depthWrite: false,
        roughness: 0.55,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    mesh.receiveShadow = true;
    // Drawn right after the solid parts, before the lid and the glowing signals.
    mesh.renderOrder = -1;
    return mesh;
  }
}

/** Turns a quarter-turn flag into an angle and a matrix for instanced parts. */
export const placed = (out: Matrix4, x: number, y: number, z: number, r: number) =>
  out.makeRotationY(r ? Math.PI / 2 : 0).setPosition(x, y, z);
