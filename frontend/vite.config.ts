/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same-origin in dev, like CloudFront in AWS: the browser only ever talks to one host.
    // API_PORT lets a second copy run side by side (e.g. scripts/screenshot.sh).
    proxy: { '/api': `http://127.0.0.1:${process.env.API_PORT ?? 8000}` },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
