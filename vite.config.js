import { defineConfig } from 'vite';

// VITE_PREVIEW=1 ile derlenen sürüm sunucusuz çalışır: API kuralları tarayıcıda, örnek verilerle.
export default defineConfig({
  server: {
    port: 5173,
    // xfwd: sunucu isteğin geldiği asıl adresi görsün (yoklamadaki ağ işareti). AVLU_API: başka porttaki sunucu.
    proxy: { '/api': { target: process.env.AVLU_API || 'http://localhost:8787', xfwd: true } },
  },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 600 }, // three.js (~510 KB) yalnızca afiş ipi ve 3B kampüs görünümünde yüklenir
});
