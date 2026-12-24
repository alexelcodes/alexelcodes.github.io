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
  /** Optional status badge, e.g. "In progress". */
  status?: string;
}

/** Camera offset from the block centre, in millimetres (x right, y up, z towards the viewer). */
export type CameraOffset = [number, number, number];

/** A functional block drawn on the die. */
export interface DieBlock {
  id: string;
  /** Block name, printed on the die. */
  name: string;
  rect: Rect;
  /** Visual texture drawn inside the block. */
  kind: 'cpu' | 'sram' | 'fpga' | 'gpu' | 'io' | 'rom' | 'afe';
  /** Layer colour used for the block, as in a layout editor. */
  color: string;
  /** Calmer shade for the page itself, when the layer colour is too strong for text and buttons. */
  accent?: string;
  /** Block height above the die surface, in die units. */
  height: number;
}

/** A block the camera visits, with the section that belongs to it. */
export interface Block extends DieBlock {
  /** Where the camera sits when this section is on screen. */
  view: CameraOffset;
  /** Small line above the heading. The block name when left out. */
  eyebrow?: string;
  /** Section heading shown when the camera enters the block. */
  title: string;
  /** Short label for the navigation. */
  nav: string;
  lead?: string;
  body?: string[];
  /** Short key/value facts shown under the text. */
  specs?: { k: string; v: string }[];
  /** Dated entries, newest first. */
  entries?: { when: string; what: string; where: string }[];
  /** Grouped skill lists. */
  groups?: { name: string; items: string[] }[];
  projects?: Project[];
  /** Compact list of smaller repositories. */
  more?: { title: string; url: string; note: string }[];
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
  m6: '#df576c',
  copper: '#e0915f',
  silver: '#c3ccda',
  violet: '#c97ee6',
} as const;

const GITHUB = 'https://github.com/alexelcodes';
const repo = (name: string) => `${GITHUB}/${name}`;
const LINKEDIN = 'https://www.linkedin.com/in/alexelkinx/';

