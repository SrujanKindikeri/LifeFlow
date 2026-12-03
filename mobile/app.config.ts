import type { ConfigContext, ExpoConfig } from 'expo/config'

const DEFAULT_PROD_API_URL = 'http://52.65.104.110'
const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim() || DEFAULT_PROD_API_URL
const allowCleartextTraffic = configuredApiUrl.startsWith('http://')

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'LifeFlow',
  slug: 'lifeflow',
  scheme: 'lifeflow',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'com.lifeflow.app',
  },
  android: {
    package: 'com.lifeflow.app',
    versionCode: 1,
    adaptiveIcon: {
      backgroundColor: '#0A84FF',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    permissions: [
      'android.permission.INTERNET',
      'android.permission.ACCESS_NETWORK_STATE',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.RECEIVE_BOOT_COMPLETED',
      'android.permission.VIBRATE',
    ],
    predictiveBackGestureEnabled: false,
  },
  extra: {
    apiUrl: configuredApiUrl,
    eas: {
      projectId: '00000000-0000-0000-0000-000000000000',
    },
  },
  plugins: [
    'expo-router',
    [
      'expo-secure-store',
      {
        configureAndroidBackup: false,
        faceIDPermission: 'Allow LifeFlow to unlock your encrypted workspace.',
      },
    ],
    'expo-sqlite',
    [
      'expo-local-authentication',
      {
        faceIDPermission: 'Allow LifeFlow to verify your identity.',
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/android-icon-monochrome.png',
        color: '#0A84FF',
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          compileSdkVersion: 35,
          targetSdkVersion: 35,
          minSdkVersion: 24,
          buildToolsVersion: '35.0.0',
          usesCleartextTraffic: allowCleartextTraffic,
          enableProguardInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
        },
      },
    ],
    './plugins/withReleaseSigning',
  ],
  experiments: {
    typedRoutes: true,
  },
})
