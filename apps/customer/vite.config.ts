import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'My Membership',
        short_name: 'Membership',
        display: 'standalone',
        background_color: '#0b7a75',
        theme_color: '#0b7a75',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }],
      },
    }),
  ],
  server: { port: 5174, proxy: { '/api': 'http://localhost:3000' } },
});
