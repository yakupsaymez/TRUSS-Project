import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

function manualChunks(id) {
  const norm = id.replace(/\\/g, '/');
  if (norm.includes('/src/showcase/gl/')) {
    return 'Stage';
  }
  if (norm.endsWith('/src/showcase/lib/store.js') || norm.endsWith('/src/showcase/lib/rand.js')) {
    return 'shared-state';
  }
  if (!id.includes('node_modules')) return undefined;

  if (
    norm.includes('/node_modules/three/') ||
    norm.includes('/node_modules/gsap/')
  ) {
    return 'vendor-3d';
  }
  if (norm.includes('/node_modules/@tanstack/')) {
    return 'vendor-table';
  }
  if (
    norm.includes('/node_modules/motion/') ||
    norm.includes('/node_modules/motion-dom/') ||
    norm.includes('/node_modules/motion-utils/') ||
    norm.includes('/node_modules/framer-motion/')
  ) {
    return 'vendor-motion';
  }
  if (
    norm.includes('/node_modules/@radix-ui/') ||
    norm.includes('/node_modules/radix-ui/')
  ) {
    return 'vendor-radix';
  }
  if (norm.includes('/node_modules/lucide-react/')) {
    return 'vendor-icons';
  }
  if (
    norm.includes('/node_modules/react/') ||
    norm.includes('/node_modules/react-dom/') ||
    norm.includes('/node_modules/react-router') ||
    norm.includes('/node_modules/scheduler/')
  ) {
    return 'vendor-react';
  }
  return undefined;
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  preview: {
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:5001',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 850,
    rollupOptions: {
      output: {
        manualChunks,
      },
    },
  },
  esbuild: {
    loader: 'jsx',
    include: /src[\\/].*\.(js|jsx)$/,
    exclude: [],
  },
  optimizeDeps: {
    esbuildOptions: {
      loader: {
        '.js': 'jsx',
      },
    },
  },
});
