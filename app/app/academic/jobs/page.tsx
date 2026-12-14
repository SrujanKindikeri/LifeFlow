import { AcademicClient } from '@/components/academic/AcademicClient'

export const metadata = {
  title: 'Jobs & Placement Drives | LifeFlow Academic',
}

export default function AcademicJobsPage() {
  return <AcademicClient initialTab="jobs" />
}
