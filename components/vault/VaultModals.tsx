'use client'

import { Upload, Lock, KeyRound, RefreshCw, AlertCircle, Trash2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { GlassButton } from '@/components/ui/GlassButton'
import { formatBytes, type VaultDocItem, type VaultFolderItem } from './types'

interface VaultModalsProps {
  folders: VaultFolderItem[]
  maxFileBytes: number

  // Upload
  uploadOpen: boolean
  onCloseUpload: () => void
  queuedFiles: File[]
  onPickMoreFiles: () => void
  uploadTitle: string
  onUploadTitleChange: (v: string) => void
  uploadFolderId: string
  onUploadFolderIdChange: (v: string) => void
  uploadTags: string
  onUploadTagsChange: (v: string) => void
  uploadDescription: string
  onUploadDescriptionChange: (v: string) => void
  uploadPin: string
  onUploadPinChange: (v: string) => void
  uploadProgress: number | null
  failedRetryFiles: File[]
  onStartUpload: (files: File[]) => void

  // Folder Create / Rename
  folderModalOpen: boolean
  editingFolder: VaultFolderItem | null
  onCloseFolderModal: () => void
  folderNameInput: string
  onFolderNameInputChange: (v: string) => void
  folderPinInput: string
  onFolderPinInputChange: (v: string) => void
  onSaveFolder: () => void

  // PIN Unlock
  unlockPrompt: { kind: 'doc' | 'folder'; id: string; label: string } | null
  onCloseUnlock: () => void
  unlockPinInput: string
  onUnlockPinInputChange: (v: string) => void
  unlockError: string | null
  unlockBusy: boolean
  onSubmitUnlock: () => void

  // Edit Document Metadata
  editDoc: VaultDocItem | null
  onCloseEditDoc: () => void
  editTitle: string
  onEditTitleChange: (v: string) => void
  editDescription: string
  onEditDescriptionChange: (v: string) => void
  editTags: string
  onEditTagsChange: (v: string) => void
  editFolderId: string
  onEditFolderIdChange: (v: string) => void
  onSaveEditDoc: () => void

  // Manage PIN
  pinDoc: VaultDocItem | null
  onClosePinDoc: () => void
  pinAction: 'set' | 'change' | 'remove'
  onPinActionChange: (a: 'set' | 'change' | 'remove') => void
  currentPinInput: string
  onCurrentPinInputChange: (v: string) => void
  newPinInput: string
  onNewPinInputChange: (v: string) => void
  accountPwInput: string
  onAccountPwInputChange: (v: string) => void
  onSubmitManagePin: () => void

  // Delete Confirm
  deleteConfirm: { doc: VaultDocItem; permanent: boolean } | null
  onCloseDeleteConfirm: () => void
  onConfirmDelete: () => void
}

const inputCls =
  'w-full px-3 py-2 rounded-xl text-xs bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] outline-none focus:border-[#007AFF]'

export function VaultModals(props: VaultModalsProps) {
  const {
    folders,
    maxFileBytes,
    uploadOpen,
    onCloseUpload,
    queuedFiles,
    onPickMoreFiles,
    uploadTitle,
    onUploadTitleChange,
    uploadFolderId,
    onUploadFolderIdChange,
    uploadTags,
    onUploadTagsChange,
    uploadDescription,
    onUploadDescriptionChange,
    uploadPin,
    onUploadPinChange,
    uploadProgress,
    failedRetryFiles,
    onStartUpload,
    folderModalOpen,
    editingFolder,
    onCloseFolderModal,
    folderNameInput,
    onFolderNameInputChange,
    folderPinInput,
    onFolderPinInputChange,
    onSaveFolder,
    unlockPrompt,
    onCloseUnlock,
    unlockPinInput,
    onUnlockPinInputChange,
    unlockError,
    unlockBusy,
    onSubmitUnlock,
    editDoc,
    onCloseEditDoc,
    editTitle,
    onEditTitleChange,
    editDescription,
    onEditDescriptionChange,
    editTags,
    onEditTagsChange,
    editFolderId,
    onEditFolderIdChange,
    onSaveEditDoc,
    pinDoc,
    onClosePinDoc,
    pinAction,
    onPinActionChange,
    currentPinInput,
    onCurrentPinInputChange,
    newPinInput,
    onNewPinInputChange,
    accountPwInput,
    onAccountPwInputChange,
    onSubmitManagePin,
    deleteConfirm,
    onCloseDeleteConfirm,
    onConfirmDelete,
  } = props

  return (
    <>
      {/* Upload Files Modal */}
      <Modal isOpen={uploadOpen} onClose={onCloseUpload} title="Upload & Encrypt Files">
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span style={{ color: 'var(--text-muted)' }}>
              Max {formatBytes(maxFileBytes)}/file · PDF, Office, Images, TXT, ZIP
            </span>
            <button
              type="button"
              onClick={onPickMoreFiles}
              className="text-[#007AFF] font-medium hover:underline"
            >
              Choose Files
            </button>
          </div>

          {queuedFiles.length > 0 && (
            <div className="max-h-32 overflow-y-auto rounded-xl border border-black/[0.07] dark:border-white/[0.08] divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {queuedFiles.map((f, idx) => (
                <div key={`${f.name}-${idx}`} className="px-3 py-1.5 flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{f.name}</span>
                  <span className="shrink-0 opacity-70">{formatBytes(f.size)}</span>
                </div>
              ))}
            </div>
          )}

          {queuedFiles.length === 1 && (
            <div>
              <label className="block mb-1 font-medium">Title (optional)</label>
              <input
                type="text"
                value={uploadTitle}
                onChange={(e) => onUploadTitleChange(e.target.value)}
                placeholder={queuedFiles[0]?.name || 'Document title'}
                className={inputCls}
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block mb-1 font-medium">Destination Folder</label>
              <select
                value={uploadFolderId}
                onChange={(e) => onUploadFolderIdChange(e.target.value)}
                className={inputCls}
              >
                <option value="root">All Documents (Root)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block mb-1 font-medium">Optional PIN (4–12 digits)</label>
              <input
                type="password"
                inputMode="numeric"
                value={uploadPin}
                onChange={(e) => onUploadPinChange(e.target.value)}
                placeholder="Leave blank for no PIN"
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 font-medium">Tags (comma separated)</label>
            <input
              type="text"
              value={uploadTags}
              onChange={(e) => onUploadTagsChange(e.target.value)}
              placeholder="tax, passport, receipt"
              className={inputCls}
            />
          </div>

          <div>
            <label className="block mb-1 font-medium">Description</label>
            <textarea
              rows={2}
              value={uploadDescription}
              onChange={(e) => onUploadDescriptionChange(e.target.value)}
              placeholder="Optional notes..."
              className={inputCls}
            />
          </div>

          {uploadProgress !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span>Encrypting &amp; Uploading...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-[#007AFF] transition-all"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {failedRetryFiles.length > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-rose-500/10 text-rose-600">
              <span>{failedRetryFiles.length} file(s) failed to upload.</span>
              <button
                type="button"
                onClick={() => onStartUpload(failedRetryFiles)}
                className="inline-flex items-center gap-1 font-semibold hover:underline"
              >
                <RefreshCw size={12} />
                Retry
              </button>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="ghost" onClick={onCloseUpload}>
              Cancel
            </GlassButton>
            <GlassButton
              variant="primary"
              disabled={queuedFiles.length === 0 || uploadProgress !== null}
              loading={uploadProgress !== null}
              onClick={() => onStartUpload(queuedFiles)}
            >
              <Upload size={13} />
              Encrypt &amp; Upload
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* New / Rename Folder Modal */}
      <Modal
        isOpen={folderModalOpen}
        onClose={onCloseFolderModal}
        title={editingFolder ? 'Rename Folder' : 'New Vault Folder'}
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-medium">Folder Name</label>
            <input
              type="text"
              value={folderNameInput}
              onChange={(e) => onFolderNameInputChange(e.target.value)}
              placeholder="e.g. Mine Things"
              className={inputCls}
              autoFocus
            />
          </div>
          {!editingFolder && (
            <div>
              <label className="block mb-1 font-medium">Optional Folder PIN (4–12 digits)</label>
              <input
                type="password"
                inputMode="numeric"
                value={folderPinInput}
                onChange={(e) => onFolderPinInputChange(e.target.value)}
                placeholder="Leave blank for standard access"
                className={inputCls}
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="ghost" onClick={onCloseFolderModal}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" onClick={onSaveFolder}>
              {editingFolder ? 'Save Folder' : 'Create Folder'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* PIN Unlock Modal */}
      <Modal
        isOpen={Boolean(unlockPrompt)}
        onClose={onCloseUnlock}
        title={`Unlock ${unlockPrompt?.kind === 'folder' ? 'Folder' : 'Document'}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onSubmitUnlock()
          }}
          className="space-y-3 text-xs"
        >
          <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <Lock size={14} className="shrink-0" />
            <span className="truncate font-medium">{unlockPrompt?.label}</span>
          </div>
          <div>
            <label className="block mb-1 font-medium">Enter Vault PIN</label>
            <input
              type="password"
              inputMode="numeric"
              value={unlockPinInput}
              onChange={(e) => onUnlockPinInputChange(e.target.value)}
              placeholder="4–12 digit PIN"
              className={inputCls}
              autoFocus
            />
          </div>
          {unlockError && (
            <p className="flex items-center gap-1.5 text-rose-600">
              <AlertCircle size={13} />
              <span>{unlockError}</span>
            </p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <GlassButton type="button" variant="ghost" onClick={onCloseUnlock}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" loading={unlockBusy} disabled={unlockBusy}>
              Unlock
            </GlassButton>
          </div>
        </form>
      </Modal>

      {/* Edit Metadata / Move Folder Modal */}
      <Modal
        isOpen={Boolean(editDoc)}
        onClose={onCloseEditDoc}
        title="Rename & Document Details"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block mb-1 font-medium">Title</label>
            <input
              type="text"
              value={editTitle}
              onChange={(e) => onEditTitleChange(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block mb-1 font-medium">Folder</label>
            <select
              value={editFolderId}
              onChange={(e) => onEditFolderIdChange(e.target.value)}
              className={inputCls}
            >
              <option value="root">All Documents (Root)</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block mb-1 font-medium">Tags (comma separated)</label>
            <input
              type="text"
              value={editTags}
              onChange={(e) => onEditTagsChange(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block mb-1 font-medium">Description</label>
            <textarea
              rows={2}
              value={editDescription}
              onChange={(e) => onEditDescriptionChange(e.target.value)}
              className={inputCls}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="ghost" onClick={onCloseEditDoc}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" onClick={onSaveEditDoc}>
              Save Changes
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Manage Document PIN Modal */}
      <Modal
        isOpen={Boolean(pinDoc)}
        onClose={onClosePinDoc}
        title="Document PIN Protection"
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <KeyRound size={14} className="text-[#007AFF]" />
            <span className="font-semibold truncate">{pinDoc?.title}</span>
          </div>

          {pinDoc?.pinProtected && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onPinActionChange('change')}
                className={`flex-1 py-1.5 rounded-lg font-medium border ${
                  pinAction === 'change' ? 'bg-[#007AFF] text-white border-[#007AFF]' : 'border-black/10'
                }`}
              >
                Change PIN
              </button>
              <button
                type="button"
                onClick={() => onPinActionChange('remove')}
                className={`flex-1 py-1.5 rounded-lg font-medium border ${
                  pinAction === 'remove' ? 'bg-rose-600 text-white border-rose-600' : 'border-black/10'
                }`}
              >
                Remove PIN
              </button>
            </div>
          )}

          {pinAction !== 'set' && (
            <div>
              <label className="block mb-1 font-medium">Current PIN</label>
              <input
                type="password"
                inputMode="numeric"
                value={currentPinInput}
                onChange={(e) => onCurrentPinInputChange(e.target.value)}
                placeholder="Enter current PIN"
                className={inputCls}
              />
            </div>
          )}

          {pinAction !== 'remove' && (
            <div>
              <label className="block mb-1 font-medium">New PIN (4–12 digits)</label>
              <input
                type="password"
                inputMode="numeric"
                value={newPinInput}
                onChange={(e) => onNewPinInputChange(e.target.value)}
                placeholder="Enter new PIN"
                className={inputCls}
              />
            </div>
          )}

          <div>
            <label className="block mb-1 font-medium">Account Password (for verification)</label>
            <input
              type="password"
              value={accountPwInput}
              onChange={(e) => onAccountPwInputChange(e.target.value)}
              placeholder="Your LifeFlow password"
              className={inputCls}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="ghost" onClick={onClosePinDoc}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" onClick={onSubmitManagePin}>
              {pinAction === 'remove' ? 'Remove PIN' : 'Save PIN'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteConfirm)}
        onClose={onCloseDeleteConfirm}
        title={deleteConfirm?.permanent ? 'Delete Permanently?' : 'Move to Recently Deleted?'}
      >
        <div className="space-y-3 text-xs">
          <p style={{ color: 'var(--text-muted)' }}>
            {deleteConfirm?.permanent
              ? `Permanently erase "${deleteConfirm.doc.title}" and its encrypted blob? This cannot be undone.`
              : `Move "${deleteConfirm?.doc.title}" to Recently Deleted? You can restore it anytime from Recently Deleted.`}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="ghost" onClick={onCloseDeleteConfirm}>
              Cancel
            </GlassButton>
            <GlassButton variant="danger" onClick={onConfirmDelete}>
              <Trash2 size={13} />
              {deleteConfirm?.permanent ? 'Delete Permanently' : 'Move to Trash'}
            </GlassButton>
          </div>
        </div>
      </Modal>
    </>
  )
}
