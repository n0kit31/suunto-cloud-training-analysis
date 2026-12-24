import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [{
    // The script sets the saved theme, so the first paint waits for it.
    name: 'theme-before-paint',
    transformIndexHtml: {
      order: 'post',
      handler: (html) => html.replace('<script type="module"', '<script type="module" blocking="render"'),
    },
  }],
  build: {
    emptyOutDir: true,
    license: { fileName: 'frontend-licenses.md' },
  },
})
