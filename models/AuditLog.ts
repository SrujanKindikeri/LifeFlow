/**
 * models/AuditLog.ts — Immutable audit trail for privileged administrator actions.
 *
 * WRITE POLICY
 * ────────────
 * Records are written ONLY by server-side code in API route handlers.
 * No client component, user-facing API, or external service writes here.
 * Records are NEVER modified or deleted after creation (no update/delete).
 *
 * RETENTION
 * ─────────
 * No TTL index — audit logs are retained indefinitely.
 * Archiving is an operations task, not an application concern.
 *
 * SECURITY
 * ────────
 * NEVER log: passwords, password hashes, session tokens, OTPs, reset tokens,
 * SMTP credentials, API keys, or any field from the BLOCKED_FIELDS list in logger.ts.
 * Safe metadata only: IDs, names, emails (when strictly necessary), counts, status flags.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'
import type { AdminRole } from './AdminUser'

// ── Action categories ─────────────────────────────────────────────────────────
export type AuditAction =
  // Auth & OTP
  | 'admin_login'
  | 'admin_logout'
  | 'admin_login_failed'
  | 'admin_otp_requested'
  | 'admin_otp_verified'
  | 'admin_otp_failed'
  | 'admin_session_expired'
  // User management
  | 'user_viewed'
  | 'user_suspended'
  | 'user_activated'
  | 'user_deleted'
  | 'user_restored'
  | 'user_session_revoked'
  // Admin & Staff management
  | 'admin_created'
  | 'admin_deactivated'
  | 'admin_activated'
  | 'admin_role_changed'
  | 'admin_deleted'
  | 'staff_created'
  | 'staff_activated'
  | 'staff_activation_resent'
  | 'staff_suspended'
  | 'staff_revoked'
  | 'staff_deleted'
  | 'staff_updated'
  // Roles & Permissions
  | 'role_created'
  | 'role_updated'
  | 'role_deleted'
  | 'permission_changed'
  | 'permission_denied'
  | 'publish_app_release'
  | 'create_draft_app_release'
  | 'edit_app_release'
  | 'unpublish_app_release'
  | 'disable_app_release'
  | 'rollback_app_release'
  | 'create_update_campaign'
  | 'update_update_campaign'
  | 'retry_campaign_notifications'
  // Placement
  | 'placement_created'
  | 'placement_edited'
  | 'placement_published'
  | 'placement_closed'
  | 'placement_archived'
  | 'placement_unarchived'
  | 'placement_deleted'
  // Notifications
  | 'notification_retry'
  | 'notification_test_sent'
  // Announcements
  | 'announcement_created'
  | 'announcement_updated'
  | 'announcement_deleted'
  | 'announcement_published'
  // Admin self-service
  | 'admin_profile_updated'
  | 'admin_password_changed'
  | 'staff_self_deleted'
  // Settings
  | 'setting_updated'
  // Exports
  | 'data_exported'
  // Security
  | 'security_event_viewed'
  | 'security_alert_acknowledged'
  // Support tickets
  | 'ticket_assigned'
  | 'ticket_resolved'
  | 'ticket_closed'
  | 'ticket_reopened'
  | 'ticket_status_changed'
  | 'ticket_escalated'
  | 'ticket_rejected'
  | 'ticket_merged'
  | 'ticket_internal_note_added'
  | 'ticket_evidence_viewed'
  // Entertainment management & moderation
  | 'entertainment_content_created'
  | 'entertainment_content_updated'
  | 'entertainment_content_toggled'
  | 'entertainment_content_deleted'
  | 'entertainment_room_closed'
  | 'entertainment_participant_removed'
  | 'entertainment_chat_inspected'
  | 'entertainment_message_removed'
  // PlayFlow management & moderation
  | 'playflow_game_updated'
  | 'playflow_game_toggled'
  | 'playflow_room_closed'
  | 'playflow_player_removed'
  | 'playflow_match_inspected'
  | 'playflow_leaderboard_adjusted'
  // User moderation
  | 'moderation_warning_issued'
  | 'moderation_user_suspended'
  | 'moderation_user_restored'
  | 'moderation_game_restricted'
  | 'moderation_game_unrestricted'
  // Intelligence & monitoring
  | 'intelligence_profile_viewed'
  | 'intelligence_data_exported'
  | 'session_revocation_viewed'
  // Command Center operations
  | 'command_center_viewed'
  | 'vault_storage_viewed'
  | 'system_job_triggered'
  | 'admin_reauth_verified'
  | 'admin_reauth_failed'
  | 'admin_analytics_users_view'
  | 'admin_analytics_user_profile_view'
  | 'admin_notification_retried'
  | 'admin_issue_reviewed'
  | 'admin_user_diagnostic_viewed'
  | 'admin_user_diagnostic_check'
  | 'user_force_logout'
  // Academic verification
  | 'academic_verification_status_changed'
  | 'academic_correction_requested'
  | 'academic_email_resent'
  | 'academic_profile_verified'
  | 'academic_profile_rejected'
  | 'academic_profile_locked'
  | 'academic_profile_unlocked'
  | 'academic_profile_changes_requested'
  | 'academic_verification_revoked'
  | 'academic_document_viewed'
  | 'academic_document_downloaded'
  | 'academic_document_reupload_requested'
  | 'academic_document_reviewed'
  | 'academic_document_revoked'
  | 'academic_document_deleted'
  | 'academic_verification_email_sent'
  | 'academic_inbound_email_received'
  | 'academic_in_app_reply_sent'
  | 'placement_opportunity_notified'
  // Verification request flow
  | 'verification_request_sent'
  | 'verification_link_revoked'
  | 'verification_link_regenerated'
  | 'verification_submission_reviewed'
  | 'verification_approved'
  | 'verification_rejected'
  | 'verification_changes_requested'
  | 'admin_email_preference_invitation_sent'

export type AuditResult = 'success' | 'failure' | 'denied'

export interface IAuditLog extends Document {
  _id: mongoose.Types.ObjectId
  /** ID of the AdminUser who performed the action */
  actorId: string
  /** Display name of the actor at the time of the action */
  actorName: string
  /** Role of the actor at the time of the action */
  actorRole: AdminRole
  /** The action performed */
  action: AuditAction
  /** Module / section name (e.g. 'staff_management', 'placement', 'auth') */
  module?: string
  /** Optional sanitized IP address */
  ipAddress?: string | null
  /** Optional request correlation ID */
  correlationId?: string | null
  /**
   * Type and ID of the entity affected, if applicable.
   * e.g. { type: 'user', id: 'LF-XXXXXXXX' }
   */
  target: {
    type: string
    id: string
  } | null
  /** Whether the action succeeded, failed, or was denied */
  result: AuditResult
  /** Safe additional context — never contains secrets */
  metadata: Record<string, unknown>
  /** UTC timestamp of the action */
  createdAt: Date
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    actorId:   { type: String, required: true, index: true },
    actorName: { type: String, required: true },
    actorRole: {
      type: String,
      required: true,
      index: true,
    },
    action: {
      type: String,
      enum: [
        'admin_login', 'admin_logout', 'admin_login_failed',
        'admin_otp_requested', 'admin_otp_verified', 'admin_otp_failed', 'admin_session_expired',
        'user_viewed', 'user_suspended', 'user_activated', 'user_deleted',
        'user_restored', 'user_session_revoked',
        'admin_created', 'admin_deactivated', 'admin_activated',
        'admin_role_changed', 'admin_deleted',
        'staff_created', 'staff_activated', 'staff_activation_resent',
        'staff_suspended', 'staff_revoked', 'staff_deleted', 'staff_updated',
        'role_created', 'role_updated', 'role_deleted', 'permission_changed', 'permission_denied',
        'placement_created', 'placement_edited', 'placement_published', 'placement_closed', 'placement_archived', 'placement_unarchived', 'placement_deleted',
        'notification_retry', 'notification_test_sent',
        'announcement_created', 'announcement_updated',
        'announcement_deleted', 'announcement_published',
        'publish_app_release', 'create_draft_app_release', 'edit_app_release', 'unpublish_app_release', 'disable_app_release', 'rollback_app_release', 'create_update_campaign', 'update_update_campaign', 'retry_campaign_notifications',
        'setting_updated',
        'data_exported',
        'security_event_viewed',
        'security_alert_acknowledged',
        'admin_profile_updated',
        'admin_password_changed',
        'staff_self_deleted',
        // Support ticket actions
        'ticket_assigned',
        'ticket_resolved',
        'ticket_closed',
        'ticket_reopened',
        'ticket_status_changed',
        'ticket_escalated',
        'ticket_rejected',
        'ticket_merged',
        'ticket_internal_note_added',
        'ticket_evidence_viewed',
        // Entertainment management & moderation
        'entertainment_content_created',
        'entertainment_content_updated',
        'entertainment_content_toggled',
        'entertainment_content_deleted',
        'entertainment_room_closed',
        'entertainment_participant_removed',
        'entertainment_chat_inspected',
        'entertainment_message_removed',
        // PlayFlow management & moderation
        'playflow_game_updated',
        'playflow_game_toggled',
        'playflow_room_closed',
        'playflow_player_removed',
        'playflow_match_inspected',
        'playflow_leaderboard_adjusted',
        // User moderation
        'moderation_warning_issued',
        'moderation_user_suspended',
        'moderation_user_restored',
        'moderation_game_restricted',
        'moderation_game_unrestricted',
        // Intelligence & monitoring
        'intelligence_profile_viewed',
        'intelligence_data_exported',
        'session_revocation_viewed',
        // Command Center operations
        'command_center_viewed',
        'vault_storage_viewed',
        'system_job_triggered',
        'admin_reauth_verified',
        'admin_reauth_failed',
        'admin_analytics_users_view',
        'admin_analytics_user_profile_view',
        'admin_notification_retried',
        'admin_issue_reviewed',
        'admin_user_diagnostic_viewed',
        'admin_user_diagnostic_check',
        'user_force_logout',
        // Academic verification
        'academic_verification_status_changed',
        'academic_correction_requested',
        'academic_email_resent',
        'academic_profile_verified',
        'academic_profile_rejected',
        'academic_profile_locked',
        'academic_profile_unlocked',
        'academic_profile_changes_requested',
        'academic_verification_revoked',
        'academic_document_viewed',
        'academic_document_downloaded',
        'academic_document_reupload_requested',
        'academic_document_reviewed',
        'academic_document_revoked',
        'academic_document_deleted',
        'academic_verification_email_sent',
        'academic_inbound_email_received',
        'academic_in_app_reply_sent',
        'placement_opportunity_notified',
        // Verification request flow
        'verification_request_sent',
        'verification_link_revoked',
        'verification_link_regenerated',
        'verification_submission_reviewed',
        'verification_approved',
        'verification_rejected',
        'verification_changes_requested',
        'admin_email_preference_invitation_sent',
      ],
      required: true,
      index: true,
    },
    module: {
      type: String,
      trim: true,
      maxlength: 64,
      index: true,
    },
    ipAddress: {
      type: String,
      default: null,
      maxlength: 64,
    },
    correlationId: {
      type: String,
      default: null,
      maxlength: 80,
    },
    target: {
      type: new mongoose.Schema({
        type: { type: String, required: true },
        id:   { type: String, required: true },
      }, { _id: false }),
      default: undefined,
    },
    result: {
      type: String,
      enum: ['success', 'failure', 'denied'],
      required: true,
      index: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },  // updatedAt deliberately excluded
    collection: 'auditlogs',
  }
)

// Compound index for the most common admin queries
AuditLogSchema.index({ actorId: 1, createdAt: -1 })
AuditLogSchema.index({ action: 1, createdAt: -1 })
AuditLogSchema.index({ module: 1, createdAt: -1 })
AuditLogSchema.index({ 'target.id': 1, createdAt: -1 })

// Append-only enforcement: block mutations/deletions via Mongoose query middleware
for (const hook of ['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete'] as const) {
  AuditLogSchema.pre(hook, function () {
    throw new Error('AuditLog records are append-only and cannot be modified or deleted.')
  })
}

const AuditLog: Model<IAuditLog> =
  mongoose.models.AuditLog ||
  mongoose.model<IAuditLog>('AuditLog', AuditLogSchema)

export default AuditLog
