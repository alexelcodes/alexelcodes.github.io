// @ts-check
import { defineConfig } from 'astro/config';

// https://astro.build/config
export default defineConfig({
  site: 'https://alexelcodes.github.io',
  vite: {
    build: {
      // Named browsers make the CSS minifier keep both -webkit-backdrop-filter and the standard
      // line. In the styles the prefixed line must come first, or the standard one is dropped.
      cssTarget: ['chrome111', 'safari16.4', 'firefox114'],
    },
  },
});
