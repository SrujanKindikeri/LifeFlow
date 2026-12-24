import React, { useEffect, useState } from 'react'
import { Linking, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { GlassCard, PageHeader, Screen } from '../src/components/ui'
import { entertainmentApi } from '../src/api/domain'
import { router } from '../src/navigation/navigationRef'
import { useAppTheme, useToast } from '../src/providers/AppProviders'

type EntTab = 'discover' | 'watchlist' | 'rooms' | 'friends'

export default function EntertainmentScreen({ route }: { route?: { params?: { tab?: EntTab } } }) {
  const { palette } = useAppTheme()
  const { showToast } = useToast()
  const [tab, setTab] = useState<EntTab>(route?.params?.tab ?? 'discover')
  const [catalog, setCatalog] = useState<
    Array<{ id: string; title: string; tagline: string; releaseYear: number; rating: number; streamUrl: string }>
  >([])
  const [watchlist, setWatchlist] = useState<Array<{ _id: string; movieId: string; title: string; status: string }>>([])
  const [rooms, setRooms] = useState<
    Array<{ _id: string; roomCode: string; name: string; movieTitle: string; participants: Array<{ name: string }> }>
  >([])
  const [friends, setFriends] = useState<Array<{ friendshipId: string; name: string; publicId: string }>>([])
  const [joinCode, setJoinCode] = useState('')

  useEffect(() => {
    void loadData()
  }, [])

  async function loadData() {
    const [cat, wl, rm, fr] = await Promise.all([
      entertainmentApi.getCatalog().catch(() => ({ items: [] })),
      entertainmentApi.getWatchlist().catch(() => ({ items: [] })),
      entertainmentApi.getRooms().catch(() => ({ rooms: [] })),
      entertainmentApi.getFriends().catch(() => ({ friends: [] })),
    ])
    setCatalog(cat.items ?? [])
    setWatchlist(wl.items ?? [])
    setRooms(rm.rooms ?? [])
    setFriends(fr.friends ?? [])
  }

  async function switchToPersonal() {
    await entertainmentApi.setExperience('personal').catch(() => {})
    router.replace('/app/dashboard')
  }

  async function handleJoinRoom() {
    if (!joinCode.trim()) return
    try {
      const res = await entertainmentApi.joinRoom(joinCode.trim().toUpperCase())
      showToast(`Joined ${res.room.name}`, 'success')
      setJoinCode('')
      void loadData()
    } catch {
      showToast('Could not join room', 'danger')
    }
  }

  return (
    <Screen>
      <PageHeader
        title="LifeFlow Entertainment"
        subtitle="Discover, Watchlist & Watch Together"
        right={
          <TouchableOpacity
            onPress={() => void switchToPersonal()}
            style={styles.switchBtn}
          >
            <Ionicons name="grid-outline" size={14} color="#818CF8" />
            <Text style={styles.switchText}>Personal</Text>
          </TouchableOpacity>
        }
      />

      <View style={styles.tabsRow}>
        {(['discover', 'watchlist', 'rooms', 'friends'] as EntTab[]).map((t) => (
          <TouchableOpacity
            key={t}
            onPress={() => setTab(t)}
            style={[
              styles.tabPill,
              { backgroundColor: tab === t ? '#E11D48' : palette.surface },
            ]}
          >
            <Text style={[styles.tabText, { color: tab === t ? '#FFFFFF' : palette.textMuted }]}>
              {t.charAt(0).toUpperCase() + t.slice(1)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === 'discover' && (
        <View style={styles.list}>
          {catalog.map((m) => (
            <GlassCard key={m.id} style={styles.itemCard}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>{m.title}</Text>
              <Text style={[styles.itemSub, { color: palette.textMuted }]}>
                {m.releaseYear} • Rating {m.rating} — {m.tagline}
              </Text>
              <View style={styles.actionsRow}>
                <TouchableOpacity
                  onPress={() => void Linking.openURL(m.streamUrl)}
                  style={styles.primaryBtn}
                >
                  <Text style={styles.primaryBtnText}>Watch Stream</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    void entertainmentApi
                      .addToWatchlist(m.id)
                      .then(() => {
                        showToast('Added to Watchlist', 'success')
                        void loadData()
                      })
                      .catch(() => showToast('Failed to add', 'danger'))
                  }}
                  style={[styles.secondaryBtn, { borderColor: palette.border }]}
                >
                  <Text style={[styles.secondaryBtnText, { color: palette.text }]}>+ Watchlist</Text>
                </TouchableOpacity>
              </View>
            </GlassCard>
          ))}
        </View>
      )}

      {tab === 'watchlist' && (
        <View style={styles.list}>
          {watchlist.length === 0 ? (
            <Text style={[styles.empty, { color: palette.textMuted }]}>Your watchlist is empty.</Text>
          ) : (
            watchlist.map((w) => (
              <GlassCard key={w._id} style={styles.itemCard}>
                <Text style={[styles.itemTitle, { color: palette.text }]}>{w.title}</Text>
                <Text style={[styles.itemSub, { color: palette.textMuted }]}>
                  Status: {w.status.replace('_', ' ')}
                </Text>
              </GlassCard>
            ))
          )}
        </View>
      )}

      {tab === 'rooms' && (
        <View style={styles.list}>
          <GlassCard style={styles.itemCard}>
            <Text style={[styles.itemTitle, { color: palette.text }]}>Join by Room Code</Text>
            <View style={styles.actionsRow}>
              <TextInput
                value={joinCode}
                onChangeText={setJoinCode}
                placeholder="Enter 6-char code"
                placeholderTextColor={palette.textMuted}
                style={[styles.input, { color: palette.text, borderColor: palette.border }]}
                autoCapitalize="characters"
              />
              <TouchableOpacity onPress={() => void handleJoinRoom()} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Join</Text>
              </TouchableOpacity>
            </View>
          </GlassCard>
          {rooms.map((r) => (
            <GlassCard key={r._id} style={styles.itemCard}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>
                {r.name} ({r.roomCode})
              </Text>
              <Text style={[styles.itemSub, { color: palette.textMuted }]}>
                {r.movieTitle} • {r.participants?.length ?? 1} watching
              </Text>
            </GlassCard>
          ))}
        </View>
      )}

      {tab === 'friends' && (
        <View style={styles.list}>
          {friends.length === 0 ? (
            <Text style={[styles.empty, { color: palette.textMuted }]}>No friends added yet.</Text>
          ) : (
            friends.map((f) => (
              <GlassCard key={f.friendshipId} style={styles.itemCard}>
                <Text style={[styles.itemTitle, { color: palette.text }]}>{f.name}</Text>
                <Text style={[styles.itemSub, { color: palette.textMuted }]}>{f.publicId}</Text>
              </GlassCard>
            ))
          )}
        </View>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  switchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(99,102,241,0.16)',
  },
  switchText: { fontSize: 12, fontWeight: '600', color: '#818CF8' },
  tabsRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  tabPill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  tabText: { fontSize: 12, fontWeight: '600' },
  list: { gap: 12 },
  itemCard: { padding: 14, gap: 8 },
  itemTitle: { fontSize: 15, fontWeight: '700' },
  itemSub: { fontSize: 12 },
  actionsRow: { flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 4 },
  primaryBtn: { backgroundColor: '#E11D48', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  secondaryBtn: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  secondaryBtnText: { fontSize: 12, fontWeight: '600' },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, fontSize: 13 },
  empty: { textAlign: 'center', paddingVertical: 24, fontSize: 13 },
})
