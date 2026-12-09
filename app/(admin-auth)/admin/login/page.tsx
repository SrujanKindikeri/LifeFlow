import { redirect } from 'next/navigation'

/**
 * Single common login page enforcement:
 * Visiting /admin/login redirects directly to /login.
 */
export default function AdminLoginRedirectPage() {
  redirect('/login')
}
