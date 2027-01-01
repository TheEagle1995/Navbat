import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'uz.navbat.barber',
  appName: 'Navbat',
  webDir: 'dist',
  android: {
    // Only HTTPS: a real build calls the API from VITE_API_URL.
    allowMixedContent: false,
  },
  plugins: {
    SystemBars: {
      // Android 15+ draws apps edge to edge. 'native' pads the web view on older WebViews and,
      // on Chromium 140+, lets the page lay out under the bars with correct
      // env(safe-area-inset-*) values (index.html sets viewport-fit=cover). styles.css pads
      // the header, tab bar and sheets with those values.
      insetsHandling: 'native',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
