import React from 'react'
import { Stack } from 'expo-router'
import { useAppTheme } from '../../src/providers/AppProviders'

export default function AuthLayout() {
  const { palette } = useAppTheme()
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: palette.background },
        animation: 'slide_from_right',
      }}
    >
      <Stack.Screen name="login" />
      <Stack.Screen name="signup" />
      <Stack.Screen name="verify-email" />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="2fa" />
    </Stack>
  )
}
