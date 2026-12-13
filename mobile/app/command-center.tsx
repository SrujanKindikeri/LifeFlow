import React, { useCallback, useState } from 'react'
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { commandCenterApi } from '../src/api/domain'
import { AdminAcademicVerificationSection } from '../src/components/AcademicVerificationMobile'
import {
  Badge,
  Button,
  GlassCard,
  InputField,
  Screen,
} from '../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'
import type {
  AdminDirectoryUser,
  AdminOperatorItem,
  CommandCenterOverview,
} from '../src/types'

type ModuleTab = 'overview' | 'users' | 'academic' | 'apps' | 'security' | 'storage' | 'ops' | 'audit'

const MODULE_TABS: Array<{ id: ModuleTab; label: string }> = [
  { id: 'overview', label: 'A Overview' },
  { id: 'users', label: 'B Users' },
  { id: 'academic', label: 'Academic' },
  { id: 'apps', label: 'C Apps' },
  { id: 'security', label: 'D Security' },
  { id: 'storage', label: 'E Storage' },
  { id: 'ops', label: 'F Ops' },
  { id: 'audit', label: 'G Audit' },
]

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export default function CommandCenterScreen() {
  const { palette } = useAppTheme()
  const { adminUser, signOut } = useAuthSync()
  const { showToast } = useToast()

  const [activeTab, setActiveTab] = useState<ModuleTab>('overview')
  const [overview, setOverview] = useState<CommandCenterOverview | null>(null)
  const [users, setUsers] = useState<AdminDirectoryUser[]>([])
  const [admins, setAdmins] = useState<AdminOperatorItem[]>([])
  const [userSearch, setUserSearch] = useState('')
  const [userFilter, setUserFilter] = useState<'all' | 'active' | 'suspended' | 'deleted'>('all')
  const [refreshing, setRefreshing] = useState(false)

  // Announcement inputs
  const [annTitle, setAnnTitle] = useState('')
  const [annBody, setAnnBody] = useState('')

  // Sensitive operation confirmation + password re-auth modal
  const [reauthModal, setReauthModal] = useState<{
    title: string
    payload: Parameters<typeof commandCenterApi.runOperation>[0]
    needsPassword: boolean
  } | null>(null)
  const [adminPassword, setAdminPassword] = useState('')
  const [opBusy, setOpBusy] = useState(false)

  const loadData = useCallback(async () => {
    try {
      const [ov, userRes] = await Promise.all([
        commandCenterApi.getOverview(true),
        commandCenterApi.listUsers({
          q: userSearch.trim() || undefined,
          status: userFilter,
          limit: 30,
        }),
      ])
      setOverview(ov)
      setUsers(userRes.users ?? [])
      if (adminUser?.role === 'super_admin') {
        const admRes = await commandCenterApi.listAdmins().catch(() => ({ admins: [] }))
        setAdmins(admRes.admins ?? [])
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load Command Center', 'danger')
    }
  }, [adminUser?.role, showToast, userFilter, userSearch])

  React.useEffect(() => {
    void loadData()
  }, [loadData])

  const handleRefresh = async () => {
    setRefreshing(true)
    await loadData()
    setRefreshing(false)
  }

  const handleUserAction = async (u: AdminDirectoryUser, action: 'suspend' | 'activate') => {
    try {
      await commandCenterApi.actOnUser(
        u._id,
        action,
        action === 'suspend' ? 'Suspended from Android Command Center' : undefined,
      )
      showToast(`User ${u.publicId} ${action === 'suspend' ? 'suspended' : 'activated'}`, 'success')
      await loadData()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'User action failed', 'danger')
    }
  }

  const executePendingOp = async () => {
    if (!reauthModal) return
    if (reauthModal.needsPassword && !adminPassword) {
      showToast('Enter your current admin password.', 'warning')
      return
    }
    setOpBusy(true)
    try {
      const res = await commandCenterApi.runOperation({
        ...reauthModal.payload,
        adminPassword: reauthModal.needsPassword ? adminPassword : undefined,
      })
      showToast(res.message || 'Command Center operation completed', 'success')
      setReauthModal(null)
      setAdminPassword('')
      await loadData()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Operation denied', 'danger')
    } finally {
      setOpBusy(false)
    }
  }

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      {/* Admin Header */}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text }]}>Command Center</Text>
          <Text style={[styles.sub, { color: palette.textMuted }]}>
            {adminUser?.email} ({adminUser?.role?.replace('_', ' ')})
          </Text>
        </View>
        {overview?.operations.maintenanceMode ? <Badge label="Maintenance ON" tone="warning" /> : null}
        <TouchableOpacity
          onPress={() => void signOut()}
          style={[styles.signOutBtn, { backgroundColor: palette.dangerSoft }]}
        >
          <Ionicons name="log-out-outline" size={16} color={palette.danger} />
          <Text style={{ color: palette.danger, fontSize: 12, fontWeight: '700' }}>Exit</Text>
        </TouchableOpacity>
      </View>

      {/* Module Tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
        <View style={styles.tabRow}>
          {MODULE_TABS.map((t) => {
            const active = activeTab === t.id
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => setActiveTab(t.id)}
                style={[
                  styles.tabChip,
                  {
                    backgroundColor: active ? palette.accent : palette.surface,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text style={{ color: active ? '#FFF' : palette.text, fontSize: 12.5, fontWeight: '700' }}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </ScrollView>

      {/* Module A: Overview */}
      {activeTab === 'overview' && overview ? (
        <>
          <GlassCard>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Users & Sessions</Text>
            <View style={styles.grid}>
              <StatTile label="Total Users" value={String(overview.overview.users.total)} palette={palette} />
              <StatTile label="Active" value={String(overview.overview.users.active)} palette={palette} />
              <StatTile label="Suspended" value={String(overview.overview.users.suspended)} palette={palette} />
              <StatTile label="Live Sessions" value={String(overview.overview.users.activeSessions)} palette={palette} />
            </View>
          </GlassCard>
          <GlassCard>
            <Text style={[styles.cardTitle, { color: palette.text }]}>System & Background Jobs</Text>
            <InfoRow label="MongoDB" value={overview.overview.health.dbConnected ? 'Connected' : 'Down'} palette={palette} />
            <InfoRow label="API Events / Failures (24h)" value={`${overview.overview.health.apiEvents24h} / ${overview.overview.health.apiFailures24h}`} palette={palette} />
            <InfoRow label="Queued Notifications" value={String(overview.overview.backgroundJobs.pendingNotifications)} palette={palette} />
            <InfoRow label="Failed Notifications (24h)" value={String(overview.overview.backgroundJobs.failedNotifications24h)} palette={palette} />
          </GlassCard>
        </>
      ) : null}

      {/* Module B: Users & Role Management */}
      {activeTab === 'users' ? (
        <>
          <InputField value={userSearch} onChangeText={setUserSearch} placeholder="Search name, email, LF-ID..." />
          <View style={[styles.tabRow, { marginBottom: 10 }]}>
            {(['all', 'active', 'suspended', 'deleted'] as const).map((st) => (
              <TouchableOpacity
                key={st}
                onPress={() => setUserFilter(st)}
                style={[
                  styles.tabChip,
                  {
                    backgroundColor: userFilter === st ? palette.accent : palette.surface,
                    borderColor: palette.border,
                  },
                ]}
              >
                <Text style={{ color: userFilter === st ? '#FFF' : palette.text, fontSize: 12, textTransform: 'capitalize' }}>
                  {st}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {users.map((u) => (
            <GlassCard key={u._id}>
              <View style={styles.headerRow}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: palette.text, fontWeight: '700', fontSize: 15 }}>{u.name}</Text>
                  <Text style={{ color: palette.textMuted, fontSize: 12 }}>
                    {u.publicId} • {u.email}
                  </Text>
                </View>
                <Badge
                  label={u.accountStatus}
                  tone={u.accountStatus === 'active' ? 'success' : u.accountStatus === 'suspended' ? 'warning' : 'danger'}
                />
              </View>
              {adminUser?.role === 'super_admin' || adminUser?.role === 'admin' || adminUser?.role === 'support' ? (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  {u.accountStatus === 'suspended' ? (
                    <Button
                      title="Activate"
                      variant="secondary"
                      onPress={() => void handleUserAction(u, 'activate')}
                      style={{ flex: 1 }}
                    />
                  ) : u.accountStatus === 'active' ? (
                    <Button
                      title="Suspend"
                      variant="danger"
                      onPress={() => void handleUserAction(u, 'suspend')}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                </View>
              ) : null}
            </GlassCard>
          ))}
          {admins.length > 0 ? (
            <GlassCard>
              <Text style={[styles.cardTitle, { color: palette.text }]}>Admin Operators</Text>
              {admins.map((a) => (
                <InfoRow key={a._id} label={a.email} value={`${a.role}${a.isActive ? '' : ' (disabled)'}`} palette={palette} />
              ))}
            </GlassCard>
          ) : null}
        </>
      ) : null}

      {/* Module: Academic Verification */}
      {activeTab === 'academic' ? <AdminAcademicVerificationSection /> : null}

      {/* Module C: Application Monitoring */}
      {activeTab === 'apps' && overview ? (
        overview.monitoring.platforms.map((p) => (
          <GlassCard key={p.platform}>
            <View style={styles.headerRow}>
              <Text style={[styles.cardTitle, { color: palette.text, textTransform: 'capitalize', flex: 1 }]}>
                {p.platform === 'desktop' ? 'Windows Desktop' : p.platform} App
              </Text>
              <Badge label={p.telemetryAvailable ? 'Telemetry Active' : 'No Recent Telemetry'} tone={p.telemetryAvailable ? 'success' : 'neutral'} />
            </View>
            <InfoRow label="Active (15m)" value={String(p.activeSessions15m)} palette={palette} />
            <InfoRow label="Sessions (24h)" value={String(p.sessions24h)} palette={palette} />
            <InfoRow label="Versions" value={p.versions.length > 0 ? p.versions.join(', ') : 'None reported'} palette={palette} />
          </GlassCard>
        ))
      ) : null}

      {/* Module D: Security Center */}
      {activeTab === 'security' && overview ? (
        <>
          <GlassCard>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Security Posture (24h)</Text>
            <InfoRow label="Failed Logins" value={String(overview.security.failedLogins24h)} palette={palette} />
            <InfoRow label="Revoked Sessions" value={String(overview.security.revokedSessions24h)} palette={palette} />
          </GlassCard>
          <GlassCard>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Suspicious IPs</Text>
            {overview.security.suspiciousIps.length === 0 ? (
              <Text style={{ color: palette.textMuted, fontSize: 12.5 }}>No suspicious IPs flagged.</Text>
            ) : (
              overview.security.suspiciousIps.map((s) => (
                <InfoRow key={s.ip} label={s.ip} value={`${s.failures24h} failures`} palette={palette} />
              ))
            )}
          </GlassCard>
        </>
      ) : null}

      {/* Module E: Storage Management */}
      {activeTab === 'storage' && overview ? (
        <GlassCard>
          <Text style={[styles.cardTitle, { color: palette.text }]}>Storage Telemetry ({overview.storage.backend})</Text>
          <Text style={{ color: palette.textMuted, fontSize: 12, marginBottom: 8 }}>
            Privacy Guard: Aggregated byte totals & counts only. Zero document filenames or contents are exposed.
          </Text>
          <InfoRow label="Total Combined Storage" value={formatBytes(overview.storage.totalCombinedBytes)} palette={palette} />
          <InfoRow label="Vault Documents" value={`${overview.storage.vault.documentCount} (${overview.storage.vault.pinProtectedCount} PIN locked)`} palette={palette} />
          <InfoRow label="Upload Rejections (24h)" value={String(overview.storage.uploadFailures24h)} palette={palette} />
          {overview.storage.perUserUsage.map((u) => (
            <InfoRow
              key={u.userId}
              label={`${u.publicId} (${u.documentCount} docs)`}
              value={`${formatBytes(u.usedBytes)} (${u.quotaPct}%)`}
              palette={palette}
            />
          ))}
        </GlassCard>
      ) : null}

      {/* Module F: System Operations */}
      {activeTab === 'ops' && overview ? (
        <>
          <GlassCard>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Sensitive Operations (Re-auth Required)</Text>
            <View style={{ gap: 10, marginTop: 10 }}>
              <Button
                title="Trigger Notification Scheduler"
                variant="secondary"
                onPress={() =>
                  setReauthModal({
                    title: 'Run Notification Scheduler',
                    payload: { operation: 'trigger_job', job: 'notifications', confirm: true },
                    needsPassword: true,
                  })
                }
              />
              <Button
                title="Trigger Subscription Scheduler"
                variant="secondary"
                onPress={() =>
                  setReauthModal({
                    title: 'Run Subscription Scheduler',
                    payload: { operation: 'trigger_job', job: 'subscriptions', confirm: true },
                    needsPassword: true,
                  })
                }
              />
              {adminUser?.role === 'super_admin' ? (
                <Button
                  title={overview.operations.maintenanceMode ? 'Disable Maintenance Mode' : 'Enable Maintenance Mode'}
                  variant="danger"
                  onPress={() =>
                    setReauthModal({
                      title: overview.operations.maintenanceMode
                        ? 'Disable Maintenance Mode'
                        : 'Enable Maintenance Mode',
                      payload: {
                        operation: 'toggle_maintenance',
                        maintenanceEnabled: !overview.operations.maintenanceMode,
                        confirm: true,
                      },
                      needsPassword: true,
                    })
                  }
                />
              ) : null}
              <Button
                title="Record Backup Health Check"
                variant="secondary"
                onPress={() =>
                  setReauthModal({
                    title: 'Record Backup Verification',
                    payload: { operation: 'record_backup_check', confirm: true },
                    needsPassword: false,
                  })
                }
              />
            </View>
          </GlassCard>

          <GlassCard>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Post System Announcement</Text>
            <InputField label="Title" value={annTitle} onChangeText={setAnnTitle} placeholder="Scheduled maintenance notice" />
            <InputField label="Message" value={annBody} onChangeText={setAnnBody} multiline />
            <Button
              title="Publish Announcement"
              onPress={() => {
                if (!annTitle.trim() || !annBody.trim()) {
                  showToast('Title and message are required.', 'warning')
                  return
                }
                setReauthModal({
                  title: 'Publish Announcement',
                  payload: {
                    operation: 'create_announcement',
                    announcement: { title: annTitle.trim(), body: annBody.trim(), type: 'info' },
                    confirm: true,
                  },
                  needsPassword: false,
                })
              }}
            />
          </GlassCard>
        </>
      ) : null}

      {/* Module G: Immutable Audit Logs */}
      {activeTab === 'audit' && overview ? (
        <GlassCard>
          <Text style={[styles.cardTitle, { color: palette.text }]}>Immutable Audit Trail</Text>
          {overview.auditLogs.map((log) => (
            <View key={log._id} style={[styles.auditItem, { borderBottomColor: palette.border }]}>
              <View style={styles.headerRow}>
                <Text style={{ color: palette.text, fontWeight: '700', flex: 1 }}>{log.action}</Text>
                <Badge label={log.result} tone={log.result === 'success' ? 'success' : 'danger'} />
              </View>
              <Text style={{ color: palette.textMuted, fontSize: 12 }}>
                {log.actorEmail || 'system'} ({log.actorRole || 'admin'}) •{' '}
                {new Date(log.createdAt).toLocaleString()}
              </Text>
            </View>
          ))}
        </GlassCard>
      ) : null}

      {/* Re-auth & Confirmation Modal */}
      <Modal visible={Boolean(reauthModal)} animationType="fade" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text, marginBottom: 8 }]}>{reauthModal?.title}</Text>
            <Text style={{ color: palette.textSecondary, fontSize: 13, marginBottom: 10 }}>
              Confirm this administrative action{reauthModal?.needsPassword ? ' by verifying your admin password.' : '.'}
            </Text>
            {reauthModal?.needsPassword ? (
              <InputField
                label="Admin Password"
                value={adminPassword}
                onChangeText={setAdminPassword}
                secureTextEntry
              />
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                title="Cancel"
                variant="secondary"
                onPress={() => {
                  setReauthModal(null)
                  setAdminPassword('')
                }}
                style={{ flex: 1 }}
              />
              <Button title="Confirm" loading={opBusy} onPress={() => void executePendingOp()} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  )
}

