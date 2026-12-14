import React, { useMemo } from 'react'
import { ActivityIndicator, Platform, StatusBar, View } from 'react-native'
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  type LinkingOptions,
  type NavigatorScreenParams,
} from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Ionicons from '@react-native-vector-icons/ionicons'

import LoginScreen from '../app/(auth)/login'
import SignupScreen from '../app/(auth)/signup'
import VerifyEmailScreen from '../app/(auth)/verify-email'
import ForgotPasswordScreen from '../app/(auth)/forgot-password'
import TwoFactorScreen from '../app/(auth)/2fa'
import DashboardScreen from '../app/(tabs)/index'
import MoneyScreen from '../app/(tabs)/money'
import NotesScreen from '../app/(tabs)/notes'
import ActivityScreen from '../app/(tabs)/activity'
import ProfileScreen from '../app/(tabs)/profile'
import NotificationsScreen from '../app/notifications'
import CalendarScreen from '../app/calendar'
import HabitsScreen from '../app/habits'
import AcademicScreen from '../app/academic'
import VaultScreen from '../app/vault'
import AssistantScreen from '../app/assistant'
import CommandCenterScreen from '../app/command-center'
import LegalScreen from '../app/legal'

import { AppProviders, useAppTheme, useAuthSync } from './providers/AppProviders'
import { FloatingAssistant } from './components/FloatingAssistant'
import { navigationRef } from './navigation/navigationRef'
import type {
  AuthStackParamList,
  MainTabsParamList,
} from './navigation/routeMapper'

type NavRootParamList = {
  Auth: NavigatorScreenParams<AuthStackParamList>
  MainTabs: NavigatorScreenParams<MainTabsParamList>
  Notifications: undefined
  Calendar: undefined
  Habits: undefined
  Academic: undefined
  Vault: undefined
  Assistant: undefined
  CommandCenter: undefined
  Legal: { docKey?: 'terms' | 'privacy' | 'cookies' | 'retention' } | undefined
}

const RootStack = createNativeStackNavigator<NavRootParamList>()
const AuthStack = createNativeStackNavigator<AuthStackParamList>()
const MainTabs = createBottomTabNavigator<MainTabsParamList>()

const LINKING_CONFIG: LinkingOptions<NavRootParamList> = {
  prefixes: ['lifeflow://'],
  config: {
    screens: {
      Auth: {
        screens: {
          Login: 'login',
          Signup: 'signup',
          VerifyEmail: 'verify-email',
          ForgotPassword: 'forgot-password',
          TwoFactor: '2fa',
        },
      },
      MainTabs: {
        screens: {
          Home: 'home',
          Money: 'money',
          Notes: 'notes',
          Activity: 'activity',
          Profile: 'profile',
        },
      },
      Notifications: 'notifications',
      Calendar: 'calendar',
      Habits: 'habits',
      Academic: 'academic',
      Vault: 'vault',
      Assistant: 'assistant',
      CommandCenter: 'command-center',
    },
  },
}

function AuthNavigator() {
  const { palette } = useAppTheme()
  return (
    <AuthStack.Navigator
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: palette.background },
        animation: 'slide_from_right',
      }}
    >
      <AuthStack.Screen name="Login" component={LoginScreen} />
      <AuthStack.Screen name="Signup" component={SignupScreen} />
      <AuthStack.Screen name="VerifyEmail" component={VerifyEmailScreen} />
      <AuthStack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
      <AuthStack.Screen name="TwoFactor" component={TwoFactorScreen} />
    </AuthStack.Navigator>
  )
}

