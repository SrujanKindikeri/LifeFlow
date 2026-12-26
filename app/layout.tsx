import type { Metadata, Viewport } from 'next'
import { cookies } from 'next/headers'
import './globals.css'
import { ToastProvider } from '@/components/ui/Toast'
import { ThemeProvider } from '@/components/providers/ThemeProvider'

export const metadata: Metadata = {
  title: 'LifeFlow — Personal Daily Dashboard',
  description:
    'Manage your notes, tasks, habits, and expenses in one beautiful personal dashboard.',
  icons: { icon: '/favicon.ico' },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: 'cover',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies()
  const themeCookie = cookieStore.get('lf_theme')?.value
  const nightShiftCookie = cookieStore.get('lf_night_shift')?.value

  const initialTheme = themeCookie === 'dark' ? 'dark' : 'light'
  const initialNightShift = nightShiftCookie === 'true' ? 'true' : 'false'

  return (
    <html
      lang="en"
      data-theme={initialTheme}
      data-night-shift={initialNightShift}
      suppressHydrationWarning
    >
      <body>
        <ThemeProvider>
          <ToastProvider>{children}</ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
