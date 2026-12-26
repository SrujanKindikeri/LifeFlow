import type { LucideIcon } from 'lucide-react'
import { Crown, Dices, Grid3X3, Landmark, Spade, TrendingUp } from 'lucide-react'

export type PlayFlowGameId =
  | 'chess'
  | 'snakes_ladders'
  | 'ludo'
  | 'tictactoe'
  | 'property_tycoon'
  | 'blackjack'

export type PlayFlowGameMode = 'solo' | 'friends' | 'quick_match' | 'spectator'

export interface PlayFlowGameDefinition {
  id: PlayFlowGameId
  href: string
  label: string
  description: string
  icon: LucideIcon
  available: boolean
  supportedModes: readonly PlayFlowGameMode[]
  showInLauncher: boolean
  showInSidebar: boolean
}

/**
 * Canonical PlayFlow game registry shared across Home launcher, Sidebar,
 * Header titles, Game Rooms, and Match History filters.
 */
export const PLAYFLOW_GAMES: readonly PlayFlowGameDefinition[] = [
  {
    id: 'chess',
    href: '/playflow/chess',
    label: 'Chess Arena',
    description: 'Bullet, Blitz, and Rapid chess with live clocks, ELO ratings, and AI opponents.',
    icon: Crown,
    available: true,
    supportedModes: ['solo', 'friends', 'quick_match', 'spectator'],
    showInLauncher: true,
    showInSidebar: true,
  },
  {
    id: 'snakes_ladders',
    href: '/playflow/snakes',
    label: 'Snakes & Ladders',
    description: 'Dynamic 10×10 boards with fresh snake and ladder layouts in every match.',
    icon: TrendingUp,
    available: true,
    supportedModes: ['solo', 'friends', 'quick_match', 'spectator'],
    showInLauncher: true,
    showInSidebar: true,
  },
  {
    id: 'ludo',
    href: '/playflow/ludo',
    label: 'Ludo Party',
    description: 'Classic 4-color strategy board game with private friend rooms, quick match, and Solo AI.',
    icon: Dices,
    available: true,
    supportedModes: ['solo', 'friends', 'quick_match', 'spectator'],
    showInLauncher: true,
    showInSidebar: true,
  },
  {
    id: 'tictactoe',
    href: '/playflow/xo',
    label: 'X & O',
    description: 'Fast 3×3 tactical duels against Minimax AI or friends in private rooms.',
    icon: Grid3X3,
    available: true,
    supportedModes: ['solo', 'friends', 'quick_match', 'spectator'],
    showInLauncher: true,
    showInSidebar: true,
  },
  {
    id: 'property_tycoon',
    href: '/playflow/tycoon',
    label: 'Property Tycoon',
    description: 'Full 40-space property trading, auctions, mortgages, houses, and multiplayer deals.',
    icon: Landmark,
    available: true,
    supportedModes: ['solo', 'friends', 'quick_match', 'spectator'],
    showInLauncher: true,
    showInSidebar: true,
  },
  {
    id: 'blackjack',
    href: '/playflow/blackjack',
    label: 'Blackjack',
    description: 'Classic 21 card table with virtual PlayFlow coins, splits, doubles, and live tables.',
    icon: Spade,
    available: true,
    supportedModes: ['solo', 'friends', 'spectator'],
    showInLauncher: true,
    showInSidebar: true,
  },
] as const

const REQUIRED_GAME_IDS: readonly PlayFlowGameId[] = [
  'chess',
  'snakes_ladders',
  'ludo',
  'tictactoe',
  'property_tycoon',
  'blackjack',
]

const SIDEBAR_ORDER: readonly PlayFlowGameId[] = [
  'ludo',
  'chess',
  'tictactoe',
  'property_tycoon',
  'snakes_ladders',
  'blackjack',
]

export function validatePlayFlowRegistry(
  games: readonly PlayFlowGameDefinition[] = PLAYFLOW_GAMES,
): void {
  const seenIds = new Set<string>()
  const seenRoutes = new Set<string>()

  for (const game of games) {
    if (seenIds.has(game.id)) {
      throw new Error(`[PlayFlow Registry] Duplicate game ID registered: "${game.id}"`)
    }
    seenIds.add(game.id)

    if (!game.href.startsWith('/playflow/')) {
      throw new Error(
        `[PlayFlow Registry] Invalid route "${game.href}" for game "${game.id}". Routes must start with "/playflow/".`,
      )
    }
    if (seenRoutes.has(game.href)) {
      throw new Error(`[PlayFlow Registry] Duplicate route registered: "${game.href}"`)
    }
    seenRoutes.add(game.href)

    if (!game.available) {
      throw new Error(
        `[PlayFlow Registry] Implemented game "${game.id}" (${game.label}) is marked unavailable.`,
      )
    }
  }

  for (const requiredId of REQUIRED_GAME_IDS) {
    if (!seenIds.has(requiredId)) {
      throw new Error(
        `[PlayFlow Registry] Missing required PlayFlow game registration: "${requiredId}"`,
      )
    }
  }
}

if (process.env.NODE_ENV !== 'production') {
  validatePlayFlowRegistry(PLAYFLOW_GAMES)
}

export const PLAYFLOW_GAME_BY_ID: Record<PlayFlowGameId, PlayFlowGameDefinition> =
  PLAYFLOW_GAMES.reduce(
    (acc, game) => {
      acc[game.id] = game
      return acc
    },
    {} as Record<PlayFlowGameId, PlayFlowGameDefinition>,
  )

export const PLAYFLOW_LAUNCHER_GAMES: readonly PlayFlowGameDefinition[] = PLAYFLOW_GAMES.filter(
  (game) => game.available && game.showInLauncher,
)

export const PLAYFLOW_SIDEBAR_GAMES: readonly PlayFlowGameDefinition[] = SIDEBAR_ORDER.map(
  (id) => PLAYFLOW_GAME_BY_ID[id],
).filter((game) => game.available && game.showInSidebar)

export const PLAYFLOW_GAME_TITLES: Record<string, string> = PLAYFLOW_GAMES.reduce(
  (acc, game) => {
    acc[game.href] = game.label
    return acc
  },
  {} as Record<string, string>,
)

export function getPlayFlowGameByType(gameType?: string | null): PlayFlowGameDefinition | null {
  if (!gameType) return null
  return PLAYFLOW_GAMES.find((g) => g.id === gameType) ?? null
}
