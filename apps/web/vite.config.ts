import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The API runs on :3000; proxying keeps the browser on one origin, so the
// session cookie and CSRF checks need no cross-origin setup.
export default defineConfig({
  plugins: [react()],
  // Not the usual /assets: that's where the pages of assets are, and labels link to them.
  build: { assetsDir: 'static' },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
})
