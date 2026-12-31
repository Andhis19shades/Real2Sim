import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The public showcase: a static page with finished models and no backend. It reuses the website's
// components, but their '../api' import is answered from files made by backend/scripts/export_showcase.py.
export default defineConfig({
  base: './',
  cacheDir: 'node_modules/.vite-showcase',
  publicDir: '../data/showcase',
  plugins: [
    {
      name: 'showcase-api',
      enforce: 'pre',
      resolveId(source, importer) {
        return source === '../api' && importer?.includes('/src/components/') ? this.resolve('/src/showcase/api.ts') : undefined
      },
    },
    {
      name: 'showcase-index',
      enforce: 'post',
      // Hosts serve index.html, while the source page has its own name beside the main site's.
      generateBundle(_, bundle) {
        const page = bundle['showcase.html']
        if (page) page.fileName = 'index.html'
      },
    },
    react(),
  ],
  build: { outDir: 'dist-showcase', rolldownOptions: { input: 'showcase.html' } },
})
