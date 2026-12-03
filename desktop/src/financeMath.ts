/**
 * Self-contained paise-exact financial calculation helpers for the Electron desktop runtime.
 * Keeps integer arithmetic identical to lib/moneyCalculator.ts and lib/billCalculator.ts
 * while staying within desktop/tsconfig.json rootDir ("src").
 */

export interface MoneyBalanceResult {
  totalMinor: number
  paidMinor: number
  remainingMinor: number
}

export function toMinorUnits(rupees: number): number {
  return Math.round(rupees * 100)
}

export function fromMinorUnits(minor: number): number {
  return Math.round(minor) / 100
}

export function calcMoneyBalance(
  originalAmountMinor: number,
  additionalAmounts: Array<{ amountMinor?: number }>,
  paymentAmountsMinor: number[],
): MoneyBalanceResult {
  const extra = additionalAmounts.reduce((sum, a) => sum + Math.round(a.amountMinor ?? 0), 0)
  const totalMinor = Math.max(0, Math.round(originalAmountMinor) + extra)
  const paidMinor = Math.max(
    0,
    paymentAmountsMinor.reduce((sum, p) => sum + Math.round(p), 0),
  )
  const remainingMinor = Math.max(0, totalMinor - paidMinor)
  return { totalMinor, paidMinor, remainingMinor }
}

export function deriveMoneyStatus(
  totalMinor: number,
  paidMinor: number,
  dueDate?: string | null,
): 'pending' | 'partially_paid' | 'paid' | 'overdue' {
  if (paidMinor >= totalMinor && totalMinor > 0) return 'paid'
  if (dueDate) {
    const todayIso = new Date().toISOString().slice(0, 10)
    if (dueDate.slice(0, 10) < todayIso) return 'overdue'
  }
  if (paidMinor > 0) return 'partially_paid'
  return 'pending'
}

export interface DesktopBillPerson {
  id: string
  name: string
  paidAmount: number
}

export interface DesktopBillItem {
  id: string
  name: string
  price: number
  quantity: number
  assignedPeople: string[]
}

export interface DesktopBillCustomSplit {
  personId: string
  value: number
  type: 'amount' | 'percent'
}

export interface DesktopBillCharges {
  discountType: 'amount' | 'percent'
  discountValue: number
  taxType: 'amount' | 'percent'
  taxValue: number
  serviceChargeType: 'amount' | 'percent'
  serviceChargeValue: number
  tipType: 'amount' | 'percent'
  tipValue: number
}

