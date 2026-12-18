import React, { useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { appUpdatesApi, type MobileAppUpdateCheckResponse } from '../api/domain'
import { useAppTheme, useToast } from '../providers/AppProviders'

interface AppUpdateModalProps {
  visible: boolean
  updateInfo: MobileAppUpdateCheckResponse | null
  deviceId: string | null
  onClose: () => void
}

export function AppUpdateModal({
  visible,
  updateInfo,
  deviceId,
  onClose,
}: AppUpdateModalProps) {
  const { palette, isDark } = useAppTheme()
  const { showToast } = useToast()
  const [busy, setBusy] = useState(false)

  if (!visible || !updateInfo?.latestRelease) return null

  const rel = updateInfo.latestRelease
  const cardBg = isDark ? palette.surface : '#FFFFFF'
  const borderCol = isDark ? palette.border : '#E9EBF0'
  const accentBlue = '#3478F6'

  const handleUpdateNow = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (deviceId) {
        await appUpdatesApi
          .action({
            platform: 'android',
            deviceId,
            action: 'download_started',
            version: rel.version,
          })
          .catch(() => undefined)
      }
      await Linking.openURL(rel.downloadUrl)
      if (!updateInfo.mandatory) {
        onClose()
      }
    } catch {
      showToast('Unable to open APK download link.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const handleRemindLater = async () => {
    if (updateInfo.mandatory || busy) return
    onClose()
    if (deviceId) {
      await appUpdatesApi
        .action({
          platform: 'android',
          deviceId,
          action: 'dismiss',
          version: rel.version,
        })
        .catch(() => undefined)
    }
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!updateInfo.mandatory) void handleRemindLater()
      }}
    >
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: cardBg, borderColor: borderCol }]}>
          <View style={styles.headerRow}>
            <View style={styles.iconWrap}>
              <Ionicons name="sparkles" size={20} color={accentBlue} />
            </View>
            <View style={styles.flex}>
              <Text style={[styles.title, { color: palette.text }]}>
                A new LifeFlow update is available!
              </Text>
              <Text style={[styles.sub, { color: palette.textMuted }]}>
                LifeFlow v{rel.version} · Installed v{updateInfo.installedVersion}
              </Text>
            </View>
            {!updateInfo.mandatory ? (
              <TouchableOpacity
                onPress={() => void handleRemindLater()}
                style={styles.closeBtn}
                accessibilityLabel="Remind me later"
              >
                <Ionicons name="close" size={18} color={palette.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>

          {updateInfo.mandatory && updateInfo.mandatoryReason ? (
            <View style={styles.mandatoryBox}>
              <Ionicons name="warning-outline" size={16} color="#B45309" />
              <Text style={styles.mandatoryText}>{updateInfo.mandatoryReason}</Text>
            </View>
          ) : null}

          {rel.releaseNotes.length > 0 ? (
            <View style={styles.notesWrap}>
              <Text style={[styles.notesHeading, { color: palette.textMuted }]}>WHAT&apos;S NEW</Text>
              {rel.releaseNotes.slice(0, 6).map((note, idx) => (
                <View key={idx} style={styles.noteRow}>
                  <Text style={{ color: accentBlue, fontWeight: '700' }}>•</Text>
                  <Text style={[styles.noteText, { color: palette.textSecondary }]}>{note}</Text>
                </View>
              ))}
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            {!updateInfo.mandatory ? (
              <TouchableOpacity
                onPress={() => void handleRemindLater()}
                disabled={busy}
                style={[styles.secondaryBtn, { borderColor: borderCol }]}
              >
                <Text style={[styles.secondaryBtnText, { color: palette.textSecondary }]}>
                  Remind Me Later
                </Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              onPress={() => void handleUpdateNow()}
              disabled={busy}
              style={[styles.primaryBtn, { backgroundColor: accentBlue }]}
            >
              {busy ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="download-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>Update Now</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.42)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  flex: { flex: 1 },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(52, 120, 246, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 15.5, fontWeight: '700', letterSpacing: -0.2 },
  sub: { fontSize: 12, marginTop: 2 },
  closeBtn: { padding: 4 },
  mandatoryBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  mandatoryText: { flex: 1, fontSize: 12, color: '#92400E', lineHeight: 17 },
  notesWrap: { marginTop: 14, gap: 6 },
  notesHeading: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  noteRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  noteText: { flex: 1, fontSize: 13, lineHeight: 18 },
  actionsRow: { flexDirection: 'row', gap: 10, marginTop: 18 },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '600' },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
})
