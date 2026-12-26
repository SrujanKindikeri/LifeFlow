import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { Spade } from 'lucide-react'
import {
  PLAYFLOW_GAMES,
  PLAYFLOW_LAUNCHER_GAMES,
  PLAYFLOW_SIDEBAR_GAMES,
  PLAYFLOW_GAME_TITLES,
  getPlayFlowGameByType,
  validatePlayFlowRegistry,
} from '@/lib/playflow/games'
import {
  createInitialBlackjackState,
  normalizeBlackjackRules,
  placeBlackjackBet,
} from '@/lib/playflow/blackjackEngine'

describe('PlayFlow unified game registry & Blackjack integration', () => {
  it('registers all 6 games in exact Play Games dropdown order with Blackjack sixth', () => {
    expect(PLAYFLOW_LAUNCHER_GAMES.map((g) => g.label)).toEqual([
      'Chess Arena',
      'Snakes & Ladders',
      'Ludo Party',
      'X & O',
      'Property Tycoon',
      'Blackjack',
    ])

    const blackjack = PLAYFLOW_LAUNCHER_GAMES[5]
    expect(blackjack.id).toBe('blackjack')
    expect(blackjack.href).toBe('/playflow/blackjack')
    expect(blackjack.icon).toBe(Spade)
    expect(blackjack.available).toBe(true)
    expect(blackjack.supportedModes).toContain('solo')
    expect(blackjack.supportedModes).toContain('friends')
    expect(blackjack.supportedModes).toContain('spectator')
  })

  it('orders sidebar games with Blackjack after Snakes & Ladders and populates header titles', () => {
    expect(PLAYFLOW_SIDEBAR_GAMES.map((g) => g.label)).toEqual([
      'Ludo Party',
      'Chess Arena',
      'X & O',
      'Property Tycoon',
      'Snakes & Ladders',
      'Blackjack',
    ])
    expect(PLAYFLOW_GAME_TITLES['/playflow/blackjack']).toBe('Blackjack')
    expect(PLAYFLOW_GAME_TITLES['/playflow/snakes']).toBe('Snakes & Ladders')
    expect(getPlayFlowGameByType('blackjack')?.href).toBe('/playflow/blackjack')
  })

  it('resolves every registered game route to an implemented Next.js page on disk', () => {
    const root = process.cwd()
    for (const game of PLAYFLOW_GAMES) {
      const rel = game.href.replace(/^\/+/, '')
      const pageFile = path.join(root, 'app', rel, 'page.tsx')
      expect(fs.existsSync(pageFile)).toBe(true)
    }
  })

  it('throws clear errors when registry is missing Blackjack or has duplicate IDs', () => {
    expect(() => validatePlayFlowRegistry(PLAYFLOW_GAMES)).not.toThrow()
    expect(() =>
      validatePlayFlowRegistry(PLAYFLOW_GAMES.filter((g) => g.id !== 'blackjack')),
    ).toThrow(/Missing required PlayFlow game registration: "blackjack"/)
    expect(() =>
      validatePlayFlowRegistry([...PLAYFLOW_GAMES, PLAYFLOW_GAMES[0]]),
    ).toThrow(/Duplicate game ID registered/)
  })

  it('verifies Home and Sidebar source files consume the central registry without 5-button duplication', () => {
    const root = process.cwd()
    const homeSource = fs.readFileSync(path.join(root, 'app', 'playflow', 'home', 'page.tsx'), 'utf8')
    const sidebarSource = fs.readFileSync(
      path.join(root, 'components', 'playflow', 'PlayFlowSidebar.tsx'),
      'utf8',
    )

    expect(homeSource).toContain('PLAYFLOW_LAUNCHER_GAMES')
    expect(homeSource).not.toContain('Play Ludo Party')
    expect(homeSource).not.toContain('Play Chess Arena')
    expect(sidebarSource).toContain('PLAYFLOW_SIDEBAR_GAMES')
  })

  it('runs Blackjack engine solo betting and deal flow cleanly', () => {
    const rules = normalizeBlackjackRules({ startingBalance: 1000, minBet: 10, maxBet: 500 })
    const initial = createInitialBlackjackState(['u1'], rules, 'betting')
    const afterDeal = placeBlackjackBet(initial, 'u1', 50, 'Player 1')
    expect(afterDeal.players['u1'].currentBet).toBe(50)
    expect(afterDeal.dealerCards.length).toBe(2)
    expect(afterDeal.players['u1'].hands[0].cards.length).toBe(2)
  })
})
