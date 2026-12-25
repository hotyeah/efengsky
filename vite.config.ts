import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
        },
      },
    },
  },
  server: {
    // 同时监听 IPv4(127.0.0.1) 与 IPv6(localhost)，避免浏览器解析差异导致连接被拒绝
    host: '::',
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8801',
    },
  },
})
