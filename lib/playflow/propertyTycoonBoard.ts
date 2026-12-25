export type TycoonColorGroup =
  | 'brown'
  | 'light_blue'
  | 'pink'
  | 'orange'
  | 'red'
  | 'yellow'
  | 'green'
  | 'dark_blue'

export type TycoonSpaceType =
  | 'go'
  | 'property'
  | 'railroad'
  | 'utility'
  | 'chance'
  | 'community_chest'
  | 'tax'
  | 'jail'
  | 'free_parking'
  | 'go_to_jail'

export type TycoonTokenId =
  | 'crown'
  | 'rocket'
  | 'car'
  | 'ship'
  | 'gem'
  | 'hat'
  | 'compass'
  | 'trophy'

export const TYCOON_TOKENS: Array<{ id: TycoonTokenId; label: string; symbol: string; color: string }> = [
  { id: 'crown', label: 'Crown', symbol: '♛', color: '#2563EB' },
  { id: 'rocket', label: 'Rocket', symbol: '▲', color: '#DC2626' },
  { id: 'car', label: 'Roadster', symbol: '◆', color: '#D97706' },
  { id: 'ship', label: 'Cruiser', symbol: '⚓', color: '#059669' },
  { id: 'gem', label: 'Diamond', symbol: '❖', color: '#7C3AED' },
  { id: 'hat', label: 'Top Hat', symbol: '🎩', color: '#0F172A' },
  { id: 'compass', label: 'Compass', symbol: '✦', color: '#0891B2' },
  { id: 'trophy', label: 'Trophy', symbol: '★', color: '#DB2777' },
]

export const GROUP_COLORS: Record<TycoonColorGroup, { hex: string; label: string }> = {
  brown: { hex: '#78350F', label: 'Brown' },
  light_blue: { hex: '#38BDF8', label: 'Sky Blue' },
  pink: { hex: '#EC4899', label: 'Magenta' },
  orange: { hex: '#F97316', label: 'Orange' },
  red: { hex: '#EF4444', label: 'Red' },
  yellow: { hex: '#EAB308', label: 'Yellow' },
  green: { hex: '#16A34A', label: 'Green' },
  dark_blue: { hex: '#1D4ED8', label: 'Royal Blue' },
}

export interface TycoonBoardSpace {
  index: number
  type: TycoonSpaceType
  name: string
  group?: TycoonColorGroup
  price?: number
  mortgageValue?: number
  houseCost?: number
  rents?: [number, number, number, number, number, number] // base, 1h, 2h, 3h, 4h, hotel
  taxAmount?: number
}

