import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Vector2, Vector3 } from 'three';
import { blocks } from '../data/die';
import { createPace } from './pace';
import { createChip, type CameraPose } from './scene';

gsap.registerPlugin(ScrollTrigger);

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Scroll so a section's content sits in the middle of the free space below the top bar.
 * If the content is taller than that space, it starts just below the bar instead.
 * offsetTop ignores the reveal transform, so hidden content is measured where it will land.
 */
function centerOn(target: HTMLElement, smooth: boolean) {
  const kids = target.children as HTMLCollectionOf<HTMLElement>;
  const first = kids[0]!;
  const last = kids[kids.length - 1]!;
  const bar = (document.querySelector('.hud')?.getBoundingClientRect().bottom ?? 0) + 24;
  const height = last.offsetTop + last.offsetHeight - first.offsetTop;
  // Centre on the whole screen (the bar floats over the scene), but never slide under the bar.
  const offset = Math.max(bar, (window.innerHeight - height) / 2);
  let top = target.getBoundingClientRect().top + window.scrollY + first.offsetTop - offset;
  // The last section shares the final screen with the footer: go all the way down,
  // unless that would push its heading under the bar.
  if (!target.nextElementSibling) {
    const bottom = document.documentElement.scrollHeight - window.innerHeight;
    top = Math.min(bottom, top + offset - bar);
  }
  window.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
}

function initHud() {
  const nav = new Map(blocks.map((b) => [b.id, document.querySelector(`[data-nav="${b.id}"]`)]));

  // The address follows the current section (replaceState never scrolls), and the tab
  // remembers it too, so a reload or a shared link comes back to it.
  const setNode = (id: string | null) => {
    for (const [key, el] of nav) el?.classList.toggle('is-active', key === id);
    const hash = id ? `#${id}` : '';
    if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname + location.search);
    try {
      if (id) sessionStorage.setItem('section', id);
      else sessionStorage.removeItem('section');
    } catch {
      /* storage can be blocked; reload then simply starts at the top */
    }
  };

  // In-page links land with the section's content in the middle of the screen,
  // not with the top edge of its (taller than the screen) box at the top.
  document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((a) => {
    const target = document.getElementById(a.hash.slice(1));
    if (!target || target.id === 'top') return;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      centerOn(target, !reduceMotion);
      history.replaceState(null, '', a.hash);
    });
  });

  // Narrow screens: the section list opens from a menu button and closes on any choice.
  const hud = document.querySelector<HTMLElement>('.hud');
  const menu = document.querySelector<HTMLButtonElement>('.hud-menu');
  const navList = document.querySelector<HTMLElement>('.hud-nav');
  let openedAt = 0;
  const setMenu = (open: boolean) => {
    hud?.classList.toggle('is-open', open);
    menu?.setAttribute('aria-expanded', String(open));
    openedAt = window.scrollY;
  };
  const isOpen = () => !!hud?.classList.contains('is-open');
  menu?.addEventListener('click', () => setMenu(!isOpen()));
  document.querySelectorAll('.hud-nav a').forEach((a) => a.addEventListener('click', () => setMenu(false)));
  // The open menu closes on any touch outside it (the logo and GitHub included),
  // when the page scrolls, and with Escape.
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (isOpen() && !navList?.contains(t) && !menu?.contains(t)) setMenu(false);
  });
  window.addEventListener(
    'scroll',
    () => {
      if (isOpen() && Math.abs(window.scrollY - openedAt) > 24) setMenu(false);
    },
    { passive: true },
  );
  document.addEventListener('keydown', (e) => e.key === 'Escape' && setMenu(false));

  // "Reboot" at the end of the page and the logo fly back to the closed chip on the first screen.
  document.querySelectorAll('[data-reboot]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    }),
  );

  // The first-screen scroll hint fades out once the visitor starts scrolling.
  const markScrolled = () => document.documentElement.classList.toggle('scrolled', window.scrollY > 40);
  markScrolled();
  window.addEventListener('scroll', markScrolled, { passive: true });

  // Reveal section content as it enters the screen.
  const io = new IntersectionObserver(
    (entries) => entries.forEach((e) => e.isIntersecting && e.target.classList.add('in')),
    { threshold: 0.2 },
  );
  document.querySelectorAll('[data-section]').forEach((s) => io.observe(s));

  return setNode;
}