export const blocks: Block[] = [
  {
    id: 'about',
    name: 'Boot ROM',
    rect: { x: 720, y: 690, w: 200, h: 80 },
    kind: 'rom',
    color: LAYER.m6,
    accent: '#f2807c',
    height: 16,
    view: [-2.8, 3.4, 3.8],
    nav: 'About',
    eyebrow: 'About',
    title: 'Lid off.',
    body: [
      'When I was ten, I took my first computer apart just to see what was inside. Putting it back together was the hard part. I had laid every piece out in the order I removed it, so I could go back step by step. It worked, and I have been taking things apart to understand them ever since.',
      'Later I got into software and wanted to know what it runs on. Someone designed that chip and decided what each part does. So I started learning hardware too. Now I like working with both.',
      'When something breaks, I look for the real cause. A quick fix is faster, but the problem usually comes back. I like to understand things properly, even if it takes more time.',
      'In my free time I love riding my bike. When the weather is bad, I get into history instead: books, films, series. Wikipedia too, I can get stuck there for hours. I also love to travel, especially to places I have read about. It makes the history feel real.',
    ],
  },
  {
    id: 'embedded',
    name: 'CPU Cluster',
    rect: { x: 80, y: 80, w: 380, h: 300 },
    kind: 'cpu',
    color: LAYER.m4,
    height: 22,
    view: [-2.6, 3.4, 4.2],
    nav: 'Embedded',
    eyebrow: 'Embedded',
    title: 'Waking up hardware.',
    projects: [
      {
        title: 'Embedded Linux',
        summary:
          'C applications for Raspberry Pi using GPIO, PWM and SPI, with event-driven GPIO handling. Cross-compiled on a host machine and debugged on the target with gdbserver.',
        tags: ['C', 'libgpiod', 'CMake'],
        url: repo('embedded-linux'),
      },
      {
        title: 'IoT Security',
        summary:
          'Security analysis of small IoT systems, including a stack buffer overflow on a RISC-V microcontroller traced step by step with GDB and objdump.',
        tags: ['Kali Linux', 'MQTT', 'TLS'],
        url: repo('iot-security'),
      },
      {
        title: 'IoT Essentials',
        summary:
          'ESP32 projects with FreeRTOS tasks, interrupts, BLE and MQTT, including oscilloscope measurements of interrupt-to-task latency.',
        tags: ['ESP32', 'FreeRTOS', 'MQTT'],
        url: repo('iot-essentials'),
      },
      {
        title: 'System Software',
        summary: 'Low-level C tools for working with memory, files and data on Linux.',
        tags: ['C', 'CMake', 'State machines'],
        url: repo('system-software'),
      },
    ],
  },
  {
    id: 'fpga',
    name: 'FPGA Fabric',
    rect: { x: 80, y: 410, w: 610, h: 360 },
    kind: 'fpga',
    color: LAYER.violet,
    accent: '#b98cf2',
    height: 10,
    view: [0.4, 5.2, 4.6],
    nav: 'FPGA',
    eyebrow: 'FPGA',
    title: 'Turning code into circuits.',
    projects: [
      {
        title: 'RISC-V on FPGA',
        summary: 'A custom RV32I soft-core processor in VHDL, built module by module with self-checking testbenches and targeting a PYNQ-Z2 board.',
        tags: ['VHDL', 'GHDL', 'Surfer'],
        url: repo('riscv-fpga'),
      },
      {
        title: 'Zynq SoC: Arm + FPGA',
        summary:
          'Hardware/software co-design on a Zynq SoC: custom VHDL PWM logic on the FPGA, controlled over AXI by bare-metal C on the Arm core and from Linux via memory-mapped I/O.',
        tags: ['Vivado', 'Vitis', 'AXI'],
        url: repo('fpga-soc-system'),
      },
      {
        title: 'Digital Systems Design',
        summary: 'VHDL designs taken from testbench simulation and waveform analysis through synthesis to validation on the board.',
        tags: ['VHDL', 'Testbench', 'PYNQ-Z2'],
        url: repo('digital-systems-design'),
      },
    ],
  },
  {
    id: 'sensors',
    name: 'AFE',
    rect: { x: 720, y: 410, w: 200, h: 180 },
    kind: 'afe',
    color: LAYER.m5,
    height: 14,
    view: [3, 3.2, 3.6],
    nav: 'Sensors',
    eyebrow: 'Sensors',
    title: 'Making sense of signals.',
    projects: [
      {
        title: 'Drone Sensor Validation',
        summary:
          'Bench tests of the navigation sensors on a Pixhawk 6C running PX4: gyroscope, accelerometer, compass, barometer and GPS, checked against datasheet and PX4 limits.',
        tags: ['PX4', 'Pixhawk', 'MAVLink'],
        url: repo('drone-sensor-validation'),
      },
      {
        title: 'BME688 Sensor Evaluation',
        summary: 'Evaluation of a Bosch BME688 air quality sensor on an ESP32, with a 3D-printed measurement chamber, data acquisition and analysis in Python.',
        tags: ['ESP32', 'I²C', 'Python'],
        url: repo('sensors-and-signal-conditioning'),
      },
      {
        title: 'Embedded Electronics',
        summary: 'Analog circuits for embedded systems, designed by calculation, built on the bench and verified with measurements.',
        tags: ['LTspice', 'Oscilloscope', 'Multimeter'],
        url: repo('embedded-electronics'),
      },
    ],
  },
  {
    id: 'skills',
    name: 'L2 Cache',
    rect: { x: 490, y: 80, w: 200, h: 300 },
    kind: 'sram',
    color: LAYER.m3,
    height: 14,
    view: [2.8, 2.6, 3.6],
    nav: 'Skills',
    eyebrow: 'Skills',
    title: 'Toolbox.',
    groups: [
      { name: 'Languages', items: ['C', 'VHDL', 'Python', 'Bash', 'SQL'] },
      { name: 'Embedded', items: ['Embedded Linux', 'FreeRTOS', 'ESP-IDF', 'GDB', 'MQTT', 'BLE'] },
      { name: 'Digital design', items: ['FPGA', 'RTL design', 'Testbenches', 'Vivado', 'Zynq SoC'] },
      { name: 'Tools', items: ['Git', 'CMake', 'Docker', 'Oscilloscope', 'Multimeter'] },
    ],
  },
  {
    id: 'contact',
    name: 'I/O PHY',
    rect: { x: 80, y: 800, w: 840, h: 120 },
    kind: 'io',
    color: LAYER.m1,
    height: 12,
    view: [-2.4, 2.4, 4.4],
    nav: 'Contact',
    eyebrow: 'Contact',
    title: "Let's talk.",
    lead: "If something here caught your eye, I'm on LinkedIn, and all the code is on GitHub.",
    more: [
      { title: 'KeySwitch', url: repo('keyswitch'), note: 'Swift, AppKit' },
      { title: 'Brand Shop', url: repo('brand-shop'), note: 'PHP, JavaScript, SCSS' },
      { title: 'Bowling Score Keeper', url: repo('bowling-score-keeper'), note: 'React, Vite' },
      { title: 'Turku Events Hub', url: repo('turku-events-hub'), note: 'PHP, MySQL' },
    ],
    links: [
      { label: 'LinkedIn', url: LINKEDIN },
      { label: 'GitHub', url: GITHUB },
    ],
  },
];

/** Functional blocks that are drawn in full but have no section of their own. */
export const dieOnly: DieBlock[] = [
  {
    id: 'accel',
    name: 'NPU',
    rect: { x: 720, y: 80, w: 200, h: 300 },
    kind: 'gpu',
    color: LAYER.silver,
    height: 26,
  },
];

/** Decorative blocks that are drawn but not visited by the camera. */
export const decor: { name: string; rect: Rect }[] = [
  { name: 'PLL', rect: { x: 720, y: 610, w: 95, h: 60 } },
  { name: 'PMU', rect: { x: 825, y: 610, w: 95, h: 60 } },
];
