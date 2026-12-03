import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // 開發時把 /api 轉給本機 FastAPI；正式環境由 nginx 反向代理
    proxy: { '/api': 'http://localhost:8000' },
  },
})
