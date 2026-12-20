import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Vector2, Vector3 } from 'three';
import { blocks } from '../data/die';
import { createChip, type CameraPose } from './scene';

gsap.registerPlugin(ScrollTrigger);

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function initHud() {
  const nav = new Map(blocks.map((b) => [b.id, document.querySelector(`[data-nav="${b.id}"]`)]));

  const setNode = (id: string | null) => {
    for (const [key, el] of nav) el?.classList.toggle('is-active', key === id);
  };

  // Reveal section content as it enters the screen.
  const io = new IntersectionObserver(
    (entries) => entries.forEach((e) => e.isIntersecting && e.target.classList.add('in')),
    { threshold: 0.2 },
  );
  document.querySelectorAll('[data-section]').forEach((s) => io.observe(s));

  return setNode;
}

function initScene(onSection: (id: string | null) => void) {
  const canvas = document.querySelector<HTMLCanvasElement>('#scene');
  if (!canvas) return;

  let chip: ReturnType<typeof createChip>;
  try {
    chip = createChip(canvas);
  } catch {
    document.documentElement.classList.add('no-webgl');
    return;
  }

  const sections = [null, ...blocks.map((b) => b.id)];
  const poses = sections.map((id) => chip.pose(id));

  // Where the camera wants to be (driven by scroll) and where it is (smoothed).
  const goal = { pos: poses[0]!.pos.clone(), target: poses[0]!.target.clone() };
  const cam = {
    // The intro starts from straight above the die and swings down into perspective.
    pos: reduceMotion ? goal.pos.clone() : new Vector3(0, 22, 0.01),
    target: goal.target.clone(),
  };

  const ease = gsap.parseEase('power2.inOut');
  const blend = (a: CameraPose, b: CameraPose, t: number) => {
    const k = ease(t);
    goal.pos.lerpVectors(a.pos, b.pos, k);
    goal.target.lerpVectors(a.target, b.target, k);
  };

  // Each section flies the camera from the previous block to its own block while it scrolls in.
  sections.forEach((id, i) => {
    const el = document.querySelector(`[data-section="${id ?? 'top'}"]`);
    if (!el) return;
    if (i > 0) {
      ScrollTrigger.create({
        trigger: el,
        start: 'top bottom',
        end: 'top 15%',
        onUpdate: (self) => blend(poses[i - 1]!, poses[i]!, self.progress),
        onLeave: () => blend(poses[i - 1]!, poses[i]!, 1),
        onLeaveBack: () => blend(poses[i - 1]!, poses[i]!, 0),
      });
    }
    ScrollTrigger.create({
      trigger: el,
      start: 'top 55%',
      end: 'bottom 45%',
      onToggle: (self) => {
        if (!self.isActive) return;
        chip.setActive(id);
        onSection(id);
      },
    });
  });

  // Subtle parallax from the pointer on devices with a mouse.
  const pointer = new Vector2();
  if (!reduceMotion && window.matchMedia('(pointer: fine)').matches) {
    window.addEventListener('pointermove', (e) => {
      pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    });
  }

  const resize = () => chip.resize();
  window.addEventListener('resize', resize);
  resize();

  const camera = chip.camera;
  const offset = new Vector3();
  const start = performance.now();
  let last = 0;

  const frame = () => {
    const t = (performance.now() - start) / 1000;
    const dt = Math.min(t - last, 0.1);
    last = t;

    // Frame-rate independent smoothing towards the goal.
    const k = reduceMotion ? 1 : 1 - Math.exp(-dt * (t < 2.5 ? 1.6 : 4));
    cam.pos.lerp(goal.pos, k);
    cam.target.lerp(goal.target, k);

    offset.set(0, 0, 0);
    if (!reduceMotion) {
      offset.set(Math.sin(t * 0.25) * 0.25 + pointer.x * 0.35, Math.cos(t * 0.2) * 0.12 - pointer.y * 0.25, 0);
    }
    camera.position.copy(cam.pos).add(offset);
    camera.lookAt(cam.target);

    chip.tick(reduceMotion ? 0 : t);
    chip.render();
    if (!reduceMotion) requestAnimationFrame(frame);
  };

  if (reduceMotion) {
    // Render only when the scroll position changes.
    ScrollTrigger.addEventListener('scrollEnd', frame);
    window.addEventListener('resize', frame);
    frame();
  } else {
    requestAnimationFrame(frame);
  }

  canvas.classList.add('ready');
}

export async function init() {
  // Keep the copyright year current without rebuilding the site.
  document.querySelectorAll('[data-year]').forEach((el) => (el.textContent = String(new Date().getFullYear())));
  const setNode = initHud();
  // Labels in the 3D scene are drawn with the mono font, so wait for it (but not forever).
  await Promise.race([
    document.fonts.load('500 64px "JetBrains Mono Variable"'),
    new Promise((r) => setTimeout(r, 1500)),
  ]).catch(() => {});
  initScene(setNode);
}
