import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const { E2E_FLOW_STORE_DIR } = loadEnv('development', process.cwd(), 'E2E_FLOW_STORE_DIR')

export default defineConfig({
  publicDir: false,
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    cors: false,
    fs: {
      deny: [
        '.env', '.env.*', '.npmrc', '*.{crt,pem,key,p12,pfx}', '**/.git/**', '**/.vercel/**',
        '**/.e2e*/**', '**/playwright/.auth/**', '**/test-results/**', '**/playwright-report/**',
        `${resolve(E2E_FLOW_STORE_DIR || '.e2e-flow/store')}/**`,
      ],
    },
  },
  plugins: [react(), {
    name: 'flow-api',
    async configureServer(server) {
      const path = resolve('server/dev.ts')
      if (existsSync(path)) {
        const { tsImport } = await import('tsx/esm/api')
        const api = await tsImport(path, import.meta.url)
        server.middlewares.use(api.default)
      }
    },
  }],
})