export const TYCOON_BOARD_SPACES: TycoonBoardSpace[] = [
  { index: 0, type: 'go', name: 'GO' },
  {
    index: 1,
    type: 'property',
    name: 'Old Creek Lane',
    group: 'brown',
    price: 60,
    mortgageValue: 30,
    houseCost: 50,
    rents: [2, 10, 30, 90, 160, 250],
  },
  { index: 2, type: 'community_chest', name: 'Community Vault' },
  {
    index: 3,
    type: 'property',
    name: 'Baltic Harbor',
    group: 'brown',
    price: 60,
    mortgageValue: 30,
    houseCost: 50,
    rents: [4, 20, 60, 180, 320, 450],
  },
  { index: 4, type: 'tax', name: 'Income Tax', taxAmount: 200 },
  { index: 5, type: 'railroad', name: 'North Central Rail', price: 200, mortgageValue: 100 },
  {
    index: 6,
    type: 'property',
    name: 'Oriental Quay',
    group: 'light_blue',
    price: 100,
    mortgageValue: 50,
    houseCost: 50,
    rents: [6, 30, 90, 270, 400, 550],
  },
  { index: 7, type: 'chance', name: 'Fortune Card' },
  {
    index: 8,
    type: 'property',
    name: 'Vermont Row',
    group: 'light_blue',
    price: 100,
    mortgageValue: 50,
    houseCost: 50,
    rents: [6, 30, 90, 270, 400, 550],
  },
  {
    index: 9,
    type: 'property',
    name: 'Connecticut Walk',
    group: 'light_blue',
    price: 120,
    mortgageValue: 60,
    houseCost: 50,
    rents: [8, 40, 100, 300, 450, 600],
  },
  { index: 10, type: 'jail', name: 'Jail / Just Visiting' },
  {
    index: 11,
    type: 'property',
    name: 'St. Charles Plaza',
    group: 'pink',
    price: 140,
    mortgageValue: 70,
    houseCost: 100,
    rents: [10, 50, 150, 450, 625, 750],
  },
  { index: 12, type: 'utility', name: 'Metro Power Grid', price: 150, mortgageValue: 75 },
  {
    index: 13,
    type: 'property',
    name: 'States Boulevard',
    group: 'pink',
    price: 140,
    mortgageValue: 70,
    houseCost: 100,
    rents: [10, 50, 150, 450, 625, 750],
  },
  {
    index: 14,
    type: 'property',
    name: 'Virginia Terrace',
    group: 'pink',
    price: 160,
    mortgageValue: 80,
    houseCost: 100,
    rents: [12, 60, 180, 500, 700, 900],
  },
  { index: 15, type: 'railroad', name: 'Westbound Express', price: 200, mortgageValue: 100 },
  {
    index: 16,
    type: 'property',
    name: 'St. James Court',
    group: 'orange',
    price: 180,
    mortgageValue: 90,
    houseCost: 100,
    rents: [14, 70, 200, 550, 750, 950],
  },
  { index: 17, type: 'community_chest', name: 'Community Vault' },
  {
    index: 18,
    type: 'property',
    name: 'Tennessee Heights',
    group: 'orange',
    price: 180,
    mortgageValue: 90,
    houseCost: 100,
    rents: [14, 70, 200, 550, 750, 950],
  },
  {
    index: 19,
    type: 'property',
    name: 'New York Avenue',
    group: 'orange',
    price: 200,
    mortgageValue: 100,
    houseCost: 100,
    rents: [16, 80, 220, 600, 800, 1000],
  },
  { index: 20, type: 'free_parking', name: 'Free Parking' },
  {
    index: 21,
    type: 'property',
    name: 'Kentucky Commons',
    group: 'red',
    price: 220,
    mortgageValue: 110,
    houseCost: 150,
    rents: [18, 90, 250, 700, 875, 1050],
  },
  { index: 22, type: 'chance', name: 'Fortune Card' },
  {
    index: 23,
    type: 'property',
    name: 'Indiana Crossing',
    group: 'red',
    price: 220,
    mortgageValue: 110,
    houseCost: 150,
    rents: [18, 90, 250, 700, 875, 1050],
  },
  {
    index: 24,
    type: 'property',
    name: 'Illinois Promenade',
    group: 'red',
    price: 240,
    mortgageValue: 120,
    houseCost: 150,
    rents: [20, 100, 300, 750, 925, 1100],
  },
  { index: 25, type: 'railroad', name: 'Summit Line Rail', price: 200, mortgageValue: 100 },
  {
    index: 26,
    type: 'property',
    name: 'Atlantic Pier',
    group: 'yellow',
    price: 260,
    mortgageValue: 130,
    houseCost: 150,
    rents: [22, 110, 330, 800, 975, 1150],
  },
  {
    index: 27,
    type: 'property',
    name: 'Ventnor Gardens',
    group: 'yellow',
    price: 260,
    mortgageValue: 130,
    houseCost: 150,
    rents: [22, 110, 330, 800, 975, 1150],
  },
  { index: 28, type: 'utility', name: 'City Water Works', price: 150, mortgageValue: 75 },
  {
    index: 29,
    type: 'property',
    name: 'Marvin Square',
    group: 'yellow',
    price: 280,
    mortgageValue: 140,
    houseCost: 150,
    rents: [24, 120, 360, 850, 1025, 1200],
  },
  { index: 30, type: 'go_to_jail', name: 'Go To Jail' },
  {
    index: 31,
    type: 'property',
    name: 'Pacific Ridge',
    group: 'green',
    price: 300,
    mortgageValue: 150,
    houseCost: 200,
    rents: [26, 130, 390, 900, 1100, 1275],
  },
  {
    index: 32,
    type: 'property',
    name: 'Carolina Estates',
    group: 'green',
    price: 300,
    mortgageValue: 150,
    houseCost: 200,
    rents: [26, 130, 390, 900, 1100, 1275],
  },
  { index: 33, type: 'community_chest', name: 'Community Vault' },
  {
    index: 34,
    type: 'property',
    name: 'Pennsylvania Mile',
    group: 'green',
    price: 320,
    mortgageValue: 160,
    houseCost: 200,
    rents: [28, 150, 450, 1000, 1200, 1400],
  },
  { index: 35, type: 'railroad', name: 'Grand Harbor Rail', price: 200, mortgageValue: 100 },
  { index: 36, type: 'chance', name: 'Fortune Card' },
  {
    index: 37,
    type: 'property',
    name: 'Parkview Overlook',
    group: 'dark_blue',
    price: 350,
    mortgageValue: 175,
    houseCost: 200,
    rents: [35, 175, 500, 1100, 1300, 1500],
  },
  { index: 38, type: 'tax', name: 'Luxury Tax', taxAmount: 100 },
  {
    index: 39,
    type: 'property',
    name: 'Grand Boardwalk',
    group: 'dark_blue',
    price: 400,
    mortgageValue: 200,
    houseCost: 200,
    rents: [50, 200, 600, 1400, 1700, 2000],
  },
]

