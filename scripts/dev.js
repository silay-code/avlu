// Geliştirme: API sunucusunu ve Vite'ı birlikte başlatır (ek bağımlılık olmadan).
import { spawn } from 'node:child_process';

const procs = [
  // --watch: sunucu, içe aktardığı dosyalardan biri değişince yeniden başlar (tüm platformlarda çalışır).
  spawn(process.execPath, ['--watch', 'server/index.js'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
];
const stop = () => { procs.forEach((p) => p.kill()); process.exit(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
procs.forEach((p) => p.on('exit', (code) => { if (code) stop(); }));
