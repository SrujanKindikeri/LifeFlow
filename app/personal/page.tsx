import { redirect } from 'next/navigation'

export default function PersonalRootRedirect() {
  redirect('/app/dashboard')
}
