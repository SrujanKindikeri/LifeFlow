/**
 * app/app/exams/[id]/page.tsx — Exam detail.
 * Routes to the central Academic Hub which handles exam detail display.
 */
import { redirect } from 'next/navigation'

export default function ExamDetailPage() {
  redirect('/app/academic')
}
