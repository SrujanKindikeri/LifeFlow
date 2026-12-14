/**
 * lib/storage/mongodb.adapter.ts — MongoDB base64 storage adapter.
 *
 * Stores uploaded files as base64 strings in the TransactionProof collection.
 * This is the default provider — it requires no extra dependencies and works
 * on every hosting platform.
 *
 * Suitable for: development, small deployments, < ~10 000 receipts.
 * For larger deployments, switch to STORAGE_PROVIDER=s3 or STORAGE_PROVIDER=azure.
 */

import type { StorageAdapter, UploadResult, DownloadResult } from './index'
import { connectDB } from '@/lib/db'
import TransactionProof from '@/models/TransactionProof'
import mongoose, { Schema } from 'mongoose'
import logger from '@/lib/logger'

interface IStorageBlob {
  storageKey: string
  filename: string
  mimeType: string
  sizeBytes: number
  data: Buffer
}

const StorageBlobSchema = new Schema<IStorageBlob>(
  {
    storageKey: { type: String, required: true, unique: true, index: true },
    filename:   { type: String, required: true },
    mimeType:   { type: String, required: true },
    sizeBytes:  { type: Number, required: true },
    data:       { type: Buffer, required: true, select: false },
  },
  { timestamps: true, collection: 'storage_blobs' },
)

const StorageBlob =
  (mongoose.models.StorageBlob as mongoose.Model<IStorageBlob>) ||
  mongoose.model<IStorageBlob>('StorageBlob', StorageBlobSchema)

export class MongoDBStorageAdapter implements StorageAdapter {
  async upload(
    fileId: string,
    buffer: Buffer,
    mimeType: string,
    filename: string,
  ): Promise<UploadResult> {
    await connectDB()
    await StorageBlob.findOneAndUpdate(
      { storageKey: fileId },
      {
        $set: {
          storageKey: fileId,
          filename: filename || 'document',
          mimeType: mimeType || 'application/octet-stream',
          sizeBytes: buffer.length,
          data: buffer,
        },
      },
      { upsert: true },
    )
    logger.debug('[MongoDBStorage] uploaded', { fileId, sizeBytes: buffer.length })
    return { fileId, url: '', key: fileId }
  }

  async download(fileId: string): Promise<DownloadResult> {
    await connectDB()

    if (mongoose.Types.ObjectId.isValid(fileId)) {
      const proof = await TransactionProof
        .findById(fileId)
        .select('+data')
        .lean()

      if (proof) {
        return {
          buffer: Buffer.from(proof.data, 'base64'),
          mimeType: proof.mimeType,
          filename: proof.filename,
        }
      }
    }

    const blob = await StorageBlob.findOne({ storageKey: fileId }).select('+data')
    if (!blob || !blob.data) {
      throw new Error(`File not found: ${fileId}`)
    }

    const rawData = blob.data as unknown
    const buffer = Buffer.isBuffer(rawData)
      ? rawData
      : rawData && typeof rawData === 'object' && 'buffer' in rawData
        ? Buffer.from((rawData as { buffer: Uint8Array }).buffer)
        : Buffer.from(rawData as Uint8Array)

    return {
      buffer,
      mimeType: blob.mimeType,
      filename: blob.filename,
    }
  }

  async delete(fileId: string): Promise<void> {
    await connectDB()

    if (mongoose.Types.ObjectId.isValid(fileId)) {
      await TransactionProof.deleteOne({ _id: fileId })
    }
    await StorageBlob.deleteOne({ storageKey: fileId })
    logger.debug('[MongoDBStorage] deleted', { fileId })
  }

  async getSignedUrl(_fileId: string, _expiresInMs?: number): Promise<string> {
    // MongoDB adapter serves files through /api/expenses/proof/[fileId]
    // which is already ownership-gated. No signed URL needed.
    return ''
  }
}
