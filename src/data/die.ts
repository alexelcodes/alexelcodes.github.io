// Floorplan of the SoC die and the content of every section.
// Coordinates are in die units: the die is 1000 x 1000 units (10 x 10 mm).
// The same data drives the 3D model, the camera path and the page sections,
// so moving or editing a block here updates all of them.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Project {
  title: string;
  summary: string;
  tags: string[];
  url: string;
}

/** Camera offset from the block centre, in millimetres (x right, y up, z towards the viewer). */
export type CameraOffset = [number, number, number];

export interface Block {
  id: string;
  /** Instance name, as a layout tool would show it. */
  inst: string;
  /** Human-readable block name. */
  name: string;
  rect: Rect;
  /** Visual texture drawn inside the block. */
  kind: 'cpu' | 'sram' | 'fpga' | 'gpu' | 'io';
  /** Layer colour used for the block, as in a layout editor. */
  color: string;
  /** Block height above the die surface, in die units. */
  height: number;
  /** Where the camera sits when this section is on screen. */
  view: CameraOffset;
  /** Short spec lines shown under the section text. */
  specs?: { k: string; v: string }[];
  /** Section heading shown when the camera enters the block. */
  title: string;
  lead: string;
  body?: string[];
  list?: string[];
  projects?: Project[];
  links?: { label: string; url: string }[];
}

export const DIE_SIZE = 1000;
/** Die units per millimetre: the die is 10 x 10 mm. */
export const UNITS_PER_MM = 100;

/** Classic layout-editor layer colours, one per metal layer. */
export const LAYER = {
  m1: '#4d8dff',
  m2: '#d65cf2',
  m3: '#f2cf4a',
  m4: '#3fd7e6',
  m5: '#ff8a4c',
  copper: '#e0915f',
} as const;

const GITHUB = 'https://github.com/alexelcodes';

export const blocks: Block[] = [
  {
    id: 'cpu',
    inst: 'u_cpu_cluster',
    name: 'CPU Cluster',
    rect: { x: 80, y: 80, w: 380, h: 300 },
    kind: 'cpu',
    color: LAYER.m4,
    height: 22,
    view: [-2.6, 3.4, 4.2],
    specs: [
      { k: '001 / BASE', v: 'Turku UAS, ICT' },
      { k: '002 / FOCUS', v: 'Embedded & IoT' },
    ],
    title: 'About',
    lead: 'Embedded systems engineer in the making, focused on digital logic and FPGA design.',
    body: [
      'Finishing a BSc in Information and Communication Technology at Turku University of Applied Sciences, specialising in Embedded Electronics and IoT.',
      'Main track: hardware description in VHDL, FPGA prototyping and the path towards chip design.',
    ],
  },
  {
    id: 'sram',
    inst: 'u_l2_sram',
    name: 'L2 SRAM',
    rect: { x: 490, y: 80, w: 200, h: 300 },
    kind: 'sram',
    color: LAYER.m2,
    height: 14,
    view: [2.8, 2.6, 3.6],
    title: 'Skills',
    lead: 'What is cached and ready to use.',
    list: [
      'VHDL',
      'FPGA design flow',
      'Vivado / Quartus',
      'Embedded C',
      'Python',
      'Digital logic',
      'IoT systems',
      'Git',
    ],
  },
  {
    id: 'fpga',
    inst: 'u_fpga_fabric',
    name: 'FPGA Fabric',
    rect: { x: 80, y: 410, w: 610, h: 360 },
    kind: 'fpga',
    color: LAYER.m1,
    height: 10,
    view: [0.4, 5.2, 4.6],
    title: 'Projects',
    lead: 'Designs that have been synthesised, placed and routed.',
    projects: [
      {
        title: 'Project one',
        summary: 'Placeholder. Short description of the design and what it demonstrates.',
        tags: ['VHDL', 'FPGA'],
        url: GITHUB,
      },
      {
        title: 'Project two',
        summary: 'Placeholder. Short description of the design and what it demonstrates.',
        tags: ['Embedded C', 'IoT'],
        url: GITHUB,
      },
      {
        title: 'Project three',
        summary: 'Placeholder. Short description of the design and what it demonstrates.',
        tags: ['Python', 'Tooling'],
        url: GITHUB,
      },
    ],
  },
  {
    id: 'gpu',
    inst: 'u_accel_array',
    name: 'Accelerator',
    rect: { x: 720, y: 80, w: 200, h: 470 },
    kind: 'gpu',
    color: LAYER.m3,
    height: 26,
    view: [3.8, 2.4, 2.4],
    title: 'Next',
    lead: 'Where this design is heading.',
    body: [
      'Applying to master’s programmes in integrated circuit design and to roles in digital hardware and embedded systems.',
    ],
  },
  {
    id: 'io',
    inst: 'u_io_phy',
    name: 'I/O PHY',
    rect: { x: 80, y: 800, w: 840, h: 120 },
    kind: 'io',
    color: LAYER.m5,
    height: 12,
    view: [-2.4, 2.4, 4.4],
    title: 'Contact',
    lead: 'Open for master’s programmes, internships and junior roles.',
    links: [{ label: 'GitHub', url: GITHUB }],
  },
];

/** Decorative blocks that are drawn but not visited by the camera. */
export const decor: { inst: string; name: string; rect: Rect }[] = [
  { inst: 'u_pll0', name: 'PLL', rect: { x: 720, y: 580, w: 95, h: 90 } },
  { inst: 'u_pmu', name: 'PMU', rect: { x: 825, y: 580, w: 95, h: 90 } },
  { inst: 'u_boot_rom', name: 'BOOT ROM', rect: { x: 720, y: 690, w: 200, h: 80 } },
];
