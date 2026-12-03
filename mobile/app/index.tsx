import React from 'react'
import { ActivityIndicator, View } from 'react-native'
import { useAppTheme } from '../src/providers/AppProviders'

export default function IndexRedirectScreen() {
  const { palette } = useAppTheme()
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: palette.background,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <ActivityIndicator size="large" color={palette.accent} />
    </View>
  )
}
