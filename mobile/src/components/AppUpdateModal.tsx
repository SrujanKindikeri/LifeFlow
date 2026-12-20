import React, { useEffect, useState } from 'react'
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
import {
  cancelApkDownload,
  canInstallApkPackages,
  downloadAndVerifyApkUpdate,
  isNativeApkUpdaterAvailable,
  launchVerifiedApkInstaller,
  openAndroidInstallSettings,
  subscribeApkDownloadProgress,
} from '../modules/appUpdater'
import { secureStorage } from '../security/secureStorage'
import { useAppTheme, useToast } from '../providers/AppProviders'

interface AppUpdateModalProps {
  visible: boolean
  updateInfo: MobileAppUpdateCheckResponse | null
  deviceId: string | null
  onClose: () => void
}

type UpdateStage =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'permission_required'
  | 'ready_to_install'
  | 'error'

export function AppUpdateModal({
  visible,
  updateInfo,
  deviceId,
  onClose,
}: AppUpdateModalProps) {
  const { palette, isDark } = useAppTheme()
  const { showToast } = useToast()

  const [stage, setStage] = useState<UpdateStage>('idle')
  const [progressPct, setProgressPct] = useState(0)
  const [verifiedPath, setVerifiedPath] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!visible) {
      setStage('idle')
      setProgressPct(0)
      setErrorMsg(null)
      return
    }
    const unsub = subscribeApkDownloadProgress((p) => {
      setProgressPct(Math.round(p.percent))
      if (p.percent >= 100) {
        setStage('verifying')
      }
    })
    return () => {
      unsub()
    }
  }, [visible])

  if (!visible || !updateInfo?.latestRelease) return null

  const rel = updateInfo.latestRelease
  const cardBg = isDark ? palette.surface : '#FFFFFF'
  const borderCol = isDark ? palette.border : '#E9EBF0'
  const accentBlue = '#3478F6'
  const busy = stage === 'downloading' || stage === 'verifying'

  const launchInstaller = async (filePath: string) => {
    const allowed = await canInstallApkPackages()
    if (!allowed) {
      setStage('permission_required')
      return
    }
    await secureStorage.setPendingUpdateVersion(rel.version).catch(() => undefined)
    await launchVerifiedApkInstaller(filePath)
    setStage('ready_to_install')
  }

  const handleUpdateNow = async () => {
    if (busy) return
    setErrorMsg(null)

    if (!isNativeApkUpdaterAvailable) {
      if (!rel.downloadUrl.startsWith('https://')) {
        setErrorMsg('Update URL must use HTTPS.')
        setStage('error')
        return
      }
      await Linking.openURL(rel.downloadUrl)
      if (!updateInfo.mandatory) onClose()
      return
    }

    if (verifiedPath && stage === 'permission_required') {
      try {
        await launchInstaller(verifiedPath)
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to start installer.')
        setStage('error')
      }
      return
    }

    setStage('downloading')
    setProgressPct(0)
    try {
      if (deviceId) {
        void appUpdatesApi
          .action({
            platform: 'android',
            deviceId,
            action: 'download_started',
            version: rel.version,
          })
          .catch(() => undefined)
      }

      const verified = await downloadAndVerifyApkUpdate(rel.downloadUrl, rel.version)
      if (deviceId) {
        void appUpdatesApi
          .action({
            platform: 'android',
            deviceId,
            action: 'download_succeeded',
            version: rel.version,
          })
          .catch(() => undefined)
      }
      setVerifiedPath(verified.filePath)
      await launchInstaller(verified.filePath)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to download APK update.'
      if (msg.toLowerCase().includes('cancel')) {
        setStage('idle')
        setProgressPct(0)
        showToast('Update download cancelled.', 'info')
        return
      }
      if (deviceId) {
        void appUpdatesApi
          .action({
            platform: 'android',
            deviceId,
            action: 'download_failed',
            version: rel.version,
            error: msg,
          })
          .catch(() => undefined)
      }
      setErrorMsg(msg)
      setStage('error')
    }
  }

  const handleCancelOrLater = async () => {
    if (stage === 'downloading') {
      cancelApkDownload()
      setStage('idle')
      setProgressPct(0)
      return
    }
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
        if (!updateInfo.mandatory && !busy) void handleCancelOrLater()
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
                {rel.title || 'A new LifeFlow update is available!'}
              </Text>
              <Text style={[styles.sub, { color: palette.textMuted }]}>
                LifeFlow v{rel.version} · Installed v{updateInfo.installedVersion}
              </Text>
            </View>
            {!updateInfo.mandatory && !busy ? (
              <TouchableOpacity
                onPress={() => void handleCancelOrLater()}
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

          {(stage === 'downloading' || stage === 'verifying') && (
            <View style={styles.progressBox}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.max(4, progressPct)}%`, backgroundColor: accentBlue }]} />
              </View>
              <Text style={[styles.progressText, { color: palette.textMuted }]}>
                {stage === 'verifying'
                  ? 'Verifying APK signature & integrity…'
                  : `Downloading update… ${progressPct}%`}
              </Text>
            </View>
          )}

          {stage === 'permission_required' && (
            <View style={styles.mandatoryBox}>
              <Ionicons name="shield-checkmark-outline" size={16} color="#B45309" />
              <View style={styles.flex}>
                <Text style={styles.mandatoryText}>
                  Allow &quot;Install unknown apps&quot; for LifeFlow in Android Settings, then tap Install Update.
                </Text>
                <TouchableOpacity
                  onPress={() => void openAndroidInstallSettings()}
                  style={{ marginTop: 6 }}
                >
                  <Text style={{ color: accentBlue, fontSize: 12, fontWeight: '700' }}>
                    Open Install Permission Settings →
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {stage === 'error' && errorMsg ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={16} color="#DC2626" />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            {(!updateInfo.mandatory || stage === 'downloading') ? (
              <TouchableOpacity
                onPress={() => void handleCancelOrLater()}
                disabled={stage === 'verifying'}
                style={[styles.secondaryBtn, { borderColor: borderCol }]}
              >
                <Text style={[styles.secondaryBtnText, { color: palette.textSecondary }]}>
                  {stage === 'downloading' ? 'Cancel' : 'Remind Me Later'}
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
                  <Text style={styles.primaryBtnText}>
                    {stage === 'error'
                      ? 'Retry Update'
                      : stage === 'permission_required'
                        ? 'Install Update'
                        : stage === 'ready_to_install'
                          ? 'Open Installer Again'
                          : 'Update Now'}
                  </Text>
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
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorText: { flex: 1, fontSize: 12, color: '#991B1B', lineHeight: 17 },
  progressBox: { marginTop: 14, gap: 6 },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(148, 163, 184, 0.25)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 999 },
  progressText: { fontSize: 11.5, fontWeight: '500' },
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
