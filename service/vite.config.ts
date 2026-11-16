import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// npm run build        → dist/ (정적 파일, npm run preview 또는 아무 정적 서버로 실행)
// npm run build:single → dist-single/index.html 한 파일 (더블클릭으로 실행, 계산 Worker도 파일 안에 포함)
// npm run build:python → ../service-python/static/index.html (Python 버전 화면: 계산은 Python 서버가 한다, .env.python 참고)
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), ...(mode === 'single' || mode === 'python' ? [viteSingleFile()] : [])],
  worker: { format: 'iife' },          // 클래식 Worker: file://로 연 한 파일 빌드에서도 Worker가 뜬다 (모듈 Worker는 막힘)
  build: mode === 'single' ? { outDir: 'dist-single', assetsInlineLimit: 100_000_000 }
    : mode === 'python' ? { outDir: '../service-python/static', emptyOutDir: true, assetsInlineLimit: 100_000_000 } : { outDir: 'dist' },
  test: { environment: 'node' },
}));
