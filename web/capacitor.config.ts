import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'uz.navbat.app',
  appName: 'Navbat',
  webDir: 'dist',
  android: {
    // The demo build talks to nothing; a real build calls the HTTPS API from VITE_API_URL.
    allowMixedContent: false,
  },
};

export default config;
