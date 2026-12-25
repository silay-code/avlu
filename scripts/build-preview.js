// Sunucusuz önizleme: tek bir HTML dosyası üretir (paylaşmak ve hızlıca göstermek için).
// Kurallar ve örnek veriler tarayıcıda çalışır; gerçek kullanım için Node sunucusu gerekir.
import { build } from 'vite';
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { previewCivarPlugin } from './preview-civar.js';

const out = 'dist-preview';
process.env.VITE_PREVIEW = '1';
await build({
  configFile: false,
  logLevel: 'warn',
  plugins: [previewCivarPlugin()],
  define: { 'import.meta.env.VITE_PREVIEW': JSON.stringify('1') },
  build: {
    outDir: out, emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, cssCodeSplit: false,
    rollupOptions: { external: ['three'], output: { inlineDynamicImports: true, format: 'es' } },
  },
});

const assets = join(out, 'assets');
const files = readdirSync(assets);
const js = readFileSync(join(assets, files.find((f) => f.endsWith('.js'))), 'utf8');
let css = readFileSync(join(assets, files.find((f) => f.endsWith('.css'))), 'utf8');
css = css.replace(/@font-face\{[^}]*\}/g, ''); // yazı tipleri önizlemede Google Fonts'tan gelir

const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Avlu</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anybody:wdth,wght@50..150,100..900&family=Atkinson+Hyperlegible:wght@400;700&display=swap">
<style>${css}</style>
<script type="importmap">{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.min.js" } }</script>
<a class="skip" href="#view">İçeriğe geç</a>
<div id="app"></div>
<p id="live" class="sr-only" aria-live="polite"></p>
<script type="module">${js.replace(/<\/script/g, '<\\/script')}</script>
`;
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'avlu-onizleme.html'), html);
console.log('Önizleme hazır:', join(out, 'avlu-onizleme.html'), Math.round(html.length / 1024) + ' KB');
