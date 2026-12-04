import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ command }) => ({
  plugins: [vue(), tailwindcss()],
  esbuild: command === 'build' ? { drop: ['debugger'], pure: ['console.debug','console.log','console.info'] } : undefined,
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(?:vue(?:-router)?|@vue|@vue\/devtools-api|pinia)\//.test(id)) return 'vue-runtime'
          if (id.includes('/node_modules/chart.js/') || id.includes('/node_modules/@kurkle/')) return 'charts'
          if (id.includes('/node_modules/@supabase/')) return 'supabase'
        },
      },
    },
  },
}))
