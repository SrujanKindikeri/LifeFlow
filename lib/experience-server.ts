import 'server-only'

import { connectDB } from '@/lib/db'
import User from '@/models/User'
import type { LifeFlowExperience } from '@/lib/experience'

/**
 * Persist the user's last-used experience on the server only when it differs
 * from the currently stored value, avoiding redundant writes on navigation.
 */
export async function recordLastUsedExperience(
  userId: string,
  experience: LifeFlowExperience,
): Promise<void> {
  try {
    await connectDB()
    await User.updateOne(
      { _id: userId, lastExperience: { $ne: experience } },
      { $set: { lastExperience: experience } },
    )
  } catch {
    // Non-fatal: never block rendering an experience shell on a tracking write.
  }
}