function MainTabsNavigator() {
  const { palette } = useAppTheme()
  const { user } = useAuthSync()
  const insets = useSafeAreaInsets()
  const enabledSet = Array.isArray(user?.enabledFeatures) ? new Set(user.enabledFeatures) : null
  const showMoney = !enabledSet || enabledSet.has('money_records') || enabledSet.has('expenses')
  const showNotes = !enabledSet || enabledSet.has('notes')
  const showActivity = !enabledSet || enabledSet.has('activity')

  return (
    <MainTabs.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.accent,
        tabBarInactiveTintColor: palette.textMuted,
        tabBarStyle: {
          backgroundColor: palette.tabBar,
          borderTopColor: palette.border,
          borderTopWidth: 1,
          height: 58 + insets.bottom,
          paddingBottom: Math.max(insets.bottom, Platform.OS === 'android' ? 8 : 6),
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontSize: 11.5,
          fontWeight: '600',
        },
      }}
    >
      <MainTabs.Screen
        name="Home"
        component={DashboardScreen}
        options={{
          title: 'Home',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? 'home' : 'home-outline'}
              size={22}
              color={typeof color === 'string' ? color : palette.textMuted}
            />
          ),
        }}
      />
      {showMoney && (
        <MainTabs.Screen
          name="Money"
          component={MoneyScreen}
          options={{
            title: 'Money',
            tabBarIcon: ({ color, focused }) => (
              <Ionicons
                name={focused ? 'wallet' : 'wallet-outline'}
                size={22}
                color={typeof color === 'string' ? color : palette.textMuted}
              />
            ),
          }}
        />
      )}
      {showNotes && (
        <MainTabs.Screen
          name="Notes"
          component={NotesScreen}
          options={{
            title: 'Notes',
            tabBarIcon: ({ color, focused }) => (
              <Ionicons
                name={focused ? 'document-text' : 'document-text-outline'}
                size={22}
                color={typeof color === 'string' ? color : palette.textMuted}
              />
            ),
          }}
        />
      )}
      {showActivity && (
        <MainTabs.Screen
          name="Activity"
          component={ActivityScreen}
          options={{
            title: 'Activity',
            tabBarIcon: ({ color, focused }) => (
              <Ionicons
                name={focused ? 'pulse' : 'pulse-outline'}
                size={22}
                color={typeof color === 'string' ? color : palette.textMuted}
              />
            ),
          }}
        />
      )}
      <MainTabs.Screen
        name="Profile"
        component={ProfileScreen}
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? 'person-circle' : 'person-circle-outline'}
              size={23}
              color={typeof color === 'string' ? color : palette.textMuted}
            />
          ),
        }}
      />
    </MainTabs.Navigator>
  )
}

function RootNavigationGate() {
  const { status } = useAuthSync()
  const { palette, isDark } = useAppTheme()

  const navTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme
    return {
      ...base,
      colors: {
        ...base.colors,
        background: palette.background,
        card: palette.surface,
        text: palette.text,
        border: palette.border,
        primary: palette.accent,
      },
    }
  }, [isDark, palette])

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
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <ActivityIndicator size="large" color={palette.accent} />
      </View>
    )
  }

  return (
    <View style={{ flex: 1 }}>
      <NavigationContainer
        ref={navigationRef as never}
        theme={navTheme}
        linking={LINKING_CONFIG}
      >
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <RootStack.Navigator
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: palette.background },
          }}
        >
          {status === 'admin_authenticated' ? (
            <RootStack.Screen name="CommandCenter" component={CommandCenterScreen} />
          ) : status === 'authenticated' ? (
            <>
              <RootStack.Screen name="MainTabs" component={MainTabsNavigator} />
              <RootStack.Screen
                name="Notifications"
                component={NotificationsScreen}
                options={{ presentation: 'modal', headerShown: false }}
              />
              <RootStack.Screen name="Calendar" component={CalendarScreen} options={{ headerShown: false }} />
              <RootStack.Screen name="Habits" component={HabitsScreen} options={{ headerShown: false }} />
              <RootStack.Screen name="Academic" component={AcademicScreen} options={{ headerShown: false }} />
              <RootStack.Screen name="Vault" component={VaultScreen} options={{ headerShown: false }} />
              <RootStack.Screen name="Assistant" component={AssistantScreen} options={{ headerShown: false }} />
            </>
          ) : (
            <RootStack.Screen name="Auth" component={AuthNavigator} />
          )}
          <RootStack.Screen
            name="Legal"
            component={LegalScreen}
            options={{ presentation: 'modal', headerShown: false }}
          />
        </RootStack.Navigator>
      </NavigationContainer>
      {status === 'authenticated' ? <FloatingAssistant /> : null}
    </View>
  )
}

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppProviders>
        <RootNavigationGate />
      </AppProviders>
    </GestureHandlerRootView>
  )
}
