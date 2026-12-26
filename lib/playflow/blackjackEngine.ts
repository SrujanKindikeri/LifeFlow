export type CardSuit = 'spades' | 'hearts' | 'diamonds' | 'clubs'
export type CardRank =
  | 'A'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | 'J'
  | 'Q'
  | 'K'

export interface PlayingCard {
  suit: CardSuit
  rank: CardRank | 'HIDDEN'
  hidden?: boolean
}

export interface BlackjackRules {
  startingBalance: number
  minBet: number
  maxBet: number
  deckCount: number
  dealerHitsSoft17: boolean
  blackjackPayout: '3:2' | '6:5'
}

export const DEFAULT_BLACKJACK_RULES: BlackjackRules = {
  startingBalance: 1000,
  minBet: 10,
  maxBet: 500,
  deckCount: 6,
  dealerHitsSoft17: false,
  blackjackPayout: '3:2',
}

export type HandStatus = 'active' | 'stood' | 'busted' | 'blackjack' | 'doubled' | 'resolved'
export type HandOutcome = 'win' | 'lose' | 'push' | 'blackjack' | null

export interface BlackjackHand {
  id: string
  cards: PlayingCard[]
  bet: number
  status: HandStatus
  outcome: HandOutcome
  payout: number
  fromSplitAces?: boolean
}

export interface BlackjackPlayerState {
  userId: string
  balance: number
  currentBet: number
  insuranceBet?: number
  insuranceDecided?: boolean
  insurancePayout?: number
  hands: BlackjackHand[]
  activeHandIndex: number
  totalCoinsWon: number
  totalCoinsLost: number
  blackjacks: number
  pushes: number
  wins: number
  losses: number
}

export interface BlackjackTransaction {
  id: string
  seq: number
  roundNumber?: number
  userId: string
  type: 'bet' | 'double' | 'split' | 'payout' | 'refund'
  amount: number
  balanceAfter: number
  description: string
  timestamp: number
}

export interface BlackjackGameState {
  gameType: 'blackjack'
  phase: 'waiting' | 'betting' | 'playing' | 'round_finished' | 'finished'
  roundNumber: number
  rules: BlackjackRules
  deck: PlayingCard[]
  dealerCards: PlayingCard[]
  dealerHoleHidden: boolean
  playerOrder: string[]
  turnIndex: number
  players: Record<string, BlackjackPlayerState>
  transactions: BlackjackTransaction[]
  moveCount: number
  winnerId: string | null
  rankings: string[]
  logs: string[]
}

const SUITS: CardSuit[] = ['spades', 'hearts', 'diamonds', 'clubs']
const RANKS: CardRank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']

function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0
  const buf = new Uint32Array(1)
  globalThis.crypto.getRandomValues(buf)
  return buf[0] % maxExclusive
}

export function normalizeBlackjackRules(input?: Partial<BlackjackRules> | null): BlackjackRules {
  const startingBalance = Math.max(
    100,
    Math.min(100_000, Math.floor(input?.startingBalance ?? DEFAULT_BLACKJACK_RULES.startingBalance)),
  )
  const minBet = Math.max(1, Math.min(startingBalance, Math.floor(input?.minBet ?? DEFAULT_BLACKJACK_RULES.minBet)))
  const maxBet = Math.max(minBet, Math.min(50_000, Math.floor(input?.maxBet ?? DEFAULT_BLACKJACK_RULES.maxBet)))
  const deckCount = [1, 2, 4, 6, 8].includes(Number(input?.deckCount))
    ? Number(input?.deckCount)
    : DEFAULT_BLACKJACK_RULES.deckCount
  return {
    startingBalance,
    minBet,
    maxBet,
    deckCount,
    dealerHitsSoft17: Boolean(input?.dealerHitsSoft17 ?? DEFAULT_BLACKJACK_RULES.dealerHitsSoft17),
    blackjackPayout: input?.blackjackPayout === '6:5' ? '6:5' : '3:2',
  }
}