function StatTile({
  label,
  value,
  palette,
}: {
  label: string
  value: string
  palette: ReturnType<typeof useAppTheme>['palette']
}) {
  return (
    <View style={[styles.tile, { backgroundColor: palette.surfaceMuted }]}>
      <Text style={{ color: palette.textMuted, fontSize: 11.5 }}>{label}</Text>
      <Text style={{ color: palette.text, fontSize: 18, fontWeight: '700', marginTop: 2 }}>{value}</Text>
    </View>
  )
}

function InfoRow({
  label,
  value,
  palette,
}: {
  label: string
  value: string
  palette: ReturnType<typeof useAppTheme>['palette']
}) {
  return (
    <View style={styles.infoRow}>
      <Text style={{ color: palette.textSecondary, fontSize: 13, flex: 1 }}>{label}</Text>
      <Text style={{ color: palette.text, fontSize: 13, fontWeight: '600' }}>{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, gap: 8 },
  title: { fontSize: 23, fontWeight: '700', letterSpacing: -0.3 },
  sub: { fontSize: 12 },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  tabRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  tabChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  cardTitle: { fontSize: 16, fontWeight: '700', marginBottom: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  tile: { width: '48%', padding: 12, borderRadius: 12 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, gap: 8 },
  auditItem: { paddingVertical: 8, borderBottomWidth: 1 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.52)', justifyContent: 'center', padding: 18 },
  modalCard: { borderRadius: 20, borderWidth: 1, padding: 18 },
})