export const COLOR_GROUP_SPACES: Record<TycoonColorGroup, number[]> = {
  brown: [1, 3],
  light_blue: [6, 8, 9],
  pink: [11, 13, 14],
  orange: [16, 18, 19],
  red: [21, 23, 24],
  yellow: [26, 27, 29],
  green: [31, 32, 34],
  dark_blue: [37, 39],
}

export const RAILROAD_SPACES = [5, 15, 25, 35]
export const UTILITY_SPACES = [12, 28]

export type TycoonCardEffect =
  | { kind: 'advance_to'; target: number; collectGo: boolean }
  | { kind: 'advance_nearest'; spaceType: 'railroad' | 'utility' }
  | { kind: 'move_relative'; delta: number }
  | { kind: 'collect_bank'; amount: number }
  | { kind: 'pay_bank'; amount: number }
  | { kind: 'collect_each_player'; amount: number }
  | { kind: 'pay_each_player'; amount: number }
  | { kind: 'go_to_jail' }
  | { kind: 'jail_free' }
  | { kind: 'repairs'; perHouse: number; perHotel: number }

export interface TycoonCard {
  id: string
  deck: 'chance' | 'community_chest'
  title: string
  description: string
  effect: TycoonCardEffect
}

export const CHANCE_CARDS: TycoonCard[] = [
  { id: 'ch-1', deck: 'chance', title: 'Express to GO', description: 'Advance directly to GO. Collect $200.', effect: { kind: 'advance_to', target: 0, collectGo: true } },
  { id: 'ch-2', deck: 'chance', title: 'Illinois Promenade', description: 'Advance to Illinois Promenade. If you pass GO, collect $200.', effect: { kind: 'advance_to', target: 24, collectGo: true } },
  { id: 'ch-3', deck: 'chance', title: 'St. Charles Plaza', description: 'Advance to St. Charles Plaza. If you pass GO, collect $200.', effect: { kind: 'advance_to', target: 11, collectGo: true } },
  { id: 'ch-4', deck: 'chance', title: 'Nearest Utility', description: 'Advance to the nearest Utility. If unowned, you may buy it; if owned, pay 10× dice roll.', effect: { kind: 'advance_nearest', spaceType: 'utility' } },
  { id: 'ch-5', deck: 'chance', title: 'Nearest Railroad', description: 'Advance to the nearest Railroad. Pay double rent if owned.', effect: { kind: 'advance_nearest', spaceType: 'railroad' } },
  { id: 'ch-6', deck: 'chance', title: 'Nearest Railroad Express', description: 'Advance to the nearest Railroad. Pay double rent if owned.', effect: { kind: 'advance_nearest', spaceType: 'railroad' } },
  { id: 'ch-7', deck: 'chance', title: 'Bank Dividend', description: 'Bank pays you a dividend of $50.', effect: { kind: 'collect_bank', amount: 50 } },
  { id: 'ch-8', deck: 'chance', title: 'Get Out of Jail Free', description: 'Keep this card until needed or trade it with another player.', effect: { kind: 'jail_free' } },
  { id: 'ch-9', deck: 'chance', title: 'Detour Back', description: 'Move back 3 spaces.', effect: { kind: 'move_relative', delta: -3 } },
  { id: 'ch-10', deck: 'chance', title: 'Go To Jail', description: 'Go directly to Jail. Do not pass GO, do not collect $200.', effect: { kind: 'go_to_jail' } },
  { id: 'ch-11', deck: 'chance', title: 'General Repairs', description: 'Make general repairs on all your properties: pay $25 per house and $100 per hotel.', effect: { kind: 'repairs', perHouse: 25, perHotel: 100 } },
  { id: 'ch-12', deck: 'chance', title: 'Speeding Fine', description: 'Pay a speeding fine of $15.', effect: { kind: 'pay_bank', amount: 15 } },
  { id: 'ch-13', deck: 'chance', title: 'North Central Rail', description: 'Take a trip to North Central Rail. If you pass GO, collect $200.', effect: { kind: 'advance_to', target: 5, collectGo: true } },
  { id: 'ch-14', deck: 'chance', title: 'Grand Boardwalk', description: 'Advance to Grand Boardwalk.', effect: { kind: 'advance_to', target: 39, collectGo: true } },
  { id: 'ch-15', deck: 'chance', title: 'Board Chairman', description: 'You have been elected Board Chairman. Pay each active player $50.', effect: { kind: 'pay_each_player', amount: 50 } },
  { id: 'ch-16', deck: 'chance', title: 'Building Loan Matures', description: 'Your building loan matures. Collect $150.', effect: { kind: 'collect_bank', amount: 150 } },
]

