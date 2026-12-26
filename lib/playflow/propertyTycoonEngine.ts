function secureRandomInt(min: number, maxExclusive: number): number {
  const range = maxExclusive - min
  if (range <= 1) return min
  const buf = new Uint32Array(1)
  globalThis.crypto.getRandomValues(buf)
  return min + (buf[0] % range)
}

import {
  CHANCE_CARDS,
  COLOR_GROUP_SPACES,
  COMMUNITY_CHEST_CARDS,
  RAILROAD_SPACES,
  TYCOON_BOARD_SPACES,
  TYCOON_TOKENS,
  UTILITY_SPACES,
  type TycoonCard,
  type TycoonColorGroup,
  type TycoonTokenId,
} from '@/lib/playflow/propertyTycoonBoard'

export type TycoonDifficulty = 'easy' | 'medium' | 'hard'

export interface TycoonRules {
  startingCash: number
  goSalary: number
  freeParkingJackpot: boolean
  doubleOnGo: boolean
  auctionsEnabled: boolean
  turnTimerSeconds: number // 0 = untimed, 30, 45, 60, 90
}

export const DEFAULT_TYCOON_RULES: TycoonRules = {
  startingCash: 1500,
  goSalary: 200,
  freeParkingJackpot: false,
  doubleOnGo: false,
  auctionsEnabled: true,
  turnTimerSeconds: 60,
}

export interface TycoonPlayerState {
  userId: string
  token: TycoonTokenId
  cash: number
  position: number // 0..39
  inJail: boolean
  jailTurns: number
  jailFreeCards: number
  bankrupt: boolean
}

export interface TycoonPropertyState {
  ownerId: string | null
  houses: number // 0..4 houses, 5 = hotel
  mortgaged: boolean
}

export interface TycoonAuctionState {
  spaceIndex: number
  highestBid: number
  highestBidderId: string | null
  passedUserIds: string[]
  startedAt: number
}

export interface TycoonTradeOffer {
  id: string
  fromUserId: string
  toUserId: string
  offerCash: number
  offerProperties: number[]
  offerJailCards: number
  requestCash: number
  requestProperties: number[]
  requestJailCards: number
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled'
}

export interface TycoonTransaction {
  id: string
  text: string
  amount?: number
  actorId?: string
  timestamp: number
}

export type TycoonTurnPhase =
  | 'awaiting_roll'
  | 'awaiting_buy'
  | 'awaiting_auction'
  | 'awaiting_debt'
  | 'awaiting_end_turn'
  | 'finished'

export interface TycoonGameState {
  gameType: 'property_tycoon'
  phase: 'waiting' | 'playing' | 'finished'
  turnPhase: TycoonTurnPhase
  rules: TycoonRules
  playerOrder: string[]
  turnIndex: number
  players: Record<string, TycoonPlayerState>
  properties: Record<number, TycoonPropertyState>
  chanceDeck: string[]
  communityDeck: string[]
  lastCard: TycoonCard | null
  lastDice: [number, number] | null
  doublesCount: number
  extraTurnPending: boolean
  availableHouses: number
  availableHotels: number
  freeParkingPool: number
  pendingBuySpace: number | null
  auction: TycoonAuctionState | null
  pendingDebt: { debtorId: string; creditorId: string | null; amount: number; reason: string } | null
  trades: TycoonTradeOffer[]
  transactions: TycoonTransaction[]
  winnerId: string | null
  eliminatedOrder: string[] // first eliminated -> last eliminated
  moveCount: number
  lastAction: string
}

export function normalizeTycoonRules(input?: Partial<TycoonRules> | null): TycoonRules {
  const startingCash = Number(input?.startingCash ?? DEFAULT_TYCOON_RULES.startingCash)
  const goSalary = Number(input?.goSalary ?? DEFAULT_TYCOON_RULES.goSalary)
  const timer = Number(input?.turnTimerSeconds ?? DEFAULT_TYCOON_RULES.turnTimerSeconds)
  return {
    startingCash: [1000, 1500, 2000, 2500].includes(startingCash) ? startingCash : 1500,
    goSalary: [100, 200, 300].includes(goSalary) ? goSalary : 200,
    freeParkingJackpot: Boolean(input?.freeParkingJackpot),
    doubleOnGo: Boolean(input?.doubleOnGo),
    auctionsEnabled: input?.auctionsEnabled !== undefined ? Boolean(input.auctionsEnabled) : true,
    turnTimerSeconds: [0, 30, 45, 60, 90].includes(timer) ? timer : 60,
  }
}

export function isValidTycoonState(state: unknown): state is TycoonGameState {
  if (!state || typeof state !== 'object') return false
  const s = state as Partial<TycoonGameState>
  return (
    s.gameType === 'property_tycoon' &&
    Array.isArray(s.playerOrder) &&
    Boolean(s.players && typeof s.players === 'object') &&
    Boolean(s.properties && typeof s.properties === 'object')
  )
}