export function calculateDesktopGroupBill(
  people: DesktopBillPerson[],
  items: DesktopBillItem[],
  charges: DesktopBillCharges,
  splitMode: 'item' | 'equal' | 'custom',
  customSplits: DesktopBillCustomSplit[],
): {
  subtotal: number
  discountAmount: number
  taxAmount: number
  serviceChargeAmount: number
  tipAmount: number
  total: number
  settlements: Array<{ fromPerson: string; toPerson: string; amount: number; settled: boolean }>
} {
  if (people.length === 0) {
    return {
      subtotal: 0,
      discountAmount: 0,
      taxAmount: 0,
      serviceChargeAmount: 0,
      tipAmount: 0,
      total: 0,
      settlements: [],
    }
  }

  const subtotalPaise = items.reduce(
    (sum, item) => sum + toMinorUnits(item.price) * Math.max(1, item.quantity || 1),
    0,
  )

  const discountPaise =
    charges.discountValue <= 0
      ? 0
      : charges.discountType === 'percent'
        ? Math.round((subtotalPaise * charges.discountValue) / 100)
        : toMinorUnits(charges.discountValue)

  const afterDiscountPaise = Math.max(0, subtotalPaise - discountPaise)

  const taxPaise =
    charges.taxValue <= 0
      ? 0
      : charges.taxType === 'percent'
        ? Math.round((afterDiscountPaise * charges.taxValue) / 100)
        : toMinorUnits(charges.taxValue)

  const serviceChargePaise =
    charges.serviceChargeValue <= 0
      ? 0
      : charges.serviceChargeType === 'percent'
        ? Math.round((afterDiscountPaise * charges.serviceChargeValue) / 100)
        : toMinorUnits(charges.serviceChargeValue)

  const tipPaise =
    charges.tipValue <= 0
      ? 0
      : charges.tipType === 'percent'
        ? Math.round((afterDiscountPaise * charges.tipValue) / 100)
        : toMinorUnits(charges.tipValue)

  const grandTotalPaise = Math.max(
    0,
    afterDiscountPaise + taxPaise + serviceChargePaise + tipPaise,
  )

  const personIds = people.map((p) => p.id)
  const itemSharesPaise = new Map<string, number>(personIds.map((id) => [id, 0]))

  if (splitMode === 'equal') {
    const perHead = distributeEvenly(grandTotalPaise, people.length)
    people.forEach((p, idx) => itemSharesPaise.set(p.id, perHead[idx]))
  } else if (splitMode === 'custom') {
    const fixedSum = customSplits.reduce((s, c) => {
      if (c.type === 'percent') return s + Math.round((grandTotalPaise * c.value) / 100)
      return s + toMinorUnits(c.value)
    }, 0)
    for (const p of people) {
      const entry = customSplits.find((c) => c.personId === p.id)
      const val = !entry
        ? 0
        : entry.type === 'percent'
          ? Math.round((grandTotalPaise * entry.value) / 100)
          : toMinorUnits(entry.value)
      itemSharesPaise.set(p.id, val)
    }
    if (people.length > 0 && fixedSum !== grandTotalPaise) {
      const firstId = people[0].id
      itemSharesPaise.set(
        firstId,
        Math.max(0, (itemSharesPaise.get(firstId) ?? 0) + (grandTotalPaise - fixedSum)),
      )
    }
  } else {
    for (const item of items) {
      const linePaise = toMinorUnits(item.price) * Math.max(1, item.quantity || 1)
      const assigned =
        item.assignedPeople && item.assignedPeople.length > 0
          ? item.assignedPeople.filter((id) => itemSharesPaise.has(id))
          : personIds
      const targets = assigned.length > 0 ? assigned : personIds
      const parts = distributeEvenly(linePaise, targets.length)
      targets.forEach((pid, idx) => {
        itemSharesPaise.set(pid, (itemSharesPaise.get(pid) ?? 0) + parts[idx])
      })
    }

    // Proportionally scale item shares to match grandTotalPaise
    const itemTotal = Array.from(itemSharesPaise.values()).reduce((a, b) => a + b, 0)
    const extraTotal = grandTotalPaise - subtotalPaise
    if (itemTotal > 0 && extraTotal !== 0) {
      const extraParts = distributeProportional(
        extraTotal,
        people.map((p) => itemSharesPaise.get(p.id) ?? 0),
      )
      people.forEach((p, idx) => {
        itemSharesPaise.set(p.id, Math.max(0, (itemSharesPaise.get(p.id) ?? 0) + extraParts[idx]))
      })
    }
  }

  const paidById = new Map<string, number>()
  const shareById = new Map<string, number>()
  for (const p of people) {
    paidById.set(p.id, toMinorUnits(p.paidAmount))
    shareById.set(p.id, itemSharesPaise.get(p.id) ?? 0)
  }

  const settlements = minimizeSettlements(people, shareById, paidById)

  return {
    subtotal: fromMinorUnits(subtotalPaise),
    discountAmount: fromMinorUnits(discountPaise),
    taxAmount: fromMinorUnits(taxPaise),
    serviceChargeAmount: fromMinorUnits(serviceChargePaise),
    tipAmount: fromMinorUnits(tipPaise),
    total: fromMinorUnits(grandTotalPaise),
    settlements,
  }
}

export function minimizeSettlements(
  people: DesktopBillPerson[],
  shareById: Map<string, number>,
  paidById: Map<string, number>,
): Array<{ fromPerson: string; toPerson: string; amount: number; settled: boolean }> {
  const debtors: Array<{ name: string; amount: number }> = []
  const creditors: Array<{ name: string; amount: number }> = []

  for (const p of people) {
    const net = (paidById.get(p.id) ?? 0) - (shareById.get(p.id) ?? 0)
    if (net < -1) debtors.push({ name: p.name, amount: -net })
    else if (net > 1) creditors.push({ name: p.name, amount: net })
  }

  debtors.sort((a, b) => b.amount - a.amount)
  creditors.sort((a, b) => b.amount - a.amount)

  const out: Array<{ fromPerson: string; toPerson: string; amount: number; settled: boolean }> = []
  let i = 0
  let j = 0
  while (i < debtors.length && j < creditors.length) {
    const transfer = Math.min(debtors[i].amount, creditors[j].amount)
    if (transfer > 0) {
      out.push({
        fromPerson: debtors[i].name,
        toPerson: creditors[j].name,
        amount: fromMinorUnits(transfer),
        settled: false,
      })
    }
    debtors[i].amount -= transfer
    creditors[j].amount -= transfer
    if (debtors[i].amount <= 0) i++
    if (creditors[j].amount <= 0) j++
  }
  return out
}

function distributeEvenly(totalPaise: number, count: number): number[] {
  if (count <= 0) return []
  const base = Math.floor(totalPaise / count)
  const rem = totalPaise - base * count
  return Array.from({ length: count }, (_, idx) => base + (idx < rem ? 1 : 0))
}

function distributeProportional(totalExtra: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) return distributeEvenly(totalExtra, weights.length)
  const sign = totalExtra < 0 ? -1 : 1
  const absTotal = Math.abs(totalExtra)
  const floors = weights.map((w) => Math.floor((absTotal * w) / sum))
  const rem = absTotal - floors.reduce((a, b) => a + b, 0)
  const remainders = weights.map((w, i) => ({
    i,
    r: ((absTotal * w) / sum) - floors[i],
  }))
  remainders.sort((a, b) => b.r - a.r)
  for (let k = 0; k < rem; k++) {
    floors[remainders[k].i] += 1
  }
  return floors.map((v) => v * sign)
}
