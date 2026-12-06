/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

import { bankHolidays } from './bank-holidays.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), bankHolidays()],
  server: {
    port: 5173,
    // Same-origin in dev, like the Lambda in AWS: the browser only ever talks to one host.
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', '*.test.ts'],
  },
})
