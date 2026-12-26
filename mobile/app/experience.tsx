import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { GlassCard, PageHeader, Screen } from '../src/components/ui'
import { entertainmentApi } from '../src/api/domain'
import { router } from '../src/navigation/navigationRef'
import { useAppTheme, useAuthSync } from '../src/providers/AppProviders'

export default function ExperienceSelectScreen() {
  const { palette } = useAppTheme()
  const { user } = useAuthSync()
  const [lastExperience, setLastExperience] = useState<'personal' | 'entertainment' | 'playflow'>('personal')
  const [switching, setSwitching] = useState(false)

  useEffect(() => {
    void entertainmentApi
      .getExperience()
      .then((res) => {
        if (
          res.lastExperience === 'personal' ||
          res.lastExperience === 'entertainment' ||
          res.lastExperience === 'playflow'
        ) {
          setLastExperience(res.lastExperience)
        }
      })
      .catch(() => {})
  }, [])

  async function selectExperience(exp: 'personal' | 'entertainment') {
    if (switching) return
    setSwitching(true)
    try {
      await entertainmentApi.setExperience(exp).catch(() => {})
      if (exp === 'entertainment') {
        router.replace('/entertainment')
      } else {
        router.replace('/app/dashboard')
      }
    } finally {
      setSwitching(false)
    }
  }

  return (
    <Screen>
      <PageHeader
        title="Choose Experience"
        subtitle={
          lastExperience === 'playflow'
            ? `Welcome back, ${user?.name?.split(' ')[0] || 'User'} · Last used: PlayFlow (Web & Desktop)`
            : `Welcome back, ${user?.name?.split(' ')[0] || 'User'}`
        }
      />

      <View style={styles.cards}>
        <TouchableOpacity
          activeOpacity={0.88}
          disabled={switching}
          onPress={() => void selectExperience('personal')}
        >
          <GlassCard style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={[styles.iconWrap, { backgroundColor: 'rgba(79,70,229,0.16)' }]}>
                <Ionicons name="grid-outline" size={24} color="#6366F1" />
              </View>
              {lastExperience === 'personal' ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>Last Used</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.title, { color: palette.text }]}>LifeFlow Personal</Text>
            <Text style={[styles.desc, { color: palette.textMuted }]}>
              Notes, Tasks, Habits, Expenses, Analytics, Document Vault, and Academic Hub.
            </Text>
          </GlassCard>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.88}
          disabled={switching}
          onPress={() => void selectExperience('entertainment')}
        >
          <GlassCard style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={[styles.iconWrap, { backgroundColor: 'rgba(225,29,72,0.16)' }]}>
                <Ionicons name="film-outline" size={24} color="#F43F5E" />
              </View>
              {lastExperience === 'entertainment' ? (
                <View style={[styles.badge, { backgroundColor: 'rgba(225,29,72,0.18)' }]}>
                  <Text style={[styles.badgeText, { color: '#FB7185' }]}>Last Used</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.title, { color: palette.text }]}>LifeFlow Entertainment</Text>
            <Text style={[styles.desc, { color: palette.textMuted }]}>
              Movie Discovery, Watchlist, Watch Together rooms, Group Chat &amp; Friends.
            </Text>
          </GlassCard>
        </TouchableOpacity>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  cards: { gap: 14, marginTop: 8 },
  card: { padding: 18, gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconWrap: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: 'rgba(99,102,241,0.18)' },
  badgeText: { fontSize: 11, fontWeight: '700', color: '#818CF8' },
  title: { fontSize: 18, fontWeight: '700' },
  desc: { fontSize: 13, lineHeight: 19 },
})
