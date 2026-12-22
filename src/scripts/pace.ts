// Keeps the animation even. A picture that comes now after one screen refresh and now after two
// looks jerky, although the average is high. So when frames keep coming late, the scene asks for
// less: first every second refresh on fast 120 Hz screens, then a slightly smaller picture.

const WINDOW = 45;
/** Share of late frames that the eye starts to notice. */
const LATE = 0.1;
/** How many times the picture may get smaller. */
const STEPS = 3;

export function createPace(shrink: () => void) {
  let refresh = 1000 / 60;
  let every = 1;
  let steps = 0;
  let badBefore = false;
  let last = 0;
  let gaps: number[] = [];

  const review = () => {
    const sorted = [...gaps].sort((a, b) => a - b);
    // The shortest usual gap is the refresh time of this screen, whatever its frequency.
    refresh = Math.max(4, Math.min(refresh, sorted[Math.floor(WINDOW * 0.1)]!));
    const limit = refresh * every * 1.4;
    const late = gaps.filter((g) => g > limit).length / WINDOW;
    gaps = [];
    // A few late frames can be chance, so they must repeat; many cannot.
    const act = late > LATE * 3 || (late > LATE && badBefore);
    badBefore = late > LATE && !act;
    if (!act) return;
    if (every === 1 && refresh < 12) every = 2;
    else if (steps < STEPS) {
      steps++;
      shrink();
    }
  };

  return {
    /** Whether to draw on this refresh; `now` is the time of the refresh in milliseconds. */
    due(now: number, settled: boolean) {
      const gap = now - last;
      if (every > 1 && gap < refresh * (every - 0.5)) return false;
      last = now;
      // The start, a hidden tab and a long stall say nothing about the usual pace.
      if (!settled || gap > 250) gaps = [];
      else if (gaps.push(gap) === WINDOW) review();
      return true;
    },
  };
}