function shuffleIds(ids: string[]): string[] {
  const arr = [...ids]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = secureRandomInt(0, i + 1)
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

export function createInitialTycoonState(
  playerOrder: string[],
  rulesInput?: Partial<TycoonRules> | null,
  phase: 'waiting' | 'playing' = 'waiting',
): TycoonGameState {
  const rules = normalizeTycoonRules(rulesInput)
  const players: Record<string, TycoonPlayerState> = {}
  playerOrder.forEach((uid, idx) => {
    players[uid] = {
      userId: uid,
      token: TYCOON_TOKENS[idx % TYCOON_TOKENS.length].id,
      cash: rules.startingCash,
      position: 0,
      inJail: false,
      jailTurns: 0,
      jailFreeCards: 0,
      bankrupt: false,
    }
  })

  const properties: Record<number, TycoonPropertyState> = {}
  for (const sp of TYCOON_BOARD_SPACES) {
    if (sp.type === 'property' || sp.type === 'railroad' || sp.type === 'utility') {
      properties[sp.index] = { ownerId: null, houses: 0, mortgaged: false }
    }
  }

  return {
    gameType: 'property_tycoon',
    phase,
    turnPhase: 'awaiting_roll',
    rules,
    playerOrder,
    turnIndex: 0,
    players,
    properties,
    chanceDeck: shuffleIds(CHANCE_CARDS.map((c) => c.id)),
    communityDeck: shuffleIds(COMMUNITY_CHEST_CARDS.map((c) => c.id)),
    lastCard: null,
    lastDice: null,
    doublesCount: 0,
    extraTurnPending: false,
    availableHouses: 32,
    availableHotels: 12,
    freeParkingPool: 0,
    pendingBuySpace: null,
    auction: null,
    pendingDebt: null,
    trades: [],
    transactions: [],
    winnerId: null,
    eliminatedOrder: [],
    moveCount: 0,
    lastAction: phase === 'playing' ? 'Match started! Roll the dice.' : 'Waiting for players to ready up.',
  }
}

function logTx(state: TycoonGameState, text: string, amount?: number, actorId?: string): TycoonTransaction[] {
  const entry: TycoonTransaction = {
    id: `tx-${state.moveCount + 1}-${secureRandomInt(1000, 9999)}`,
    text,
    amount,
    actorId,
    timestamp: Date.now(),
  }
  return [entry, ...state.transactions].slice(0, 40)
}

export function ownsFullColorGroup(
  properties: Record<number, TycoonPropertyState>,
  userId: string,
  group: TycoonColorGroup,
): boolean {
  const indices = COLOR_GROUP_SPACES[group]
  return indices.every((idx) => properties[idx]?.ownerId === userId)
}

export function calculateSpaceRent(
  state: TycoonGameState,
  spaceIndex: number,
  diceSum: number,
  multiplier = 1,
): number {
  const sp = TYCOON_BOARD_SPACES[spaceIndex]
  const prop = state.properties[spaceIndex]
  if (!sp || !prop || !prop.ownerId || prop.mortgaged) return 0

  if (sp.type === 'railroad') {
    const ownedCount = RAILROAD_SPACES.filter(
      (idx) => state.properties[idx]?.ownerId === prop.ownerId && !state.properties[idx]?.mortgaged,
    ).length
    const base = 25 * Math.pow(2, Math.max(0, ownedCount - 1))
    return base * multiplier
  }

  if (sp.type === 'utility') {
    if (multiplier === 10) return 10 * Math.max(2, diceSum)
    const ownedCount = UTILITY_SPACES.filter(
      (idx) => state.properties[idx]?.ownerId === prop.ownerId && !state.properties[idx]?.mortgaged,
    ).length
    return (ownedCount >= 2 ? 10 : 4) * Math.max(2, diceSum)
  }

  if (sp.type === 'property' && sp.rents && sp.group) {
    if (prop.houses > 0) {
      return sp.rents[Math.min(5, prop.houses)]
    }
    const base = sp.rents[0]
    const monopoly = ownsFullColorGroup(state.properties, prop.ownerId, sp.group)
    return monopoly ? base * 2 : base
  }

  return 0
}

function activePlayerIds(state: TycoonGameState): string[] {
  return state.playerOrder.filter((uid) => !state.players[uid]?.bankrupt)
}

function advanceTurnToNextActive(state: TycoonGameState): TycoonGameState {
  const total = state.playerOrder.length
  for (let step = 1; step <= total; step++) {
    const idx = (state.turnIndex + step) % total
    const uid = state.playerOrder[idx]
    if (!state.players[uid]?.bankrupt) {
      return {
        ...state,
        turnIndex: idx,
        turnPhase: 'awaiting_roll',
        doublesCount: 0,
        extraTurnPending: false,
        pendingBuySpace: null,
        auction: null,
      }
    }
  }
  return state
}

function checkWinner(state: TycoonGameState): TycoonGameState {
  const active = activePlayerIds(state)
  if (active.length === 1) {
    const winnerId = active[0]
    return {
      ...state,
      phase: 'finished',
      turnPhase: 'finished',
      winnerId,
      lastAction: 'Match complete! Last remaining tycoon wins!',
    }
  }
  return state
}

function chargePlayer(
  state: TycoonGameState,
  debtorId: string,
  creditorId: string | null,
  amount: number,
  reason: string,
  toFreeParking = false,
): TycoonGameState {
  const debtor = state.players[debtorId]
  if (!debtor || debtor.bankrupt || amount <= 0) return state

  if (debtor.cash >= amount) {
    const nextPlayers = {
      ...state.players,
      [debtorId]: { ...debtor, cash: debtor.cash - amount },
    }
    if (creditorId && nextPlayers[creditorId] && !nextPlayers[creditorId].bankrupt) {
      nextPlayers[creditorId] = {
        ...nextPlayers[creditorId],
        cash: nextPlayers[creditorId].cash + amount,
      }
    }
    return {
      ...state,
      players: nextPlayers,
      freeParkingPool:
        toFreeParking && state.rules.freeParkingJackpot
          ? state.freeParkingPool + amount
          : state.freeParkingPool,
      transactions: logTx(state, `${reason} ($${amount})`, -amount, debtorId),
    }
  }

  return {
    ...state,
    turnPhase: 'awaiting_debt',
    pendingDebt: { debtorId, creditorId, amount, reason },
    transactions: logTx(state, `Insufficient funds for ${reason} ($${amount} owed)`, -amount, debtorId),
    lastAction: `Must raise $${amount} to pay ${reason} or declare bankruptcy.`,
  }
}

function sendPlayerToJail(state: TycoonGameState, userId: string, note: string): TycoonGameState {
  const p = state.players[userId]
  return {
    ...state,
    players: {
      ...state.players,
      [userId]: { ...p, position: 10, inJail: true, jailTurns: 0 },
    },
    doublesCount: 0,
    extraTurnPending: false,
    turnPhase: 'awaiting_end_turn',
    transactions: logTx(state, note, undefined, userId),
    lastAction: note,
  }
}

function drawDeckCard(
  state: TycoonGameState,
  deckType: 'chance' | 'community_chest',
): { card: TycoonCard; nextState: TycoonGameState } {
  const sourceCards = deckType === 'chance' ? CHANCE_CARDS : COMMUNITY_CHEST_CARDS
  let deck = deckType === 'chance' ? [...state.chanceDeck] : [...state.communityDeck]
  if (deck.length === 0) {
    deck = shuffleIds(sourceCards.map((c) => c.id))
  }
  const cardId = deck.shift()!
  const card = sourceCards.find((c) => c.id === cardId) ?? sourceCards[0]
  if (card.effect.kind !== 'jail_free') {
    deck.push(cardId)
  }
  return {
    card,
    nextState: {
      ...state,
      ...(deckType === 'chance' ? { chanceDeck: deck } : { communityDeck: deck }),
      lastCard: card,
    },
  }
}

function resolveLanding(
  state: TycoonGameState,
  userId: string,
  diceSum: number,
  rentMultiplier = 1,
): TycoonGameState {
  const p = state.players[userId]
  const sp = TYCOON_BOARD_SPACES[p.position]
  if (!sp) return { ...state, turnPhase: 'awaiting_end_turn' }

  if (sp.type === 'go' || sp.type === 'jail') {
    return {
      ...state,
      turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
      lastAction: sp.type === 'go' ? 'Landed on GO!' : 'Just Visiting Jail.',
    }
  }

  if (sp.type === 'free_parking') {
    if (state.rules.freeParkingJackpot && state.freeParkingPool > 0) {
      const bonus = state.freeParkingPool
      return {
        ...state,
        freeParkingPool: 0,
        players: { ...state.players, [userId]: { ...p, cash: p.cash + bonus } },
        turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
        transactions: logTx(state, `Collected Free Parking jackpot ($${bonus})`, bonus, userId),
        lastAction: `Collected $${bonus} from Free Parking!`,
      }
    }
    return {
      ...state,
      turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
      lastAction: 'Resting at Free Parking.',
    }
  }

  if (sp.type === 'go_to_jail') {
    return sendPlayerToJail(state, userId, 'Landed on Go To Jail!')
  }

  if (sp.type === 'tax') {
    const tax = sp.taxAmount ?? 100
    const charged = chargePlayer(state, userId, null, tax, sp.name, true)
    if (charged.turnPhase === 'awaiting_debt') return charged
    return {
      ...charged,
      turnPhase: charged.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
      lastAction: `Paid ${sp.name} ($${tax}).`,
    }
  }

  if (sp.type === 'chance' || sp.type === 'community_chest') {
    const { card, nextState } = drawDeckCard(state, sp.type)
    const eff = card.effect
    let s = nextState

    if (eff.kind === 'collect_bank') {
      const cur = s.players[userId]
      s = {
        ...s,
        players: { ...s.players, [userId]: { ...cur, cash: cur.cash + eff.amount } },
        transactions: logTx(s, `${card.title}: +$${eff.amount}`, eff.amount, userId),
        turnPhase: s.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
        lastAction: `${card.title}: ${card.description}`,
      }
      return s
    }

    if (eff.kind === 'pay_bank') {
      const charged = chargePlayer(s, userId, null, eff.amount, card.title, true)
      if (charged.turnPhase === 'awaiting_debt') return charged
      return {
        ...charged,
        turnPhase: charged.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
        lastAction: `${card.title}: ${card.description}`,
      }
    }

    if (eff.kind === 'jail_free') {
      const cur = s.players[userId]
      return {
        ...s,
        players: { ...s.players, [userId]: { ...cur, jailFreeCards: cur.jailFreeCards + 1 } },
        transactions: logTx(s, 'Received Get Out of Jail Free card', undefined, userId),
        turnPhase: s.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
        lastAction: `${card.title}: ${card.description}`,
      }
    }

    if (eff.kind === 'go_to_jail') {
      return sendPlayerToJail(s, userId, `${card.title}: Sent to Jail!`)
    }

    if (eff.kind === 'collect_each_player') {
      const others = activePlayerIds(s).filter((id) => id !== userId)
      const nextPlayers = { ...s.players }
      let collected = 0
      for (const oid of others) {
        const pay = Math.min(nextPlayers[oid].cash, eff.amount)
        nextPlayers[oid] = { ...nextPlayers[oid], cash: nextPlayers[oid].cash - pay }
        collected += pay
      }
      nextPlayers[userId] = { ...nextPlayers[userId], cash: nextPlayers[userId].cash + collected }
      return {
        ...s,
        players: nextPlayers,
        transactions: logTx(s, `${card.title}: collected $${collected}`, collected, userId),
        turnPhase: s.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
        lastAction: `${card.title}: ${card.description}`,
      }
    }

    if (eff.kind === 'pay_each_player') {
      const others = activePlayerIds(s).filter((id) => id !== userId)
      const totalOwed = others.length * eff.amount
      if (s.players[userId].cash < totalOwed) {
        return chargePlayer(s, userId, null, totalOwed, card.title)
      }
      const nextPlayers = { ...s.players }
      nextPlayers[userId] = { ...nextPlayers[userId], cash: nextPlayers[userId].cash - totalOwed }
      for (const oid of others) {
        nextPlayers[oid] = { ...nextPlayers[oid], cash: nextPlayers[oid].cash + eff.amount }
      }
      return {
        ...s,
        players: nextPlayers,
        transactions: logTx(s, `${card.title}: paid $${totalOwed}`, -totalOwed, userId),
        turnPhase: s.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
        lastAction: `${card.title}: ${card.description}`,
      }
    }

    if (eff.kind === 'repairs') {
      let houses = 0
      let hotels = 0
      for (const prop of Object.values(s.properties)) {
        if (prop.ownerId === userId) {
          if (prop.houses === 5) hotels += 1
          else houses += prop.houses
        }
      }
      const cost = houses * eff.perHouse + hotels * eff.perHotel
      if (cost === 0) {
        return {
          ...s,
          turnPhase: s.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
          lastAction: `${card.title}: No buildings owned ($0).`,
        }
      }
      const charged = chargePlayer(s, userId, null, cost, card.title, true)
      if (charged.turnPhase === 'awaiting_debt') return charged
      return {
        ...charged,
        turnPhase: charged.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
        lastAction: `${card.title}: Paid $${cost} for repairs.`,
      }
    }

    if (eff.kind === 'advance_to') {
      const cur = s.players[userId]
      const passedGo = eff.collectGo && (eff.target < cur.position || eff.target === 0)
      const bonus = passedGo ? s.rules.goSalary : 0
      s = {
        ...s,
        players: {
          ...s.players,
          [userId]: { ...cur, position: eff.target, cash: cur.cash + bonus },
        },
        transactions: bonus
          ? logTx(s, `${card.title} (+$${bonus} GO)`, bonus, userId)
          : logTx(s, card.title, undefined, userId),
      }
      return resolveLanding(s, userId, diceSum)
    }

    if (eff.kind === 'move_relative') {
      const cur = s.players[userId]
      const nextPos = (((cur.position + eff.delta) % 40) + 40) % 40
      s = {
        ...s,
        players: { ...s.players, [userId]: { ...cur, position: nextPos } },
        transactions: logTx(s, `${card.title} (moved to ${TYCOON_BOARD_SPACES[nextPos].name})`, undefined, userId),
      }
      return resolveLanding(s, userId, diceSum)
    }

    if (eff.kind === 'advance_nearest') {
      const cur = s.players[userId]
      const targets = eff.spaceType === 'railroad' ? RAILROAD_SPACES : UTILITY_SPACES
      let nextPos = targets.find((t) => t > cur.position)
      let passedGo = false
      if (nextPos === undefined) {
        nextPos = targets[0]
        passedGo = true
      }
      const bonus = passedGo ? s.rules.goSalary : 0
      s = {
        ...s,
        players: {
          ...s.players,
          [userId]: { ...cur, position: nextPos, cash: cur.cash + bonus },
        },
        transactions: bonus ? logTx(s, `${card.title} (+$${bonus} GO)`, bonus, userId) : s.transactions,
      }
      return resolveLanding(s, userId, diceSum, eff.spaceType === 'railroad' ? 2 : 10)
    }
  }

  // Purchasable property, railroad, or utility
  const propState = state.properties[sp.index]
  if (!propState) {
    return { ...state, turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn' }
  }

  if (!propState.ownerId) {
    return {
      ...state,
      turnPhase: 'awaiting_buy',
      pendingBuySpace: sp.index,
      lastAction: `Landed on ${sp.name} ($${sp.price ?? 0}). Buy or send to auction.`,
    }
  }

  if (propState.ownerId === userId) {
    return {
      ...state,
      turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
      lastAction: `Landed on your own property (${sp.name}).`,
    }
  }

  if (propState.mortgaged) {
    return {
      ...state,
      turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
      lastAction: `${sp.name} is mortgaged — no rent due.`,
    }
  }

  const rent = calculateSpaceRent(state, sp.index, diceSum, rentMultiplier)
  const charged = chargePlayer(state, userId, propState.ownerId, rent, `Rent for ${sp.name}`)
  if (charged.turnPhase === 'awaiting_debt') return charged
  return {
    ...charged,
    turnPhase: charged.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
    lastAction: `Paid $${rent} rent for ${sp.name}.`,
  }
}

export function applyTycoonRoll(
  state: TycoonGameState,
  userId: string,
  forcedDice?: [number, number],
): TycoonGameState {
  if (state.phase !== 'playing') throw new Error('Match is not active.')
  if (state.playerOrder[state.turnIndex] !== userId) throw new Error('It is not your turn.')
  if (state.turnPhase !== 'awaiting_roll') throw new Error('Cannot roll dice right now.')

  const d1 = forcedDice ? forcedDice[0] : secureRandomInt(1, 7)
  const d2 = forcedDice ? forcedDice[1] : secureRandomInt(1, 7)
  const sum = d1 + d2
  const isDoubles = d1 === d2
  const p = state.players[userId]

  let s: TycoonGameState = {
    ...state,
    lastDice: [d1, d2],
    moveCount: state.moveCount + 1,
  }

  // Jail handling
  if (p.inJail) {
    if (isDoubles) {
      const nextPos = (10 + sum) % 40
      s = {
        ...s,
        players: {
          ...s.players,
          [userId]: { ...p, inJail: false, jailTurns: 0, position: nextPos },
        },
        extraTurnPending: false,
        doublesCount: 0,
        transactions: logTx(s, `Rolled doubles (${d1}+${d2}) to leave Jail!`, undefined, userId),
      }
      return resolveLanding(s, userId, sum)
    }

    const nextJailTurns = p.jailTurns + 1
    if (nextJailTurns >= 3) {
      // Mandatory $50 fine on 3rd failed roll, then move
      if (p.cash < 50) {
        return chargePlayer(s, userId, null, 50, 'Jail fine (3rd attempt)')
      }
      const nextPos = (10 + sum) % 40
      s = {
        ...s,
        players: {
          ...s.players,
          [userId]: { ...p, inJail: false, jailTurns: 0, cash: p.cash - 50, position: nextPos },
        },
        transactions: logTx(s, `Paid $50 Jail fine after 3rd roll (${d1}+${d2})`, -50, userId),
      }
      return resolveLanding(s, userId, sum)
    }

    return {
      ...s,
      players: { ...s.players, [userId]: { ...p, jailTurns: nextJailTurns } },
      turnPhase: 'awaiting_end_turn',
      transactions: logTx(s, `Rolled ${d1}+${d2} in Jail (attempt ${nextJailTurns}/3)`, undefined, userId),
      lastAction: `Did not roll doubles (${d1} & ${d2}). Still in Jail (${nextJailTurns}/3).`,
    }
  }

  const nextDoublesCount = isDoubles ? state.doublesCount + 1 : 0
  if (nextDoublesCount >= 3) {
    return sendPlayerToJail(
      { ...s, doublesCount: 3 },
      userId,
      `Rolled 3 consecutive doubles (${d1}+${d2}) — sent to Jail!`,
    )
  }

  const rawNext = p.position + sum
  const passedGo = rawNext >= 40
  const nextPos = rawNext % 40
  const goBonus = passedGo
    ? nextPos === 0 && s.rules.doubleOnGo
      ? s.rules.goSalary * 2
      : s.rules.goSalary
    : 0

  s = {
    ...s,
    doublesCount: nextDoublesCount,
    extraTurnPending: isDoubles,
    players: {
      ...s.players,
      [userId]: { ...p, position: nextPos, cash: p.cash + goBonus },
    },
    transactions: goBonus
      ? logTx(s, `Passed GO (+$${goBonus})`, goBonus, userId)
      : s.transactions,
  }

  return resolveLanding(s, userId, sum)
}

export function applyTycoonJailPay(state: TycoonGameState, userId: string): TycoonGameState {
  if (state.phase !== 'playing' || state.playerOrder[state.turnIndex] !== userId) {
    throw new Error('It is not your turn.')
  }
  const p = state.players[userId]
  if (!p.inJail) throw new Error('You are not in Jail.')
  if (p.cash < 50) throw new Error('You need $50 to pay the Jail fine.')
  return {
    ...state,
    players: { ...state.players, [userId]: { ...p, inJail: false, jailTurns: 0, cash: p.cash - 50 } },
    turnPhase: 'awaiting_roll',
    moveCount: state.moveCount + 1,
    transactions: logTx(state, 'Paid $50 to leave Jail', -50, userId),
    lastAction: 'Paid $50 fine and left Jail. Roll the dice!',
  }
}

export function applyTycoonJailUseCard(state: TycoonGameState, userId: string): TycoonGameState {
  if (state.phase !== 'playing' || state.playerOrder[state.turnIndex] !== userId) {
    throw new Error('It is not your turn.')
  }
  const p = state.players[userId]
  if (!p.inJail) throw new Error('You are not in Jail.')
  if (p.jailFreeCards < 1) throw new Error('You do not have a Get Out of Jail Free card.')
  return {
    ...state,
    players: {
      ...state.players,
      [userId]: { ...p, inJail: false, jailTurns: 0, jailFreeCards: p.jailFreeCards - 1 },
    },
    turnPhase: 'awaiting_roll',
    moveCount: state.moveCount + 1,
    transactions: logTx(state, 'Used Get Out of Jail Free card', undefined, userId),
    lastAction: 'Used Get Out of Jail Free card! Roll the dice.',
  }
}

export function applyTycoonBuyProperty(state: TycoonGameState, userId: string): TycoonGameState {
  if (state.phase !== 'playing' || state.playerOrder[state.turnIndex] !== userId) {
    throw new Error('It is not your turn.')
  }
  if (state.turnPhase !== 'awaiting_buy' || state.pendingBuySpace === null) {
    throw new Error('No property available to buy.')
  }
  const sp = TYCOON_BOARD_SPACES[state.pendingBuySpace]
  const price = sp?.price ?? 0
  const p = state.players[userId]
  if (p.cash < price) throw new Error(`Not enough cash ($${price} needed).`)

  return {
    ...state,
    players: { ...state.players, [userId]: { ...p, cash: p.cash - price } },
    properties: {
      ...state.properties,
      [sp.index]: { ownerId: userId, houses: 0, mortgaged: false },
    },
    pendingBuySpace: null,
    turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
    moveCount: state.moveCount + 1,
    transactions: logTx(state, `Bought ${sp.name} for $${price}`, -price, userId),
    lastAction: `Purchased ${sp.name} for $${price}.`,
  }
}

export function applyTycoonDeclineProperty(state: TycoonGameState, userId: string): TycoonGameState {
  if (state.phase !== 'playing' || state.playerOrder[state.turnIndex] !== userId) {
    throw new Error('It is not your turn.')
  }
  if (state.turnPhase !== 'awaiting_buy' || state.pendingBuySpace === null) {
    throw new Error('No property awaiting decision.')
  }
  const sp = TYCOON_BOARD_SPACES[state.pendingBuySpace]
  if (!state.rules.auctionsEnabled) {
    return {
      ...state,
      pendingBuySpace: null,
      turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
      moveCount: state.moveCount + 1,
      lastAction: `Declined ${sp.name}.`,
    }
  }
  return {
    ...state,
    turnPhase: 'awaiting_auction',
    pendingBuySpace: null,
    auction: {
      spaceIndex: sp.index,
      highestBid: 0,
      highestBidderId: null,
      passedUserIds: [],
      startedAt: Date.now(),
    },
    moveCount: state.moveCount + 1,
    transactions: logTx(state, `Auction started for ${sp.name}`, undefined, userId),
    lastAction: `Auction started for ${sp.name}! Place bids or pass.`,
  }
}

function finalizeAuctionIfReady(state: TycoonGameState): TycoonGameState {
  const auc = state.auction
  if (!auc) return state
  const active = activePlayerIds(state)
  const remaining = active.filter((uid) => !auc.passedUserIds.includes(uid))

  const allPassed = remaining.length === 0
  const oneLeftWithBid = remaining.length === 1 && auc.highestBidderId === remaining[0]
  if (!allPassed && !oneLeftWithBid) return state

  const sp = TYCOON_BOARD_SPACES[auc.spaceIndex]
  if (!auc.highestBidderId || auc.highestBid <= 0) {
    return {
      ...state,
      auction: null,
      turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
      transactions: logTx(state, `Auction ended: ${sp.name} remained unsold`),
      lastAction: `Auction ended — ${sp.name} remained unowned.`,
    }
  }

  const winner = state.players[auc.highestBidderId]
  return {
    ...state,
    auction: null,
    players: {
      ...state.players,
      [winner.userId]: { ...winner, cash: winner.cash - auc.highestBid },
    },
    properties: {
      ...state.properties,
      [sp.index]: { ownerId: winner.userId, houses: 0, mortgaged: false },
    },
    turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
    transactions: logTx(state, `Won auction for ${sp.name} ($${auc.highestBid})`, -auc.highestBid, winner.userId),
    lastAction: `Auction won ${sp.name} for $${auc.highestBid}!`,
  }
}

export function applyTycoonAuctionBid(
  state: TycoonGameState,
  userId: string,
  amount: number,
): TycoonGameState {
  if (state.phase !== 'playing' || state.turnPhase !== 'awaiting_auction' || !state.auction) {
    throw new Error('No active auction.')
  }
  const p = state.players[userId]
  if (!p || p.bankrupt) throw new Error('Bankrupt players cannot bid.')
  if (state.auction.passedUserIds.includes(userId)) throw new Error('You already passed this auction.')
  if (!Number.isInteger(amount) || amount <= state.auction.highestBid) {
    throw new Error(`Bid must be higher than $${state.auction.highestBid}.`)
  }
  if (p.cash < amount) throw new Error('You do not have enough cash for that bid.')

  const nextState: TycoonGameState = {
    ...state,
    auction: {
      ...state.auction,
      highestBid: amount,
      highestBidderId: userId,
    },
    moveCount: state.moveCount + 1,
    lastAction: `Highest bid is now $${amount}.`,
  }
  return finalizeAuctionIfReady(nextState)
}

export function applyTycoonAuctionPass(state: TycoonGameState, userId: string): TycoonGameState {
  if (state.phase !== 'playing' || state.turnPhase !== 'awaiting_auction' || !state.auction) {
    throw new Error('No active auction.')
  }
  if (state.auction.passedUserIds.includes(userId)) return state
  const nextState: TycoonGameState = {
    ...state,
    auction: {
      ...state.auction,
      passedUserIds: [...state.auction.passedUserIds, userId],
    },
    moveCount: state.moveCount + 1,
  }
  return finalizeAuctionIfReady(nextState)
}

export function applyTycoonBuild(
  state: TycoonGameState,
  userId: string,
  spaceIndex: number,
): TycoonGameState {
  const sp = TYCOON_BOARD_SPACES[spaceIndex]
  const prop = state.properties[spaceIndex]
  if (!sp || sp.type !== 'property' || !sp.group || !sp.houseCost || !prop) {
    throw new Error('Cannot build on this space.')
  }
  if (prop.ownerId !== userId) throw new Error('You do not own this property.')
  if (!ownsFullColorGroup(state.properties, userId, sp.group)) {
    throw new Error('You must own the entire color group to build.')
  }
  const groupIndices = COLOR_GROUP_SPACES[sp.group]
  if (groupIndices.some((idx) => state.properties[idx]?.mortgaged)) {
    throw new Error('Cannot build while any property in this color group is mortgaged.')
  }
  if (prop.houses >= 5) throw new Error('Hotel already built here.')

  // Even-building rule
  const minHouses = Math.min(...groupIndices.map((idx) => state.properties[idx]?.houses ?? 0))
  if (prop.houses > minHouses) {
    throw new Error('Even-building rule: build on other properties in this group first.')
  }

  const buildingHotel = prop.houses === 4
  if (buildingHotel && state.availableHotels < 1) throw new Error('No hotels remaining in bank.')
  if (!buildingHotel && state.availableHouses < 1) throw new Error('No houses remaining in bank.')

  const p = state.players[userId]
  if (p.cash < sp.houseCost) throw new Error(`Need $${sp.houseCost} to build.`)

  return {
    ...state,
    players: { ...state.players, [userId]: { ...p, cash: p.cash - sp.houseCost } },
    properties: {
      ...state.properties,
      [spaceIndex]: { ...prop, houses: prop.houses + 1 },
    },
    availableHouses: buildingHotel ? state.availableHouses + 4 : state.availableHouses - 1,
    availableHotels: buildingHotel ? state.availableHotels - 1 : state.availableHotels,
    moveCount: state.moveCount + 1,
    transactions: logTx(
      state,
      `Built ${buildingHotel ? 'a hotel' : 'a house'} on ${sp.name}`,
      -sp.houseCost,
      userId,
    ),
    lastAction: `Built ${buildingHotel ? 'hotel' : 'house'} on ${sp.name}.`,
  }
}

export function applyTycoonSellBuilding(
  state: TycoonGameState,
  userId: string,
  spaceIndex: number,
): TycoonGameState {
  const sp = TYCOON_BOARD_SPACES[spaceIndex]
  const prop = state.properties[spaceIndex]
  if (!sp || sp.type !== 'property' || !sp.group || !sp.houseCost || !prop) {
    throw new Error('Invalid property.')
  }
  if (prop.ownerId !== userId) throw new Error('You do not own this property.')
  if (prop.houses <= 0) throw new Error('No buildings to sell here.')

  const groupIndices = COLOR_GROUP_SPACES[sp.group]
  const maxHouses = Math.max(...groupIndices.map((idx) => state.properties[idx]?.houses ?? 0))
  if (prop.houses < maxHouses) {
    throw new Error('Even-building rule: sell from properties with more buildings first.')
  }

  const sellingHotel = prop.houses === 5
  const refund = Math.floor(sp.houseCost / 2)
  const p = state.players[userId]

  return {
    ...state,
    players: { ...state.players, [userId]: { ...p, cash: p.cash + refund } },
    properties: {
      ...state.properties,
      [spaceIndex]: { ...prop, houses: prop.houses - 1 },
    },
    availableHouses: sellingHotel ? Math.max(0, state.availableHouses - 4) : state.availableHouses + 1,
    availableHotels: sellingHotel ? state.availableHotels + 1 : state.availableHotels,
    moveCount: state.moveCount + 1,
    transactions: logTx(state, `Sold building on ${sp.name} (+$${refund})`, refund, userId),
    lastAction: `Sold building on ${sp.name} for $${refund}.`,
  }
}

export function applyTycoonMortgage(
  state: TycoonGameState,
  userId: string,
  spaceIndex: number,
): TycoonGameState {
  const sp = TYCOON_BOARD_SPACES[spaceIndex]
  const prop = state.properties[spaceIndex]
  if (!sp || !prop || prop.ownerId !== userId) throw new Error('You do not own this property.')
  if (prop.mortgaged) throw new Error('Already mortgaged.')
  if (sp.group && COLOR_GROUP_SPACES[sp.group].some((idx) => (state.properties[idx]?.houses ?? 0) > 0)) {
    throw new Error('Sell all buildings in this color group before mortgaging.')
  }
  const value = sp.mortgageValue ?? Math.floor((sp.price ?? 0) / 2)
  const p = state.players[userId]
  return {
    ...state,
    players: { ...state.players, [userId]: { ...p, cash: p.cash + value } },
    properties: { ...state.properties, [spaceIndex]: { ...prop, mortgaged: true } },
    moveCount: state.moveCount + 1,
    transactions: logTx(state, `Mortgaged ${sp.name} (+$${value})`, value, userId),
    lastAction: `Mortgaged ${sp.name} for $${value}.`,
  }
}

export function applyTycoonUnmortgage(
  state: TycoonGameState,
  userId: string,
  spaceIndex: number,
): TycoonGameState {
  const sp = TYCOON_BOARD_SPACES[spaceIndex]
  const prop = state.properties[spaceIndex]
  if (!sp || !prop || prop.ownerId !== userId) throw new Error('You do not own this property.')
  if (!prop.mortgaged) throw new Error('Property is not mortgaged.')
  const base = sp.mortgageValue ?? Math.floor((sp.price ?? 0) / 2)
  const cost = Math.ceil(base * 1.1)
  const p = state.players[userId]
  if (p.cash < cost) throw new Error(`Need $${cost} to unmortgage.`)
  return {
    ...state,
    players: { ...state.players, [userId]: { ...p, cash: p.cash - cost } },
    properties: { ...state.properties, [spaceIndex]: { ...prop, mortgaged: false } },
    moveCount: state.moveCount + 1,
    transactions: logTx(state, `Unmortgaged ${sp.name} (-$${cost})`, -cost, userId),
    lastAction: `Unmortgaged ${sp.name} for $${cost}.`,
  }
}

export function applyTycoonPayDebt(state: TycoonGameState, userId: string): TycoonGameState {
  if (state.turnPhase !== 'awaiting_debt' || !state.pendingDebt || state.pendingDebt.debtorId !== userId) {
    throw new Error('No debt awaiting settlement.')
  }
  const { creditorId, amount, reason } = state.pendingDebt
  const debtor = state.players[userId]
  if (debtor.cash < amount) throw new Error(`You still need $${amount - debtor.cash} more.`)

  const nextPlayers = {
    ...state.players,
    [userId]: { ...debtor, cash: debtor.cash - amount },
  }
  if (creditorId && nextPlayers[creditorId] && !nextPlayers[creditorId].bankrupt) {
    nextPlayers[creditorId] = {
      ...nextPlayers[creditorId],
      cash: nextPlayers[creditorId].cash + amount,
    }
  }
  return {
    ...state,
    players: nextPlayers,
    pendingDebt: null,
    turnPhase: state.extraTurnPending ? 'awaiting_roll' : 'awaiting_end_turn',
    moveCount: state.moveCount + 1,
    transactions: logTx(state, `Settled debt: ${reason} ($${amount})`, -amount, userId),
    lastAction: `Settled $${amount} debt for ${reason}.`,
  }
}

export function applyTycoonDeclareBankruptcy(state: TycoonGameState, userId: string): TycoonGameState {
  const p = state.players[userId]
  if (!p || p.bankrupt) throw new Error('Player is already bankrupt.')

  const creditorId = state.pendingDebt?.debtorId === userId ? state.pendingDebt.creditorId : null
  const nextProperties = { ...state.properties }
  const nextPlayers = { ...state.players }
  let freedHouses = 0
  let freedHotels = 0

  for (const [idxStr, prop] of Object.entries(nextProperties)) {
    const idx = Number(idxStr)
    if (prop.ownerId !== userId) continue
    if (prop.houses === 5) freedHotels += 1
    else freedHouses += prop.houses

    if (creditorId && nextPlayers[creditorId] && !nextPlayers[creditorId].bankrupt) {
      nextProperties[idx] = { ownerId: creditorId, houses: 0, mortgaged: prop.mortgaged }
    } else {
      nextProperties[idx] = { ownerId: null, houses: 0, mortgaged: false }
    }
  }

  if (creditorId && nextPlayers[creditorId] && !nextPlayers[creditorId].bankrupt) {
    nextPlayers[creditorId] = {
      ...nextPlayers[creditorId],
      cash: nextPlayers[creditorId].cash + p.cash,
      jailFreeCards: nextPlayers[creditorId].jailFreeCards + p.jailFreeCards,
    }
  }

  nextPlayers[userId] = {
    ...p,
    cash: 0,
    jailFreeCards: 0,
    bankrupt: true,
  }

  let nextState: TycoonGameState = {
    ...state,
    players: nextPlayers,
    properties: nextProperties,
    availableHouses: state.availableHouses + freedHouses,
    availableHotels: state.availableHotels + freedHotels,
    pendingDebt: null,
    eliminatedOrder: [...state.eliminatedOrder, userId],
    moveCount: state.moveCount + 1,
    transactions: logTx(state, 'Declared bankruptcy and was eliminated', undefined, userId),
  }

  nextState = checkWinner(nextState)
  if (nextState.phase === 'finished') return nextState
  if (state.playerOrder[state.turnIndex] === userId) {
    return advanceTurnToNextActive(nextState)
  }
  return nextState
}

export function applyTycoonProposeTrade(
  state: TycoonGameState,
  fromUserId: string,
  offer: Omit<TycoonTradeOffer, 'id' | 'fromUserId' | 'status'>,
): TycoonGameState {
  if (state.phase !== 'playing') throw new Error('Match is not active.')
  if (fromUserId === offer.toUserId) throw new Error('Cannot trade with yourself.')
  const fromP = state.players[fromUserId]
  const toP = state.players[offer.toUserId]
  if (!fromP || !toP || fromP.bankrupt || toP.bankrupt) throw new Error('Invalid trade partner.')
  if (offer.offerCash < 0 || offer.requestCash < 0) throw new Error('Cash cannot be negative.')
  if (fromP.cash < offer.offerCash) throw new Error('Insufficient cash to offer.')
  if (fromP.jailFreeCards < offer.offerJailCards) throw new Error('Not enough Jail Free cards.')
  for (const idx of offer.offerProperties) {
    if (state.properties[idx]?.ownerId !== fromUserId) throw new Error('You do not own an offered property.')
    if ((state.properties[idx]?.houses ?? 0) > 0) throw new Error('Sell buildings before trading a property.')
  }
  for (const idx of offer.requestProperties) {
    if (state.properties[idx]?.ownerId !== offer.toUserId) throw new Error('Target does not own a requested property.')
    if ((state.properties[idx]?.houses ?? 0) > 0) throw new Error('Target must sell buildings before trading.')
  }

  const trade: TycoonTradeOffer = {
    ...offer,
    id: `tr-${Date.now()}-${secureRandomInt(100, 999)}`,
    fromUserId,
    status: 'pending',
  }
  return {
    ...state,
    trades: [trade, ...state.trades.filter((t) => t.status === 'pending')].slice(0, 10),
    moveCount: state.moveCount + 1,
    transactions: logTx(state, 'Proposed a property trade', undefined, fromUserId),
    lastAction: 'Trade offer sent.',
  }
}

export function applyTycoonRespondTrade(
  state: TycoonGameState,
  userId: string,
  tradeId: string,
  decision: 'accept' | 'reject' | 'cancel',
): TycoonGameState {
  const trade = state.trades.find((t) => t.id === tradeId && t.status === 'pending')
  if (!trade) throw new Error('Pending trade not found.')

  if (decision === 'cancel') {
    if (trade.fromUserId !== userId) throw new Error('Only the sender can cancel.')
    return {
      ...state,
      trades: state.trades.map((t) => (t.id === tradeId ? { ...t, status: 'cancelled' } : t)),
      moveCount: state.moveCount + 1,
      lastAction: 'Trade offer cancelled.',
    }
  }

  if (trade.toUserId !== userId) throw new Error('Only the recipient can respond.')

  if (decision === 'reject') {
    return {
      ...state,
      trades: state.trades.map((t) => (t.id === tradeId ? { ...t, status: 'rejected' } : t)),
      moveCount: state.moveCount + 1,
      lastAction: 'Trade offer declined.',
    }
  }

  const fromP = state.players[trade.fromUserId]
  const toP = state.players[trade.toUserId]
  if (fromP.cash < trade.offerCash || toP.cash < trade.requestCash) {
    throw new Error('One of the players no longer has enough cash.')
  }
  if (fromP.jailFreeCards < trade.offerJailCards || toP.jailFreeCards < trade.requestJailCards) {
    throw new Error('Jail Free cards no longer available.')
  }
  for (const idx of trade.offerProperties) {
    if (state.properties[idx]?.ownerId !== trade.fromUserId) throw new Error('Offered property ownership changed.')
  }
  for (const idx of trade.requestProperties) {
    if (state.properties[idx]?.ownerId !== trade.toUserId) throw new Error('Requested property ownership changed.')
  }

  const nextProperties = { ...state.properties }
  for (const idx of trade.offerProperties) {
    nextProperties[idx] = { ...nextProperties[idx], ownerId: trade.toUserId }
  }
  for (const idx of trade.requestProperties) {
    nextProperties[idx] = { ...nextProperties[idx], ownerId: trade.fromUserId }
  }

  return {
    ...state,
    players: {
      ...state.players,
      [trade.fromUserId]: {
        ...fromP,
        cash: fromP.cash - trade.offerCash + trade.requestCash,
        jailFreeCards: fromP.jailFreeCards - trade.offerJailCards + trade.requestJailCards,
      },
      [trade.toUserId]: {
        ...toP,
        cash: toP.cash - trade.requestCash + trade.offerCash,
        jailFreeCards: toP.jailFreeCards - trade.requestJailCards + trade.offerJailCards,
      },
    },
    properties: nextProperties,
    trades: state.trades.map((t) => (t.id === tradeId ? { ...t, status: 'accepted' } : t)),
    moveCount: state.moveCount + 1,
    transactions: logTx(state, 'Completed a property trade', undefined, userId),
    lastAction: 'Trade accepted and assets transferred!',
  }
}

export function applyTycoonEndTurn(state: TycoonGameState, userId: string): TycoonGameState {
  if (state.phase !== 'playing' || state.playerOrder[state.turnIndex] !== userId) {
    throw new Error('It is not your turn.')
  }
  if (state.turnPhase !== 'awaiting_end_turn') {
    throw new Error('Finish the current step before ending your turn.')
  }
  return {
    ...advanceTurnToNextActive(state),
    moveCount: state.moveCount + 1,
    lastAction: 'Turn ended.',
  }
}

export function chooseTycoonAiStep(
  state: TycoonGameState,
  aiUserId: string,
  difficulty: TycoonDifficulty = 'medium',
): TycoonGameState {
  const ai = state.players[aiUserId]
  if (!ai || ai.bankrupt) return advanceTurnToNextActive(state)

  // Auction AI
  if (state.turnPhase === 'awaiting_auction' && state.auction) {
    const sp = TYCOON_BOARD_SPACES[state.auction.spaceIndex]
    const maxWilling = Math.floor((sp.price ?? 100) * (difficulty === 'hard' ? 1.1 : 0.85))
    const nextBid = state.auction.highestBid + 10
    if (ai.cash >= nextBid && nextBid <= maxWilling && state.auction.highestBidderId !== aiUserId) {
      return applyTycoonAuctionBid(state, aiUserId, nextBid)
    }
    return applyTycoonAuctionPass(state, aiUserId)
  }

  // Debt resolution AI
  if (state.turnPhase === 'awaiting_debt' && state.pendingDebt?.debtorId === aiUserId) {
    let s = state
    // Try selling buildings or mortgaging properties to raise cash
    for (const [idxStr, prop] of Object.entries(s.properties)) {
      if (s.players[aiUserId].cash >= s.pendingDebt!.amount) break
      const idx = Number(idxStr)
      if (prop.ownerId === aiUserId && prop.houses > 0) {
        try {
          s = applyTycoonSellBuilding(s, aiUserId, idx)
        } catch {
          // ignore even-building order mismatch
        }
      }
    }
    for (const [idxStr, prop] of Object.entries(s.properties)) {
      if (s.players[aiUserId].cash >= s.pendingDebt!.amount) break
      const idx = Number(idxStr)
      if (prop.ownerId === aiUserId && !prop.mortgaged && prop.houses === 0) {
        try {
          s = applyTycoonMortgage(s, aiUserId, idx)
        } catch {
          // ignore
        }
      }
    }
    if (s.players[aiUserId].cash >= s.pendingDebt!.amount) {
      return applyTycoonPayDebt(s, aiUserId)
    }
    return applyTycoonDeclareBankruptcy(s, aiUserId)
  }

  if (state.turnPhase === 'awaiting_roll') {
    if (ai.inJail) {
      if (ai.jailFreeCards > 0) return applyTycoonJailUseCard(state, aiUserId)
      if (difficulty !== 'easy' && ai.cash >= 250) return applyTycoonJailPay(state, aiUserId)
    }
    return applyTycoonRoll(state, aiUserId)
  }

  if (state.turnPhase === 'awaiting_buy' && state.pendingBuySpace !== null) {
    const sp = TYCOON_BOARD_SPACES[state.pendingBuySpace]
    const reserve = difficulty === 'hard' ? 150 : 50
    if (ai.cash - (sp.price ?? 0) >= reserve) {
      return applyTycoonBuyProperty(state, aiUserId)
    }
    return applyTycoonDeclineProperty(state, aiUserId)
  }

  if (state.turnPhase === 'awaiting_end_turn') {
    let s = state
    if (difficulty !== 'easy') {
      // Build houses on owned monopolies if AI has comfortable cash reserve
      for (const [idxStr, prop] of Object.entries(s.properties)) {
        const idx = Number(idxStr)
        const sp = TYCOON_BOARD_SPACES[idx]
        if (
          prop.ownerId === aiUserId &&
          sp.type === 'property' &&
          sp.houseCost &&
          s.players[aiUserId].cash >= sp.houseCost + 250
        ) {
          try {
            s = applyTycoonBuild(s, aiUserId, idx)
            break
          } catch {
            // continue
          }
        }
      }
    }
    return applyTycoonEndTurn(s, aiUserId)
  }

  return state
}
