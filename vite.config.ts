import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { license: { fileName: 'third-party.md' } },
  server: { fs: { deny: ['.env', '.env.*', '**/.git/**', '**/data/**', '**/*.sqlite*', '**/*.pem'] } }
})
