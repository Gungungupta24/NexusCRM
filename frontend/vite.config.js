import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      // Fail loudly instead of silently moving to 5174: the backend's CORS_ORIGINS
      // and (from Day 2) its CSRF Origin check only allow http://localhost:5173.
      strictPort: true,
      // In development, the browser calls /api/... on the Vite server, which forwards
      // to the Express backend. The browser therefore sees ONE origin, the same
      // situation as production, where Vercel rewrites /api/* to the backend.
      // This is what lets the HttpOnly auth cookie (Day 2) work as a same-site cookie.
      proxy: {
        '/api': {
          target: env.VITE_DEV_API_PROXY_TARGET || 'http://localhost:3000',
          changeOrigin: false,
        },
      },
    },
  }
})
