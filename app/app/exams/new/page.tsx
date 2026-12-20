/**
 * app/app/exams/new/page.tsx — Create exam form.
 * Routes to the academic hub exams module with new exam modal intent.
 */
import { redirect } from 'next/navigation'

export default function NewExamPage() {
  // The exam creation form lives within the AcademicClient exams module.
  redirect('/app/exams')
}
