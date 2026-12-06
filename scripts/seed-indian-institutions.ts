/**
 * Dedicated server-side script to seed / update baseline Indian Institutions in MongoDB.
 * Usage: npx tsx scripts/seed-indian-institutions.ts
 */
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { ensureIndianInstitutionsSeeded } from '@/lib/academic/indian-institutions-seed'
import IndianInstitution from '@/models/IndianInstitution'

async function main() {
  await connectDB()
  await ensureIndianInstitutionsSeeded()
  const count = await IndianInstitution.countDocuments()
  console.log(`[seed-indian-institutions] Directory ready (${count} institutions in MongoDB)`)
  await mongoose.disconnect()
}

main().catch((err) => {
  console.error('[seed-indian-institutions] Failed:', err)
  process.exit(1)
})
