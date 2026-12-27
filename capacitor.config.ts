import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.qalamstudio.app',
  appName: 'Qalam Studio',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    allowNavigation: [
      '*.run.app',
      'accounts.google.com',
      '*.firebaseapp.com',
      '*.googleapis.com',
      '*.supabase.co',
    ],
  },
  android: {
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
