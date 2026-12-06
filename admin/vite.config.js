import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 后台通过 /admin/ 访问，构建产物由 FastAPI 挂载；开发期把 /api 代理到本机服务端。
export default defineConfig({
  base: '/admin/',
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true
      },
      '/health': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
})
