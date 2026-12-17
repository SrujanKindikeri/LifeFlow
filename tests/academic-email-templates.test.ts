import { describe, it, expect } from 'vitest'
import {
  buildAcademicAlertEmail,
  buildClassReminderEmail,
  buildDailyAcademicSummaryEmail,
  buildExamNotificationEmail,
} from '@/lib/email/templates/academic'

describe('LifeFlow Academic Notification Email Design System', () => {
  it('renders branded Today Exam email with all dynamic fields, View Exam Details CTA, and plain-text fallback', () => {
    const email = buildExamNotificationEmail({
      studentName: 'Aarav',
      kind: 'today',
      subjectCode: 'CSD401',
      subjectName: 'Cloud Security',
      examName: 'CSD401 Practical',
      examTypeLabel: 'Practical Examination',
      date: '2026-12-22',
      startTime: '09:30',
      endTime: '12:30',
      reportingTime: '09:00',
      roomNumber: '34-201',
      examStatus: 'Scheduled',
      eligibilityStatus: 'allowed',
      instructions: 'Report 30 minutes before the start of exam.',
      timezone: 'Asia/Kolkata',
      examId: 'ex123',
      appUrl: 'https://lifeflow.example.com',
      unsubscribeUrl: 'https://lifeflow.example.com/api/notifications/unsubscribe?token=abc',
    })

    expect(email.subject).toBe('Exam Today: CSD401 — Cloud Security')
    expect(email.html).toContain('LifeFlow')
    expect(email.html).toContain('Your exam is today')
    expect(email.html).toContain('Practical Examination')
    expect(email.html).toContain('CSD401 — Cloud Security')
    expect(email.html).toContain('2026-12-22 (Asia/Kolkata)')
    expect(email.html).toContain('09:30 – 12:30')
    expect(email.html).toContain('09:00')
    expect(email.html).toContain('34-201')
    expect(email.html).toContain('View Exam Details')
    expect(email.html).toContain('https://lifeflow.example.com/app/academic?module=exams&amp;examId=ex123')

    // Plain-text fallback
    expect(email.text).toContain('Your exam is today')
    expect(email.text).toContain('CSD401 — Cloud Security')
    expect(email.text).toContain('https://lifeflow.example.com/app/academic?module=exams&examId=ex123')
  })

  it('omits missing fields cleanly without inventing details and escapes HTML input', () => {
    const email = buildExamNotificationEmail({
      studentName: '<script>alert(1)</script>',
      kind: 'upcoming',
      subjectCode: 'MTH166',
      examName: 'MTH166 End Term',
      date: '2026-12-26',
      appUrl: 'https://lifeflow.example.com',
    })

    expect(email.html).not.toContain('<script>')
    expect(email.html).toContain('&lt;script&gt;')
    expect(email.html).not.toContain('Examination Room')
    expect(email.html).not.toContain('Reporting Time')
    expect(email.html).not.toContain('Examination Instructions')
  })

  it('renders Class Reminder, Daily Timetable Summary, and Academic Alert emails consistently', () => {
    const cls = buildClassReminderEmail({
      studentName: 'Aarav',
      subjectCode: 'CSE205',
      subjectName: 'Data Structures',
      date: '2026-12-21',
      startTime: '10:00',
      endTime: '10:50',
      roomNumber: '34-301',
      facultyName: 'Dr. Rao',
      timezone: 'Asia/Kolkata',
      minsUntil: 15,
      appUrl: 'https://lifeflow.example.com',
    })
    expect(cls.subject).toContain('Class in 15m: CSE205 — Data Structures')
    expect(cls.html).toContain('Open Timetable')
    expect(cls.html).toContain('Dr. Rao')

    const daily = buildDailyAcademicSummaryEmail({
      studentName: 'Aarav',
      date: '2026-12-21',
      timezone: 'Asia/Kolkata',
      classes: [{ title: 'CSE205 — Data Structures', time: '10:00–10:50', room: '34-301' }],
      appUrl: 'https://lifeflow.example.com',
    })
    expect(daily.subject).toContain("Today's Academic Schedule (1 classes)")
    expect(daily.html).toContain('Room 34-301')

    const alert = buildAcademicAlertEmail({
      studentName: 'Aarav',
      categoryLabel: 'Assignment Deadline',
      heading: 'Assignment Due: Lab 4',
      intro: 'Your assignment is due tomorrow.',
      ctaLabel: 'Open Assignments',
      ctaUrl: 'https://lifeflow.example.com/app/academic?module=assignments',
    })
    expect(alert.html).toContain('Open Assignments')
    expect(alert.html).toContain('LifeFlow · Assignment Deadline')
  })
})
