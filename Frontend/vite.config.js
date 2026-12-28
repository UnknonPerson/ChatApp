import react from '@vitejs/plugin-react'
import process from 'node:process'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  define: { 'import.meta.env.VERCEL_PROXY': JSON.stringify(process.env.VERCEL === '1') },
  plugins: [react(), tailwindcss()],
})
