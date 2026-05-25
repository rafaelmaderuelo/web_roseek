import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  // Construye desde public/src, sin HTML framework
  build: {
    outDir: resolve(__dirname, 'public/dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(__dirname, 'public/src/main.ts'),
      output: {
        // IIFE: un único archivo JS autoejectable, sin módulos ES en el browser
        format: 'iife',
        entryFileNames: 'main.js',
        // Sin hash en el nombre — el index.html lo referencia directamente
        assetFileNames: '[name][extname]',
      },
    },
    // Sin sourcemaps en producción; activar en dev si es necesario
    sourcemap: false,
    // Target: navegadores modernos (no IE)
    target: 'es2020',
  },
  // En dev: el servidor Vite no se usa (Express sirve los archivos)
  // Solo se usa `vite build` para producción
  resolve: {
    alias: {
      '@': resolve(__dirname, 'public/src'),
    },
  },
});
