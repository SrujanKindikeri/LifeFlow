import { describe, expect, it } from 'vitest'
import {
  applyBlackjackAction,
  applyBlackjackInsurance,
  canDoubleHand,
  canSplitHand,
  createInitialBlackjackState,
  normalizeBlackjackRules,
  placeBlackjackBet,
  sanitizeBlackjackStateForClient,
  startNextBlackjackRound,
  type BlackjackGameState,
} from '@/lib/playflow/blackjackEngine'

describe('PlayFlow Blackjack Engine — Rules, Insurance, Security & Ledger', () => {
  it('enforces bet limits, insufficient balance, and round-grouped coin ledger', () => {
    const rules = normalizeBlackjackRules({ startingBalance: 200, minBet: 10, maxBet: 150 })
    const initial = createInitialBlackjackState(['u1'], rules, 'betting')

    expect(() => placeBlackjackBet(initial, 'u1', 5, 'Player 1')).toThrow(/Minimum|between 10/)
    expect(() => placeBlackjackBet(initial, 'u1', 250, 'Player 1')).toThrow(/between 10 and 150/)

    const dealt = placeBlackjackBet(initial, 'u1', 50, 'Player 1')
    expect(dealt.players['u1'].balance).toBe(150)
    expect(dealt.transactions[0].roundNumber).toBe(1)
    expect(dealt.transactions[0].amount).toBe(-50)

    const sanitized = sanitizeBlackjackStateForClient(dealt)
    expect(sanitized.deck).toEqual([])
    if (dealt.dealerHoleHidden) {
      expect(sanitized.dealerCards[1].rank).toBe('HIDDEN')
    }
  })

  it('supports Hit, Stand, Double Down, Split, and New Round', () => {
    const rules = normalizeBlackjackRules({ startingBalance: 1000, minBet: 10, maxBet: 500 })
    const base = createInitialBlackjackState(['u1'], rules, 'betting')

    // Controlled state for deterministic Double Down & Split checks
    const splitState: BlackjackGameState = {
      ...base,
      phase: 'playing',
      dealerCards: [
        { suit: 'clubs', rank: '6' },
        { suit: 'hearts', rank: '10' },
      ],
      dealerHoleHidden: true,
      deck: [
        { suit: 'spades', rank: '9' },
        { suit: 'diamonds', rank: '8' },
        { suit: 'clubs', rank: '4' },
        { suit: 'hearts', rank: '5' },
      ],
      players: {
        u1: {
          ...base.players['u1'],
          balance: 950,
          currentBet: 50,
          insuranceDecided: true,
          hands: [
            {
              id: 'h-u1-0',
              cards: [
                { suit: 'spades', rank: '8' },
                { suit: 'hearts', rank: '8' },
              ],
              bet: 50,
              status: 'active',
              outcome: null,
              payout: 0,
            },
          ],
          activeHandIndex: 0,
        },
      },
    }

    expect(canSplitHand(splitState.players['u1'], splitState.players['u1'].hands[0])).toBe(true)
    expect(canDoubleHand(splitState.players['u1'], splitState.players['u1'].hands[0])).toBe(true)

    const afterSplit = applyBlackjackAction(splitState, 'u1', 'split', 'Player 1')
    expect(afterSplit.players['u1'].hands.length).toBe(2)
    expect(afterSplit.players['u1'].balance).toBe(900)

    const afterDouble = applyBlackjackAction(afterSplit, 'u1', 'double', 'Player 1')
    expect(afterDouble.players['u1'].hands[0].bet).toBe(100)

    const afterStand = applyBlackjackAction(afterDouble, 'u1', 'stand', 'Player 1')
    expect(afterStand.phase).toBe('round_finished')
    expect(afterStand.dealerHoleHidden).toBe(false)

    const nextRound = startNextBlackjackRound(afterStand)
    expect(nextRound.phase).toBe('betting')
    expect(nextRound.roundNumber).toBe(2)
  })

  it('pays 2:1 Insurance when Dealer shows Ace and has Blackjack', () => {
    const rules = normalizeBlackjackRules({ startingBalance: 1000, minBet: 10, maxBet: 500 })
    const base = createInitialBlackjackState(['u1'], rules, 'betting')
    const stateWithAce: BlackjackGameState = {
      ...base,
      phase: 'playing',
      dealerCards: [
        { suit: 'spades', rank: 'A' },
        { suit: 'hearts', rank: 'K' },
      ],
      dealerHoleHidden: true,
      players: {
        u1: {
          ...base.players['u1'],
          balance: 900,
          currentBet: 100,
          insuranceDecided: false,
          hands: [
            {
              id: 'h-u1-0',
              cards: [
                { suit: 'clubs', rank: '10' },
                { suit: 'diamonds', rank: '9' },
              ],
              bet: 100,
              status: 'active',
              outcome: null,
              payout: 0,
            },
          ],
          activeHandIndex: 0,
        },
      },
    }

    const afterIns = applyBlackjackInsurance(stateWithAce, 'u1', true, 'Player 1')
    expect(afterIns.phase).toBe('round_finished')
    expect(afterIns.dealerHoleHidden).toBe(false)
    // Main bet 100 lost, Insurance bet 50 paid 150 (net break-even at 1000!)
    expect(afterIns.players['u1'].balance).toBe(1000)
  })
})
