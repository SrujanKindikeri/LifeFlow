import React, { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Stack, useRouter, useSegments } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { AppProviders, useAppTheme, useAuthSync } from '../src/providers/AppProviders'

function RootNavigationGate() {
  const { status } = useAuthSync()
  const { palette, isDark } = useAppTheme()
  const segments = useSegments()
  const router = useRouter()

  useEffect(() => {
    if (status === 'loading') return
    const first = segments[0]
    const inAuthGroup = first === '(auth)'

    if (status === 'unauthenticated' && !inAuthGroup) {
      router.replace('/(auth)/login')
    } else if (status === 'authenticated' && (inAuthGroup || !first)) {
      router.replace('/(tabs)')
    }
  }, [status, segments, router])

  if (status === 'loading') {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: palette.background,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <ActivityIndicator size="large" color={palette.accent} />
      </View>
    )
  }

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.background } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="notifications"
          options={{
            presentation: 'modal',
            headerShown: false,
          }}
        />
      </Stack>
    </>
  )
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppProviders>
        <RootNavigationGate />
      </AppProviders>
    </GestureHandlerRootView>
  )
}
