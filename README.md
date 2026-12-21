# Portfolio

Embedded systems, digital logic, VHDL and FPGA.

The site is a single scroll through a system-on-chip die: every functional block of the chip holds one section of the portfolio.

Live: https://alexelcodes.github.io

## Stack

- [Astro](https://astro.build) + TypeScript, static output
- [Three.js](https://threejs.org) for the 3D die, drawn as a wireframe blueprint
- [GSAP](https://gsap.com) ScrollTrigger to fly the camera between blocks on scroll
- GitHub Pages, deployed by GitHub Actions on every push to `main`

## Development

Requires Node.js 26 (LTS).

```sh
npm install
npm run dev      # http://localhost:4321
npm run build    # type check + production build into dist/
npm run preview  # serve the production build locally
```

## Structure

```text
src/
├── data/die.ts                # floorplan, camera views and all section content
├── scripts/scene.ts           # 3D die model built from the floorplan
├── scripts/package.ts         # package around the die: substrate, memory, lid
├── scripts/board.ts           # motherboard and CPU socket around the package
├── scripts/atmosphere.ts      # background glow and floating dust
├── scripts/main.ts            # scroll camera, HUD and reveal animations
├── layouts/Base.astro
├── pages/index.astro
└── styles/global.css
```

Content, block positions and camera views live in `src/data/die.ts`. Visitors who prefer reduced motion get the same scene without idle animation, and browsers without WebGL get a plain grid background with the same content.