export const COMMUNITY_CHEST_CARDS: TycoonCard[] = [
  { id: 'cc-1', deck: 'community_chest', title: 'Advance to GO', description: 'Advance to GO and collect $200.', effect: { kind: 'advance_to', target: 0, collectGo: true } },
  { id: 'cc-2', deck: 'community_chest', title: 'Bank Error in Your Favor', description: 'Collect $200 from the bank.', effect: { kind: 'collect_bank', amount: 200 } },
  { id: 'cc-3', deck: 'community_chest', title: 'Doctor’s Fee', description: 'Pay $50 to the bank.', effect: { kind: 'pay_bank', amount: 50 } },
  { id: 'cc-4', deck: 'community_chest', title: 'Stock Sale', description: 'From sale of stock you get $50.', effect: { kind: 'collect_bank', amount: 50 } },
  { id: 'cc-5', deck: 'community_chest', title: 'Get Out of Jail Free', description: 'Keep this card until needed or trade it with another player.', effect: { kind: 'jail_free' } },
  { id: 'cc-6', deck: 'community_chest', title: 'Go To Jail', description: 'Go directly to Jail. Do not pass GO, do not collect $200.', effect: { kind: 'go_to_jail' } },
  { id: 'cc-7', deck: 'community_chest', title: 'Holiday Fund Matures', description: 'Receive $100 from your holiday fund.', effect: { kind: 'collect_bank', amount: 100 } },
  { id: 'cc-8', deck: 'community_chest', title: 'Income Tax Refund', description: 'Collect a tax refund of $20.', effect: { kind: 'collect_bank', amount: 20 } },
  { id: 'cc-9', deck: 'community_chest', title: 'It Is Your Birthday', description: 'Collect $10 from every active player.', effect: { kind: 'collect_each_player', amount: 10 } },
  { id: 'cc-10', deck: 'community_chest', title: 'Life Insurance Matures', description: 'Collect $100.', effect: { kind: 'collect_bank', amount: 100 } },
  { id: 'cc-11', deck: 'community_chest', title: 'Hospital Fees', description: 'Pay hospital fees of $100.', effect: { kind: 'pay_bank', amount: 100 } },
  { id: 'cc-12', deck: 'community_chest', title: 'School Fees', description: 'Pay school fees of $50.', effect: { kind: 'pay_bank', amount: 50 } },
  { id: 'cc-13', deck: 'community_chest', title: 'Consultancy Fee', description: 'Receive $25 consultancy fee.', effect: { kind: 'collect_bank', amount: 25 } },
  { id: 'cc-14', deck: 'community_chest', title: 'Street Repairs', description: 'You are assessed for street repairs: $40 per house, $115 per hotel.', effect: { kind: 'repairs', perHouse: 40, perHotel: 115 } },
  { id: 'cc-15', deck: 'community_chest', title: 'Design Award', description: 'You won second prize in a city design contest. Collect $10.', effect: { kind: 'collect_bank', amount: 10 } },
  { id: 'cc-16', deck: 'community_chest', title: 'Trust Fund Payout', description: 'You inherit $100.', effect: { kind: 'collect_bank', amount: 100 } },
]