// A tag group that wraps splits into even rows (3 + 3 rather than 5 + 1): narrow the list
// to the smallest width that still needs the same number of rows.
function balanceChips() {
  const rows = (list: HTMLElement) =>
    new Set([...list.children].map((c) => (c as HTMLElement).offsetTop)).size;
  for (const list of document.querySelectorAll<HTMLElement>('.chips')) {
    list.style.maxWidth = '';
    const count = rows(list);
    if (count < 2) continue;
    let lo = Math.max(...[...list.children].map((c) => (c as HTMLElement).offsetWidth));
    let hi = list.clientWidth;
    while (hi - lo > 2) {
      const mid = (lo + hi) / 2;
      list.style.maxWidth = `${mid}px`;
      if (rows(list) > count) lo = mid;
      else hi = mid;
    }
    list.style.maxWidth = `${Math.ceil(hi)}px`;
  }
}

// Skills tags swell under the pointer like the macOS Dock: the tag under the pointer grows
// most, its neighbours a little, and the row spreads apart so tags never overlap.
// Only the row under the pointer reacts. Mouse and trackpad only.
function initLoupe() {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const MAX = 0.14;
  const RADIUS = 90;
  for (const list of document.querySelectorAll<HTMLElement>('.chips')) {
    const chips = [...list.querySelectorAll<HTMLElement>('li')];
    let frame = 0;
    let x = 0;
    let y = 0;
    const reset = () => {
      for (const chip of chips) {
        chip.style.transform = '';
        chip.style.zIndex = '';
      }
    };
    const apply = () => {
      frame = 0;
      // Layout positions (offset*) ignore transforms, so the math never feeds on itself.
      const row = chips.filter((c) => y >= c.offsetTop && y <= c.offsetTop + c.offsetHeight);
      for (const chip of chips) if (!row.includes(chip)) chip.style.transform = '';
      if (!row.length) return;
      const grow = row.map((c) => {
        const t = Math.max(0, 1 - Math.abs(x - (c.offsetLeft + c.offsetWidth / 2)) / RADIUS);
        return MAX * t * t * (3 - 2 * t);
      });
      const extra = row.map((c, i) => grow[i]! * c.offsetWidth);
      const total = extra.reduce((a, b) => a + b, 0);
      let before = 0;
      row.forEach((chip, i) => {
        const shift = before + extra[i]! / 2 - total / 2;
        before += extra[i]!;
        chip.style.transform = grow[i] || total ? `translateX(${shift}px) scale(${1 + grow[i]!})` : '';
        chip.style.zIndex = grow[i] ? '1' : '';
      });
    };
    list.addEventListener('pointermove', (e) => {
      const r = list.getBoundingClientRect();
      x = e.clientX - r.left - list.clientLeft;
      y = e.clientY - r.top - list.clientTop;
      if (!frame) frame = requestAnimationFrame(apply);
    });
    list.addEventListener('pointerleave', () => {
      cancelAnimationFrame(frame);
      frame = 0;
      reset();
    });
  }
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

  // Where the camera and the lid want to be (driven by scroll) and where they are (smoothed).
  const goal = { pos: poses[0]!.pos.clone(), target: poses[0]!.target.clone(), lid: 0 };
  const cam = {
    // The intro starts from straight above the die and swings down into perspective.
    pos: reduceMotion ? goal.pos.clone() : new Vector3(0, 22, 0.01),
    target: goal.target.clone(),
    lid: 0,
  };

  // The camera follows its goal like a weight on a damped spring: scrolling in steps (a mouse
  // wheel) changes its speed gradually instead of pushing it anew with every step.
  const speed = { pos: new Vector3(), target: new Vector3() };
  const drift = new Vector3();
  const pull = new Vector3();
  const follow = (key: 'pos' | 'target', rate: number, dt: number) => {
    const fade = Math.exp(-rate * dt);
    drift.subVectors(cam[key], goal[key]);
    pull.copy(speed[key]).addScaledVector(drift, rate).multiplyScalar(dt);
    speed[key].addScaledVector(pull, -rate).multiplyScalar(fade);
    cam[key].copy(goal[key]).addScaledVector(drift.add(pull), fade);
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
        onUpdate: (self) => {
          blend(poses[i - 1]!, poses[i]!, self.progress);
          // The lid rolls off during the first part of the first flight.
          if (i === 1) goal.lid = Math.min(self.progress * 1.4, 1);
        },
        onLeave: () => {
          blend(poses[i - 1]!, poses[i]!, 1);
          if (i === 1) goal.lid = 1;
        },
        onLeaveBack: () => {
          blend(poses[i - 1]!, poses[i]!, 0);
          if (i === 1) goal.lid = 0;
        },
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
  let start = performance.now();
  let drawn = 0;
  let last = 0;
  let lastLid = 0;

  const pace = createPace(() => chip.lighten());

  const frame = (now: number) => {
    if (!reduceMotion) {
      requestAnimationFrame(frame);
      if (!pace.due(now, drawn > 1 && now - start > 1500)) return;
    }
    // The very first picture takes long to prepare. Only once it is there does the scene fade in
    // and the opening flight begin.
    if (++drawn === 2) {
      start = now;
      last = 0;
      canvas.classList.add('ready');
    }
    // The time of the frame itself, not of this call: the call comes a little early or late, and
    // the camera would jitter with it.
    const t = Math.max(now - start, 0) / 1000;
    const dt = Math.min(t - last, 0.1);
    last = t;

    // Frame-rate independent smoothing towards the goal.
    const k = reduceMotion ? 1 : 1 - Math.exp(-dt * (t < 2.5 ? 1.6 : 4));
    if (reduceMotion) {
      cam.pos.copy(goal.pos);
      cam.target.copy(goal.target);
    } else {
      const rate = t < 2.5 ? 3.2 : 8;
      follow('pos', rate, dt);
      follow('target', rate, dt);
    }
    // The lid follows in the same way: while Safari folds its toolbar, the page reports a new
    // scroll position only about every 100 ms, and those steps must not show. A jump straight to
    // another section, or the last hair's breadth, needs no animation.
    const jumped = Math.abs(goal.lid - lastLid) > 0.9;
    lastLid = goal.lid;
    const gap = goal.lid - cam.lid;
    cam.lid = jumped || Math.abs(gap) < 0.0005 ? goal.lid : cam.lid + gap * k;
    chip.setLid(cam.lid);

    offset.set(0, 0, 0);
    if (!reduceMotion) {
      offset.set(Math.sin(t * 0.25) * 0.25 + pointer.x * 0.35, Math.cos(t * 0.2) * 0.12 - pointer.y * 0.25, 0);
    }
    camera.position.copy(cam.pos).add(offset);
    camera.lookAt(cam.target);

    chip.tick(reduceMotion ? 0 : t);
    chip.render();
  };

  if (reduceMotion) {
    // Render only when the scroll position changes.
    const still = () => frame(performance.now());
    ScrollTrigger.addEventListener('scrollEnd', still);
    window.addEventListener('resize', still);
    still();
    canvas.classList.add('ready');
  } else {
    requestAnimationFrame(frame);
  }
}

/** The section to return to: a #link from outside, or where this tab was before a reload. */
function savedSection() {
  let id = location.hash.slice(1);
  try {
    id ||= sessionStorage.getItem('section') ?? '';
  } catch {
    /* ignore */
  }
  const el = id ? document.getElementById(id) : null;
  return el?.matches('[data-section]') ? el : null;
}

export async function init() {
  // Keep the copyright year current without rebuilding the site.
  document.querySelectorAll('[data-year]').forEach((el) => (el.textContent = String(new Date().getFullYear())));
  // The browser would restore the old offset before the layout is final; the saved section
  // is centred here instead, while the page is still hidden.
  history.scrollRestoration = 'manual';
  // iOS Safari only shows :active press feedback when the page listens to touches.
  document.addEventListener('touchstart', () => {}, { passive: true });
  const target = savedSection();
  const setNode = initHud();
  initLoupe();
  balanceChips();
  // Chip rows depend on the width only, and a mobile toolbar changes just the height.
  let chipsWidth = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth === chipsWidth) return;
    chipsWidth = innerWidth;
    balanceChips();
  });
  if (target) centerOn(target, false);
  // Text fonts change the height of every section, and the names above the chip use the mono font,
  // so wait for fonts (but not forever) before the final measurement.
  await Promise.race([
    Promise.all([document.fonts.load('600 64px "JetBrains Mono Variable"'), document.fonts.ready]),
    new Promise((r) => setTimeout(r, 1500)),
  ]).catch(() => {});
  balanceChips();
  initScene(setNode);
  if (target) {
    // A browser may still apply its own anchor jump while the page loads; measure after that.
    if (document.readyState !== 'complete') {
      await Promise.race([
        new Promise((r) => window.addEventListener('load', r, { once: true })),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    }
    await new Promise((r) => requestAnimationFrame(r));
    // ScrollTrigger keeps its own memory of the old offset and would restore it on refresh.
    ScrollTrigger.clearScrollMemory('manual');
    ScrollTrigger.refresh();
    centerOn(target, false);
  }
  document.documentElement.classList.remove('restoring');
}