export function createShuffledShoe(deckCount = 6): PlayingCard[] {
  const shoe: PlayingCard[] = []
  for (let d = 0; d < deckCount; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        shoe.push({ suit, rank })
      }
    }
  }
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1)
    const tmp = shoe[i]
    shoe[i] = shoe[j]
    shoe[j] = tmp
  }
  return shoe
}

export function getCardNumericValue(rank: PlayingCard['rank']): number {
  if (rank === 'HIDDEN') return 0
  if (rank === 'A') return 11
  if (rank === 'K' || rank === 'Q' || rank === 'J' || rank === '10') return 10
  return Number(rank) || 0
}

export function evaluateBlackjackHand(
  cards: PlayingCard[],
  isFromSplit = false,
): { total: number; isSoft: boolean; isBust: boolean; isBlackjack: boolean } {
  let total = 0
  let aces = 0
  for (const c of cards) {
    if (c.rank === 'HIDDEN') continue
    if (c.rank === 'A') {
      aces++
      total += 11
    } else {
      total += getCardNumericValue(c.rank)
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10
    aces--
  }
  const isSoft = aces > 0 && total <= 21
  const isBust = total > 21
  const isBlackjack = !isFromSplit && cards.length === 2 && total === 21
  return { total, isSoft, isBust, isBlackjack }
}

export function createInitialBlackjackState(
  playerIds: string[],
  rulesInput?: Partial<BlackjackRules> | null,
  phase: 'waiting' | 'betting' = 'waiting',
): BlackjackGameState {
  const rules = normalizeBlackjackRules(rulesInput)
  const players: Record<string, BlackjackPlayerState> = {}
  for (const uid of playerIds) {
    players[uid] = {
      userId: uid,
      balance: rules.startingBalance,
      currentBet: 0,
      hands: [],
      activeHandIndex: 0,
      totalCoinsWon: 0,
      totalCoinsLost: 0,
      blackjacks: 0,
      pushes: 0,
      wins: 0,
      losses: 0,
    }
  }

  return {
    gameType: 'blackjack',
    phase,
    roundNumber: 1,
    rules,
    deck: createShuffledShoe(rules.deckCount),
    dealerCards: [],
    dealerHoleHidden: true,
    playerOrder: [...playerIds],
    turnIndex: 0,
    players,
    transactions: [],
    moveCount: 0,
    winnerId: null,
    rankings: [],
    logs: ['Blackjack table initialized. Place your virtual bets to start Round 1!'],
  }
}

export function isValidBlackjackState(s: unknown): s is BlackjackGameState {
  if (!s || typeof s !== 'object') return false
  const obj = s as Partial<BlackjackGameState>
  return (
    obj.gameType === 'blackjack' &&
    Array.isArray(obj.playerOrder) &&
    Boolean(obj.rules) &&
    Boolean(obj.players)
  )
}

function drawCard(deck: PlayingCard[], deckCount: number): { card: PlayingCard; nextDeck: PlayingCard[] } {
  const shoe = deck.length > 0 ? [...deck] : createShuffledShoe(deckCount)
  const card = shoe.pop()!
  return { card, nextDeck: shoe }
}

function recordTx(
  txs: BlackjackTransaction[],
  userId: string,
  type: BlackjackTransaction['type'],
  amount: number,
  balanceAfter: number,
  description: string,
  roundNumber?: number,
): BlackjackTransaction[] {
  const seq = (txs[0]?.seq ?? 0) + 1
  const entry: BlackjackTransaction = {
    id: `bjtx-${seq}-${1000 + secureRandomInt(9000)}`,
    seq,
    roundNumber,
    userId,
    type,
    amount,
    balanceAfter,
    description,
    timestamp: Date.now(),
  }
  return [entry, ...txs].slice(0, 60)
}

export function placeBlackjackBet(
  state: BlackjackGameState,
  userId: string,
  amount: number,
  playerName = 'Player',
): BlackjackGameState {
  if (state.phase !== 'betting') {
    throw new Error('Bets can only be placed during the betting phase.')
  }
  const p = state.players[userId]
  if (!p) throw new Error('Player not seated at this table.')
  if (p.currentBet > 0) throw new Error('You have already placed your bet for this round.')
  if (!Number.isInteger(amount) || amount < state.rules.minBet || amount > state.rules.maxBet) {
    throw new Error(`Bet must be between ${state.rules.minBet} and ${state.rules.maxBet} coins.`)
  }
  if (amount > p.balance) {
    throw new Error('Insufficient virtual coin balance.')
  }

  const nextBalance = p.balance - amount
  const nextPlayers: Record<string, BlackjackPlayerState> = {
    ...state.players,
    [userId]: {
      ...p,
      balance: nextBalance,
      currentBet: amount,
    },
  }
  const nextTxs = recordTx(
    state.transactions,
    userId,
    'bet',
    -amount,
    nextBalance,
    `${playerName} bet ${amount} coins`,
    state.roundNumber,
  )

  const updated: BlackjackGameState = {
    ...state,
    players: nextPlayers,
    transactions: nextTxs,
    moveCount: state.moveCount + 1,
    logs: [`${playerName} placed a bet of ${amount} coins.`, ...state.logs].slice(0, 30),
  }

  // Check if all eligible players (with balance >= minBet or already bet) have placed bets
  const allBet = updated.playerOrder.every((uid) => {
    const pl = updated.players[uid]
    return !pl || pl.currentBet > 0 || pl.balance < updated.rules.minBet
  })

  if (allBet) {
    return dealBlackjackRound(updated)
  }
  return updated
}

function dealBlackjackRound(state: BlackjackGameState): BlackjackGameState {
  const minNeeded = state.playerOrder.length * 2 + 2
  let deck =
    state.deck.length >= minNeeded ? [...state.deck] : createShuffledShoe(state.rules.deckCount)
  const nextPlayers: Record<string, BlackjackPlayerState> = { ...state.players }

  for (const uid of state.playerOrder) {
    const pl = nextPlayers[uid]
    if (!pl || pl.currentBet <= 0) continue
    const d1 = drawCard(deck, state.rules.deckCount)
    deck = d1.nextDeck
    const d2 = drawCard(deck, state.rules.deckCount)
    deck = d2.nextDeck
    const cards = [d1.card, d2.card]
    const ev = evaluateBlackjackHand(cards, false)
    nextPlayers[uid] = {
      ...pl,
      hands: [
        {
          id: `h-${uid}-0`,
          cards,
          bet: pl.currentBet,
          status: ev.isBlackjack ? 'blackjack' : 'active',
          outcome: null,
          payout: 0,
        },
      ],
      activeHandIndex: 0,
    }
  }

  const dc1 = drawCard(deck, state.rules.deckCount)
  deck = dc1.nextDeck
  const dc2 = drawCard(deck, state.rules.deckCount)
  deck = dc2.nextDeck
  const dealerCards = [dc1.card, dc2.card]
  const dealerEval = evaluateBlackjackHand(dealerCards, false)
  const dealerShowsAce = dealerCards[0]?.rank === 'A'

  // Reset insurance state for the new round
  for (const uid of state.playerOrder) {
    if (nextPlayers[uid]) {
      nextPlayers[uid] = {
        ...nextPlayers[uid],
        insuranceBet: 0,
        insuranceDecided: !dealerShowsAce,
        insurancePayout: 0,
      }
    }
  }

  // If dealer has natural Blackjack and does NOT show Ace (e.g., 10-card up), reveal and settle immediately
  if (dealerEval.isBlackjack && !dealerShowsAce) {
    return settleRound({
      ...state,
      phase: 'playing',
      deck,
      dealerCards,
      dealerHoleHidden: false,
      players: nextPlayers,
      logs: ['Dealer has Blackjack! Settling round…', ...state.logs].slice(0, 30),
    })
  }

  // Find first player with an active hand (or awaiting insurance when dealer shows Ace)
  const firstActiveIdx = state.playerOrder.findIndex((uid) => {
    const pl = nextPlayers[uid]
    if (!pl) return false
    return dealerShowsAce || pl.hands.some((h) => h.status === 'active')
  })

  if (firstActiveIdx === -1 && !dealerShowsAce) {
    // Everyone had natural Blackjack!
    return settleRound({
      ...state,
      phase: 'playing',
      deck,
      dealerCards,
      dealerHoleHidden: false,
      players: nextPlayers,
      logs: ['Natural Blackjack! Settling round…', ...state.logs].slice(0, 30),
    })
  }

  return {
    ...state,
    phase: 'playing',
    deck,
    dealerCards,
    dealerHoleHidden: true,
    players: nextPlayers,
    turnIndex: Math.max(0, firstActiveIdx),
    logs: [
      dealerShowsAce
        ? `Round ${state.roundNumber} cards dealt. Dealer shows an Ace — Insurance available!`
        : `Round ${state.roundNumber} cards dealt.`,
      ...state.logs,
    ].slice(0, 30),
  }
}

export function canTakeInsurance(state: BlackjackGameState, userId: string): boolean {
  if (state.phase !== 'playing' || !state.dealerHoleHidden) return false
  if (state.dealerCards[0]?.rank !== 'A') return false
  const pl = state.players[userId]
  if (!pl || pl.insuranceDecided || pl.hands.length === 0) return false
  const cost = Math.floor(pl.currentBet / 2)
  return cost > 0 && pl.balance >= cost
}

export function needsInsuranceDecision(state: BlackjackGameState, userId: string): boolean {
  if (state.phase !== 'playing' || !state.dealerHoleHidden) return false
  if (state.dealerCards[0]?.rank !== 'A') return false
  const pl = state.players[userId]
  return Boolean(pl && !pl.insuranceDecided && pl.hands.length > 0)
}

export function applyBlackjackInsurance(
  state: BlackjackGameState,
  userId: string,
  accept: boolean,
  playerName = 'Player',
): BlackjackGameState {
  if (!needsInsuranceDecision(state, userId)) {
    throw new Error('Insurance is not currently available.')
  }
  const pl = state.players[userId]
  if (!pl) throw new Error('Player not found.')

  const cost = accept ? Math.floor(pl.currentBet / 2) : 0
  if (accept && (cost <= 0 || pl.balance < cost)) {
    throw new Error('Insufficient balance for Insurance.')
  }

  const nextBalance = pl.balance - cost
  let nextTxs = [...state.transactions]
  if (accept && cost > 0) {
    nextTxs = recordTx(
      nextTxs,
      userId,
      'bet',
      -cost,
      nextBalance,
      `${playerName} placed Insurance (${cost} coins)`,
      state.roundNumber,
    )
  }

  const nextPlayers: Record<string, BlackjackPlayerState> = {
    ...state.players,
    [userId]: {
      ...pl,
      balance: nextBalance,
      insuranceBet: cost,
      insuranceDecided: true,
    },
  }

  const logMsg = accept
    ? `${playerName} took Insurance (${cost} coins).`
    : `${playerName} declined Insurance.`

  const updated: BlackjackGameState = {
    ...state,
    players: nextPlayers,
    transactions: nextTxs,
    moveCount: state.moveCount + 1,
    logs: [logMsg, ...state.logs].slice(0, 30),
  }

  // Check if all seated players have decided insurance
  const allDecided = updated.playerOrder.every((uid) => {
    const p = updated.players[uid]
    return !p || p.hands.length === 0 || p.insuranceDecided
  })

  if (!allDecided) {
    return updated
  }

  // Once all players decide insurance, check if dealer has natural Blackjack
  const dealerEval = evaluateBlackjackHand(updated.dealerCards, false)
  if (dealerEval.isBlackjack) {
    const paidPlayers: Record<string, BlackjackPlayerState> = { ...updated.players }
    let insTxs = [...updated.transactions]
    for (const uid of updated.playerOrder) {
      const p = paidPlayers[uid]
      if (!p || !p.insuranceBet || p.insuranceBet <= 0) continue
      const insReturn = p.insuranceBet * 3
      const bal = p.balance + insReturn
      paidPlayers[uid] = {
        ...p,
        balance: bal,
        insurancePayout: insReturn,
        totalCoinsWon: p.totalCoinsWon + p.insuranceBet * 2,
      }
      insTxs = recordTx(
        insTxs,
        uid,
        'payout',
        insReturn,
        bal,
        `Insurance payout (2:1): +${insReturn} coins`,
        updated.roundNumber,
      )
    }
    return settleRound({
      ...updated,
      players: paidPlayers,
      transactions: insTxs,
      dealerHoleHidden: false,
      logs: ['Dealer has Blackjack! Insurance settled.', ...updated.logs].slice(0, 30),
    })
  }

  // Dealer does not have Blackjack — check if everyone already had natural Blackjack
  const firstActiveIdx = updated.playerOrder.findIndex((uid) =>
    updated.players[uid]?.hands.some((h) => h.status === 'active'),
  )
  if (firstActiveIdx === -1) {
    return settleRound({
      ...updated,
      dealerHoleHidden: false,
      logs: ['Dealer has no Blackjack. Settling natural Blackjack!', ...updated.logs].slice(0, 30),
    })
  }

  return {
    ...updated,
    turnIndex: firstActiveIdx,
    logs: ['Dealer does not have Blackjack. Play continues.', ...updated.logs].slice(0, 30),
  }
}

export function canDoubleHand(player: BlackjackPlayerState, hand: BlackjackHand): boolean {
  return (
    hand.status === 'active' &&
    hand.cards.length === 2 &&
    !hand.fromSplitAces &&
    player.balance >= hand.bet
  )
}

export function canSplitHand(player: BlackjackPlayerState, hand: BlackjackHand): boolean {
  if (hand.status !== 'active' || hand.cards.length !== 2) return false
  if (player.hands.length >= 4) return false
  if (player.balance < hand.bet) return false
  return getCardNumericValue(hand.cards[0].rank) === getCardNumericValue(hand.cards[1].rank)
}

function advanceTurnOrSettle(state: BlackjackGameState): BlackjackGameState {
  const curUid = state.playerOrder[state.turnIndex]
  const curPlayer = state.players[curUid]
  if (curPlayer) {
    const nextHandIdx = curPlayer.hands.findIndex(
      (h, idx) => idx > curPlayer.activeHandIndex && h.status === 'active',
    )
    if (nextHandIdx !== -1) {
      return {
        ...state,
        players: {
          ...state.players,
          [curUid]: { ...curPlayer, activeHandIndex: nextHandIdx },
        },
      }
    }
  }

  // Find next player with an active hand
  for (let i = state.turnIndex + 1; i < state.playerOrder.length; i++) {
    const uid = state.playerOrder[i]
    const pl = state.players[uid]
    const idx = pl?.hands.findIndex((h) => h.status === 'active') ?? -1
    if (idx !== -1 && pl) {
      return {
        ...state,
        turnIndex: i,
        players: {
          ...state.players,
          [uid]: { ...pl, activeHandIndex: idx },
        },
      }
    }
  }

  // All players done -> Dealer plays and settles!
  return runDealerAndSettle(state)
}

function runDealerAndSettle(state: BlackjackGameState): BlackjackGameState {
  let deck = [...state.deck]
  const dealerCards = [...state.dealerCards]

  // Check if any hand needs dealer comparison (not busted & not natural blackjack)
  const needsDealer = state.playerOrder.some((uid) =>
    state.players[uid]?.hands.some((h) => h.status === 'stood' || h.status === 'doubled'),
  )

  if (needsDealer) {
    while (true) {
      const ev = evaluateBlackjackHand(dealerCards, false)
      if (ev.total > 17) break
      if (ev.total === 17 && !(state.rules.dealerHitsSoft17 && ev.isSoft)) break
      const drawn = drawCard(deck, state.rules.deckCount)
      deck = drawn.nextDeck
      dealerCards.push(drawn.card)
    }
  }

  return settleRound({
    ...state,
    deck,
    dealerCards,
    dealerHoleHidden: false,
  })
}

function settleRound(state: BlackjackGameState): BlackjackGameState {
  const dealerEval = evaluateBlackjackHand(state.dealerCards, false)
  const nextPlayers: Record<string, BlackjackPlayerState> = { ...state.players }
  let nextTxs = [...state.transactions]
  const roundLogs: string[] = []

  for (const uid of state.playerOrder) {
    const pl = nextPlayers[uid]
    if (!pl || pl.hands.length === 0) continue

    let balance = pl.balance
    let totalWon = pl.totalCoinsWon
    let totalLost = pl.totalCoinsLost
    let blackjacks = pl.blackjacks
    let pushes = pl.pushes
    let wins = pl.wins
    let losses = pl.losses

    const settledHands: BlackjackHand[] = pl.hands.map((hand) => {
      const isSplit = pl.hands.length > 1 || Boolean(hand.fromSplitAces)
      const hEval = evaluateBlackjackHand(hand.cards, isSplit)
      let outcome: HandOutcome = 'lose'
      let payout = 0

      if (hEval.isBust) {
        outcome = 'lose'
        payout = 0
      } else if (hEval.isBlackjack && !dealerEval.isBlackjack) {
        outcome = 'blackjack'
        const bonus =
          state.rules.blackjackPayout === '3:2'
            ? Math.floor(hand.bet * 1.5)
            : Math.floor(hand.bet * 1.2)
        payout = hand.bet + bonus
        blackjacks += 1
        wins += 1
      } else if (dealerEval.isBlackjack && !hEval.isBlackjack) {
        outcome = 'lose'
        payout = 0
      } else if (dealerEval.isBust || hEval.total > dealerEval.total) {
        outcome = 'win'
        payout = hand.bet * 2
        wins += 1
      } else if (hEval.total === dealerEval.total) {
        outcome = 'push'
        payout = hand.bet
        pushes += 1
      } else {
        outcome = 'lose'
        payout = 0
      }

      if (outcome === 'lose') {
        losses += 1
        totalLost += hand.bet
      } else if (payout > 0) {
        balance += payout
        const net = payout - hand.bet
        if (net > 0) totalWon += net
        nextTxs = recordTx(
          nextTxs,
          uid,
          outcome === 'push' ? 'refund' : 'payout',
          payout,
          balance,
          `${outcome === 'push' ? 'Push refund' : outcome === 'blackjack' ? 'Blackjack payout' : 'Win payout'}: +${payout} coins`,
          state.roundNumber,
        )
      }

      return {
        ...hand,
        status: 'resolved',
        outcome,
        payout,
      }
    })

    nextPlayers[uid] = {
      ...pl,
      balance,
      hands: settledHands,
      totalCoinsWon: totalWon,
      totalCoinsLost: totalLost,
      blackjacks,
      pushes,
      wins,
      losses,
    }
  }

  roundLogs.push(
    dealerEval.isBust
      ? `Dealer busted (${dealerEval.total})! Round ${state.roundNumber} settled.`
      : `Dealer finished with ${dealerEval.total}. Round ${state.roundNumber} settled.`,
  )

  return {
    ...state,
    phase: 'round_finished',
    dealerHoleHidden: false,
    players: nextPlayers,
    transactions: nextTxs,
    logs: [...roundLogs, ...state.logs].slice(0, 30),
  }
}

export function applyBlackjackAction(
  state: BlackjackGameState,
  userId: string,
  action: 'hit' | 'stand' | 'double' | 'split',
  playerName = 'Player',
): BlackjackGameState {
  if (state.phase !== 'playing') {
    throw new Error('Round is not in playing phase.')
  }
  if (state.playerOrder[state.turnIndex] !== userId) {
    throw new Error('It is not your turn.')
  }
  const pl = state.players[userId]
  if (!pl) throw new Error('Player not found.')
  const hand = pl.hands[pl.activeHandIndex]
  if (!hand || hand.status !== 'active') {
    throw new Error('No active hand available.')
  }

  let deck = [...state.deck]
  const nextPlayers = { ...state.players }
  let nextTxs = [...state.transactions]
  let logMsg = ''

  if (action === 'hit') {
    const drawn = drawCard(deck, state.rules.deckCount)
    deck = drawn.nextDeck
    const cards = [...hand.cards, drawn.card]
    const ev = evaluateBlackjackHand(cards, pl.hands.length > 1)
    const nextStatus: HandStatus = ev.isBust ? 'busted' : ev.total === 21 ? 'stood' : 'active'
    const hands = pl.hands.map((h, i) =>
      i === pl.activeHandIndex ? { ...h, cards, status: nextStatus } : h,
    )
    nextPlayers[userId] = { ...pl, hands }
    logMsg = ev.isBust
      ? `${playerName} hit and busted (${ev.total})!`
      : `${playerName} hit (${ev.total}).`

    const nextState: BlackjackGameState = {
      ...state,
      deck,
      players: nextPlayers,
      moveCount: state.moveCount + 1,
      logs: [logMsg, ...state.logs].slice(0, 30),
    }
    return nextStatus === 'active' ? nextState : advanceTurnOrSettle(nextState)
  }

  if (action === 'stand') {
    const hands = pl.hands.map((h, i) =>
      i === pl.activeHandIndex ? { ...h, status: 'stood' as const } : h,
    )
    nextPlayers[userId] = { ...pl, hands }
    logMsg = `${playerName} stood.`
    return advanceTurnOrSettle({
      ...state,
      players: nextPlayers,
      moveCount: state.moveCount + 1,
      logs: [logMsg, ...state.logs].slice(0, 30),
    })
  }

  if (action === 'double') {
    if (!canDoubleHand(pl, hand)) {
      throw new Error('Double Down is not available for this hand.')
    }
    const extraBet = hand.bet
    const nextBalance = pl.balance - extraBet
    const drawn = drawCard(deck, state.rules.deckCount)
    deck = drawn.nextDeck
    const cards = [...hand.cards, drawn.card]
    const ev = evaluateBlackjackHand(cards, pl.hands.length > 1)
    const nextStatus: HandStatus = ev.isBust ? 'busted' : 'doubled'
    const hands = pl.hands.map((h, i) =>
      i === pl.activeHandIndex ? { ...h, cards, bet: hand.bet * 2, status: nextStatus } : h,
    )
    nextPlayers[userId] = { ...pl, balance: nextBalance, hands }
    nextTxs = recordTx(
      nextTxs,
      userId,
      'double',
      -extraBet,
      nextBalance,
      `${playerName} doubled down (+${extraBet} coins)`,
      state.roundNumber,
    )
    logMsg = `${playerName} doubled down (${ev.total}${ev.isBust ? ' - Bust!' : ''}).`
    return advanceTurnOrSettle({
      ...state,
      deck,
      players: nextPlayers,
      transactions: nextTxs,
      moveCount: state.moveCount + 1,
      logs: [logMsg, ...state.logs].slice(0, 30),
    })
  }

  if (action === 'split') {
    if (!canSplitHand(pl, hand)) {
      throw new Error('Split is not available for this hand.')
    }
    const extraBet = hand.bet
    const nextBalance = pl.balance - extraBet
    const isAces = hand.cards[0].rank === 'A' && hand.cards[1].rank === 'A'
    const d1 = drawCard(deck, state.rules.deckCount)
    deck = d1.nextDeck
    const d2 = drawCard(deck, state.rules.deckCount)
    deck = d2.nextDeck

    const h1: BlackjackHand = {
      id: `${hand.id}-a`,
      cards: [hand.cards[0], d1.card],
      bet: hand.bet,
      status: isAces ? 'stood' : 'active',
      outcome: null,
      payout: 0,
      fromSplitAces: isAces,
    }
    const h2: BlackjackHand = {
      id: `${hand.id}-b`,
      cards: [hand.cards[1], d2.card],
      bet: hand.bet,
      status: isAces ? 'stood' : 'active',
      outcome: null,
      payout: 0,
      fromSplitAces: isAces,
    }
    const hands = [
      ...pl.hands.slice(0, pl.activeHandIndex),
      h1,
      h2,
      ...pl.hands.slice(pl.activeHandIndex + 1),
    ]
    nextPlayers[userId] = { ...pl, balance: nextBalance, hands }
    nextTxs = recordTx(
      nextTxs,
      userId,
      'split',
      -extraBet,
      nextBalance,
      `${playerName} split hand (+${extraBet} coins)`,
      state.roundNumber,
    )
    logMsg = `${playerName} split their hand.`
    const nextState: BlackjackGameState = {
      ...state,
      deck,
      players: nextPlayers,
      transactions: nextTxs,
      moveCount: state.moveCount + 1,
      logs: [logMsg, ...state.logs].slice(0, 30),
    }
    return isAces ? advanceTurnOrSettle(nextState) : nextState
  }

  throw new Error('Unsupported Blackjack action.')
}

export function startNextBlackjackRound(state: BlackjackGameState): BlackjackGameState {
  if (state.phase !== 'round_finished') {
    throw new Error('Cannot start next round before current round finishes.')
  }
  const nextPlayers: Record<string, BlackjackPlayerState> = {}
  for (const uid of state.playerOrder) {
    const pl = state.players[uid]
    if (!pl) continue
    nextPlayers[uid] = {
      ...pl,
      currentBet: 0,
      insuranceBet: 0,
      insuranceDecided: false,
      insurancePayout: 0,
      hands: [],
      activeHandIndex: 0,
    }
  }
  const deck = state.deck.length < 20 ? createShuffledShoe(state.rules.deckCount) : state.deck
  return {
    ...state,
    phase: 'betting',
    roundNumber: state.roundNumber + 1,
    deck,
    dealerCards: [],
    dealerHoleHidden: true,
    turnIndex: 0,
    players: nextPlayers,
    logs: [`Round ${state.roundNumber + 1} started — place your bets!`, ...state.logs].slice(0, 30),
  }
}

export function finishBlackjackMatch(state: BlackjackGameState): BlackjackGameState {
  const rankings = [...state.playerOrder].sort((a, b) => {
    const balDiff = (state.players[b]?.balance ?? 0) - (state.players[a]?.balance ?? 0)
    if (balDiff !== 0) return balDiff
    return (state.players[b]?.wins ?? 0) - (state.players[a]?.wins ?? 0)
  })
  return {
    ...state,
    phase: 'finished',
    dealerHoleHidden: false,
    winnerId: rankings[0] ?? null,
    rankings,
    logs: ['Blackjack match finished and results saved.', ...state.logs].slice(0, 30),
  }
}

/**
 * Security: Never send the remaining shoe (`deck`) or the dealer's hidden hole card to clients.
 */
export function sanitizeBlackjackStateForClient(state: BlackjackGameState): BlackjackGameState {
  const dealerCards: PlayingCard[] =
    state.dealerHoleHidden && state.dealerCards.length >= 2
      ? [
          state.dealerCards[0],
          { suit: 'spades', rank: 'HIDDEN', hidden: true },
          ...state.dealerCards.slice(2),
        ]
      : state.dealerCards

  return {
    ...state,
    deck: [],
    dealerCards,
  }
}
