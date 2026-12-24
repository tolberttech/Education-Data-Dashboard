import { defineConfig } from 'vite'
export default defineConfig({
  root: 'web',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2019', cssTarget: 'chrome80', assetsInlineLimit: 0 },
  server: { proxy: { '/api': 'http://localhost:3000' } },
})
