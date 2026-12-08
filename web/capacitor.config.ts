import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'uz.navbat.app',
  appName: 'Navbat',
  webDir: 'dist',
  android: {
    // The demo build talks to nothing; a real build calls the HTTPS API from VITE_API_URL.
    allowMixedContent: false,
    // Android 15 draws apps under the status and navigation bars. Keep the web view
    // between them so the header and tab bar are not covered.
    adjustMarginsForEdgeToEdge: 'auto',
  },
};

export default config;
