/**
 * OmniChess: Grand Wargame — Board Geometry, Presets & Deployment Engine
 * Supports 2, 3, 4, 5, 6, 8, 9, 10, and 12 player canonical arenas:
 *   - Rectangular & asymmetric 2P grids (up to 13×10 Tamerlane)
 *   - Tri-Rhombus Hexagon (3P), Standard Cross (4P), Pentagonal Star (5P), Octagonal Star (8P)
 *   - Polar Concentric Circular Rings (6P, 8P, 9P, 10P, 12P Super Circular)
 */

export const FACTION_DOCTRINES = Object.freeze({
  balanced: { id: 'balanced', name: 'Balanced Staff', startSpBonus: 1 },
  nomad: { id: 'nomad', name: 'Nomadic Horde', leaperDiscount: 1 },
  siege: { id: 'siege', name: 'Siege Engineering Corps', catapultRangeBonus: 1, entrenchCost: 1 },
  mercantile: { id: 'mercantile', name: 'Mercantile Empire', baggageIncome: 4, shopDiscount: 1 },
  zealot: { id: 'zealot', name: 'Zealot Vanguard', infantryIgnoreCutoff: true, forageBonusStep: true }
});

export function createSeededRng(seed) {
  let s = (Number(seed) || 1337) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ALLOWED_PLAYER_COUNTS = Object.freeze([2, 3, 4, 5, 6, 8, 9, 10, 12]);

export const FACTION_TEMPLATES = Object.freeze([
  { id: 0, name: 'Crimson Vanguard', short: 'RED', color: '#f87171', rim: '#ef4444', fill: '#450a0a', badge: '#fecaca' },
  { id: 1, name: 'Azure Crown', short: 'BLU', color: '#60a5fa', rim: '#3b82f6', fill: '#172554', badge: '#bfdbfe' },
  { id: 2, name: 'Emerald Phalanx', short: 'GRN', color: '#34d399', rim: '#10b981', fill: '#064e3b', badge: '#a7f3d0' },
  { id: 3, name: 'Amber Legion', short: 'AMB', color: '#fbbf24', rim: '#f59e0b', fill: '#451a03', badge: '#fde68a' },
  { id: 4, name: 'Violet Corsair', short: 'VIO', color: '#c084fc', rim: '#a855f7', fill: '#3b0764', badge: '#e9d5ff' },
  { id: 5, name: 'Cyan Nomad', short: 'CYN', color: '#22d3ee', rim: '#06b6d4', fill: '#083344', badge: '#a5f3fc' },
  { id: 6, name: 'Rose Templar', short: 'ROS', color: '#f472b6', rim: '#ec4899', fill: '#500724', badge: '#fbcfe8' },
  { id: 7, name: 'Ivory Marshal', short: 'IVR', color: '#e2e8f0', rim: '#cbd5e1', fill: '#1e293b', badge: '#f8fafc' },
  { id: 8, name: 'Ochre Bastion', short: 'OCH', color: '#fb923c', rim: '#ea580c', fill: '#431407', badge: '#fed7aa' },
  { id: 9, name: 'Lime Hussar', short: 'LIM', color: '#a3e635', rim: '#65a30d', fill: '#1a2e05', badge: '#d9f99d' },
  { id: 10, name: 'Solar Monarch', short: 'SOL', color: '#fde047', rim: '#eab308', fill: '#422006', badge: '#fef08a' },
  { id: 11, name: 'Teal Warden', short: 'TEL', color: '#2dd4bf', rim: '#0d9488', fill: '#042f2e', badge: '#99f6e4' }
]);

export const VARIANT_PRESETS = Object.freeze({
  classic: {
    id: 'classic',
    name: 'Classic Chess',
    description: 'Standard 8×8 rules with checkmate, castling, and en passant.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: true,
      enPassant: true,
      doublePawnStep: true
    }
  },
  shatranj: {
    id: 'shatranj',
    name: 'Shatranj (Ancient)',
    description: '8×8 historical chess with Ferz & Alfil, bare-king loss, and stalemate win.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: true,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: false,
      enPassant: false,
      doublePawnStep: false
    }
  },
  tamerlane: {
    id: 'tamerlane',
    name: 'Tamerlane Chess',
    description: '11×10 grid + protruding Citadels, Pickets, Giraffes, Camels, Prince heir & branch pawns.',
    playerCount: 2,
    boardId: 'tamerlane_13x10',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: true,
      logistics: true,
      castling: false,
      enPassant: false,
      doublePawnStep: false
    }
  },
  tri_hex: {
    id: 'tri_hex',
    name: '3-Player Hexagonal',
    description: 'Tri-rhombus 3-wing hexagonal chessboard (96 tiles) with ray-bending center seams.',
    playerCount: 3,
    boardId: 'hex_3p',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      shatranj: false,
      kingOfTheHill: true,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: true,
      citadels: false,
      logistics: true,
      terrain: false,
      fogOfWar: false,
      castling: true,
      enPassant: false,
      doublePawnStep: true
    }
  },
  four_player: {
    id: 'four_player',
    name: 'Four-Player Cross',
    description: 'Exact 14×14 four-arm battleground with Vassalage on elimination and Supply Lines.',
    playerCount: 4,
    boardId: 'cross_4p',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      shatranj: false,
      kingOfTheHill: true,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: true,
      citadels: false,
      logistics: true,
      terrain: true,
      fogOfWar: false,
      castling: true,
      enPassant: false,
      doublePawnStep: true
    }
  },
  pentagon_five: {
    id: 'pentagon_five',
    name: '5-Player Pentagonal Star',
    description: '5 symmetric 8×4 quadrilateral wings radiating around a central 5-way vertex.',
    playerCount: 5,
    boardId: 'pentagon_5p',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      shatranj: false,
      kingOfTheHill: true,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: true,
      citadels: false,
      logistics: true,
      terrain: false,
      fogOfWar: false,
      castling: true,
      enPassant: false,
      doublePawnStep: true
    }
  },
  circular_six: {
    id: 'circular_six',
    name: '6-Player Circular Ring',
    description: 'Concentric polar ring arena (4×48) with 6 armies orbiting a multi-colored central hub.',
    playerCount: 6,
    boardId: 'circular_6p',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      shatranj: false,
      kingOfTheHill: true,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: true,
      citadels: false,
      logistics: true,
      terrain: false,
      fogOfWar: false,
      castling: true,
      enPassant: false,
      doublePawnStep: true
    }
  },
  crazyhouse: {
    id: 'crazyhouse',
    name: 'Crazyhouse',
    description: 'Captured pieces join your reserve pocket and can drop back onto the board.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: true,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: true,
      enPassant: true,
      doublePawnStep: true
    }
  },
  atomic: {
    id: 'atomic',
    name: 'Atomic Chess',
    description: 'Every capture triggers a 3×3 blast destroying all non-pawn units in radius.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: true,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: true,
      enPassant: true,
      doublePawnStep: true
    }
  },
  wargame_8p: {
    id: 'wargame_8p',
    name: 'Full 8-Player Wargame',
    description: 'True 8-sector Octagonal Star Arena with Logistics, Vassalage, Siege & Fairy armies.',
    playerCount: 8,
    boardId: 'octagon_8p',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      shatranj: false,
      kingOfTheHill: true,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: true,
      citadels: false,
      logistics: true,
      terrain: true,
      fogOfWar: false,
      castling: false,
      enPassant: false,
      doublePawnStep: true
    }
  },
  super_circular_12: {
    id: 'super_circular_12',
    name: '12-Player Super Circular',
    description: 'Concentric 5×96 Super Circular ring arena for 12 armies.',
    playerCount: 12,
    boardId: 'circular_12p',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      shatranj: false,
      kingOfTheHill: true,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: true,
      citadels: false,
      logistics: true,
      terrain: false,
      fogOfWar: false,
      castling: false,
      enPassant: false,
      doublePawnStep: true
    }
  },
  shogi: {
    id: 'shogi',
    name: 'Shogi (Japanese 9×9)',
    description: '9×9 Japanese chess with drops (Nifu enforced), Generals, Lance, Knight, and last-3-rank promotion.',
    playerCount: 2,
    boardId: 'shogi_9x9',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: true,
      shogi: true,
      nifu: true,
      xiangqi: false,
      janggi: false,
      palace: false,
      flyingGeneral: false,
      riverBarrier: false,
      makruk: false,
      horde: false,
      racingKings: false,
      duckChess: false,
      fogClassic: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      terrain: false,
      fogOfWar: false,
      castling: false,
      enPassant: false,
      doublePawnStep: false
    }
  },
  xiangqi: {
    id: 'xiangqi',
    name: 'Xiangqi (Chinese 9×10)',
    description: '9×10 board with screen-jumping Cannons, Elephants, Palace Advisors, River & Flying General rule.',
    playerCount: 2,
    boardId: 'xiangqi_9x10',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      shogi: false,
      nifu: false,
      xiangqi: true,
      janggi: false,
      palace: true,
      flyingGeneral: true,
      riverBarrier: true,
      makruk: false,
      horde: false,
      racingKings: false,
      duckChess: false,
      fogClassic: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      terrain: false,
      fogOfWar: false,
      castling: false,
      enPassant: false,
      doublePawnStep: false
    }
  },
  janggi: {
    id: 'janggi',
    name: 'Janggi (Korean 9×10)',
    description: '9×10 Korean chess with Cannons, Palace diagonals, mobile Soldiers, and Flying General.',
    playerCount: 2,
    boardId: 'xiangqi_9x10',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      shogi: false,
      nifu: false,
      xiangqi: false,
      janggi: true,
      palace: true,
      flyingGeneral: true,
      riverBarrier: true,
      makruk: false,
      horde: false,
      racingKings: false,
      duckChess: false,
      fogClassic: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      terrain: false,
      fogOfWar: false,
      castling: false,
      enPassant: false,
      doublePawnStep: false
    }
  },
  capablanca: {
    id: 'capablanca',
    name: 'Capablanca Chess (10×8)',
    description: '10×8 board adding Archbishop (B+N) and Chancellor (R+N) with pawns on ranks 2 & 7.',
    playerCount: 2,
    boardId: 'capablanca_10x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: true,
      enPassant: true,
      doublePawnStep: true
    }
  },
  makruk: {
    id: 'makruk',
    name: 'Makruk (Thai Chess)',
    description: '8×8 Thai chess with Khon (Silver), Met (Ferz), pawns starting on ranks 3 & 6 promoting on ranks 6 & 3.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      makruk: true,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: false,
      enPassant: false,
      doublePawnStep: false
    }
  },
  chaturanga: {
    id: 'chaturanga',
    name: 'Chaturanga (Classical 8×8)',
    description: 'Ancient Indian 8×8 chess featuring Alfil War Elephants, Mantri Vizier, and single-step pawns.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      shatranj: false,
      makruk: false,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: false,
      enPassant: false,
      doublePawnStep: false
    }
  },
  horde: {
    id: 'horde',
    name: 'Horde Chess (36 Pawns)',
    description: 'Asymmetric 8×8 siege: 36 White Pawns battle a full standard Black army.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      horde: true,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: true,
      enPassant: true,
      doublePawnStep: true
    }
  },
  racing_kings: {
    id: 'racing_kings',
    name: 'Racing Kings',
    description: 'Both armies begin on ranks 1–2; checks are forbidden and the first King to reach rank 8 wins.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: true,
      kingCapture: false,
      racingKings: true,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: false,
      enPassant: false,
      doublePawnStep: false
    }
  },
  duck_chess: {
    id: 'duck_chess',
    name: 'Duck Chess',
    description: 'After every move, relocate the neutral impassable Duck blocker onto any empty square. King capture wins!',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      duckChess: true,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: true,
      enPassant: true,
      doublePawnStep: true
    }
  },
  fog_classic: {
    id: 'fog_classic',
    name: 'Fog of War (Chess.com 8×8)',
    description: 'Hidden enemy army: you only see occupied squares and legal destination squares; capture the King to win.',
    playerCount: 2,
    boardId: 'classic_8x8',
    deployment: 'standard',
    turnMode: 'round_robin',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      fogOfWar: true,
      fogClassic: true,
      kingOfTheHill: false,
      threeCheck: false,
      atomic: false,
      antichess: false,
      crazyhouse: false,
      vassalage: false,
      citadels: false,
      logistics: false,
      castling: true,
      enPassant: true,
      doublePawnStep: true
    }
  }
});

export const BOARD_CATALOG = Object.freeze([
  { id: 'classic_8x8', name: 'Classic 8×8', width: 8, height: 8, supportedPlayers: [2] },
  { id: 'grand_10x10', name: 'Grand 10×10', width: 10, height: 10, supportedPlayers: [2] },
  { id: 'tamerlane_13x10', name: 'Tamerlane 11×10 + Citadels', width: 13, height: 10, supportedPlayers: [2] },
  { id: 'grand_12x12', name: 'Grand Fortress 12×12', width: 12, height: 12, supportedPlayers: [2, 4] },
  { id: 'hex_3p', name: '3-Player Tri-Rhombus Hexagon', width: 24, height: 4, supportedPlayers: [3] },
  { id: 'cross_4p', name: '4-Player Standard Cross (14×14)', width: 14, height: 14, supportedPlayers: [4] },
  { id: 'pentagon_5p', name: '5-Player Pentagonal Sector Star', width: 40, height: 4, supportedPlayers: [5] },
  { id: 'circular_6p', name: '6-Player Circular Ring (4×48)', width: 48, height: 4, supportedPlayers: [6] },
  { id: 'octagon_8p', name: '8-Player Octagonal Star', width: 64, height: 4, supportedPlayers: [8] },
  { id: 'circular_8p', name: '8-Player Super Circular (5×64)', width: 64, height: 5, supportedPlayers: [8] },
  { id: 'circular_9p', name: '9-Player Super Circular (5×72)', width: 72, height: 5, supportedPlayers: [9] },
  { id: 'circular_10p', name: '10-Player Super Circular (5×80)', width: 80, height: 5, supportedPlayers: [10] },
  { id: 'circular_12p', name: '12-Player Super Circular (5×96)', width: 96, height: 5, supportedPlayers: [12] },
  { id: 'shogi_9x9', name: 'Shogi 9×9', width: 9, height: 9, supportedPlayers: [2] },
  { id: 'xiangqi_9x10', name: 'Xiangqi / Janggi 9×10', width: 9, height: 10, supportedPlayers: [2] },
  { id: 'capablanca_10x8', name: 'Capablanca 10×8', width: 10, height: 8, supportedPlayers: [2] }
]);

/**
 * Picks the natural default board ID for a given player count (2, 3, 4, 5, 6, 8, 9, 10, 12).
 */
export function defaultBoardForPlayerCount(count) {
  if (count <= 2) return 'classic_8x8';
  if (count === 3) return 'hex_3p';
  if (count === 4) return 'cross_4p';
  if (count === 5) return 'pentagon_5p';
  if (count === 6) return 'circular_6p';
  if (count === 8) return 'octagon_8p';
  if (count === 9) return 'circular_9p';
  if (count === 10) return 'circular_10p';
  return 'circular_12p';
}

export function tileKey(x, y) {
  return `${x},${y}`;
}

export function coordToAlgebraic(x, y, height = 8) {
  const file = x < 26
    ? String.fromCharCode(65 + x)
    : `${String.fromCharCode(65 + Math.floor(x / 26) - 1)}${String.fromCharCode(65 + (x % 26))}`;
  const rank = height - y;
  return `${file}${rank}`;
}

/**
 * Generates a standard valid Chess960 8-piece back-rank array.
 */
export function generateChess960Rank(rng = Math.random) {
  const rank = new Array(8).fill(null);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  // 1. Dark-square bishop (indices 0,2,4,6) & light-square bishop (1,3,5,7)
  rank[pick([0, 2, 4, 6])] = 'bishop';
  rank[pick([1, 3, 5, 7])] = 'bishop';

  // 2. Queen in remaining 6
  const empty1 = rank.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
  rank[pick(empty1)] = 'queen';

  // 3. Two Knights in remaining 5
  const empty2 = rank.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
  const n1 = pick(empty2);
  rank[n1] = 'knight';
  const empty3 = empty2.filter((i) => i !== n1);
  rank[pick(empty3)] = 'knight';

  // 4. Rook, King, Rook strictly in order across last 3 open indices
  const empty4 = rank.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
  rank[empty4[0]] = 'rook';
  rank[empty4[1]] = 'king';
  rank[empty4[2]] = 'rook';

  return rank;
}

/**
 * Mirrors an 8-piece Chess960 template onto any back-rank length N >= 5.
 */
function adapt960ToLength(len, rng) {
  const base = generateChess960Rank(rng);
  if (len === 8) return base;
  if (len > 8) {
    const extraL = len === 10 ? ['archbishop'] : ['catapult', 'archbishop'];
    const extraR = len === 10 ? ['chancellor'] : ['chancellor', 'baggage_train'];
    return [...extraL.slice(0, Math.floor((len - 8) / 2)), ...base, ...extraR.slice(0, Math.ceil((len - 8) / 2))];
  }
  // Compact ranks (6 slots)
  return ['rook', 'knight', 'queen', 'king', 'bishop', 'rook'].slice(0, len);
}

function pointToSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function computePolyMetrics(poly) {
  let sx = 0;
  let sy = 0;
  for (const p of poly) {
    sx += p.x;
    sy += p.y;
  }
  const cx = sx / poly.length;
  const cy = sy / poly.length;
  let minEdge = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    minEdge = Math.min(minEdge, pointToSegDist(cx, cy, a.x, a.y, b.x, b.y));
  }
  return {
    cx,
    cy,
    pieceRadius: Math.max(13, Math.min(29, minEdge * 0.88))
  };
}

function buildStarTopology(tiles, width, height, sectorCount) {
  const vMap = new Map();
  const vertexCoords = [];
  const getVid = (pt) => {
    const key = `${Math.round(pt.x * 4)},${Math.round(pt.y * 4)}`;
    if (!vMap.has(key)) {
      const id = vertexCoords.length;
      vMap.set(key, id);
      vertexCoords.push({ x: pt.x, y: pt.y });
    }
    return vMap.get(key);
  };

  const edgeMap = new Map();
  const cornerMap = new Map();

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = tiles[y][x];
      if (!t.active || !t.poly) continue;
      const vids = t.poly.map((pt) => getVid(pt));
      t._vids = vids;
      t.edgeLinks = [null, null, null, null];
      t.diagLinks = [[], [], [], []];

      for (let c = 0; c < 4; c++) {
        const vid = vids[c];
        if (!cornerMap.has(vid)) cornerMap.set(vid, []);
        cornerMap.get(vid).push({ x, y, cornerIdx: c });

        const vNext = vids[(c + 1) % 4];
        const eKey = vid < vNext ? `${vid}-${vNext}` : `${vNext}-${vid}`;
        if (!edgeMap.has(eKey)) edgeMap.set(eKey, []);
        edgeMap.get(eKey).push({ x, y, edgeIdx: c });
      }
    }
  }

  for (const entries of edgeMap.values()) {
    if (entries.length !== 2) continue;
    const [a, b] = entries;
    tiles[a.y][a.x].edgeLinks[a.edgeIdx] = { x: b.x, y: b.y, oppEdge: b.edgeIdx };
    tiles[b.y][b.x].edgeLinks[b.edgeIdx] = { x: a.x, y: a.y, oppEdge: a.edgeIdx };
  }

  const centerDotCutoff = sectorCount >= 8 ? -0.88 : -0.45;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = tiles[y][x];
      if (!t.active || !t._vids) continue;
      const edgeNeighborKeys = new Set(
        t.edgeLinks.filter(Boolean).map((l) => tileKey(l.x, l.y))
      );

      for (let c = 0; c < 4; c++) {
        const vid = t._vids[c];
        const vCoord = vertexCoords[vid];
        const candidates = (cornerMap.get(vid) || []).filter(
          (ent) => !(ent.x === x && ent.y === y) && !edgeNeighborKeys.has(tileKey(ent.x, ent.y))
        );
        if (candidates.length === 0) continue;

        const totalAtVertex = (cornerMap.get(vid) || []).length;
        if (totalAtVertex <= 4) {
          for (const cand of candidates) {
            t.diagLinks[c].push({ x: cand.x, y: cand.y, oppCorner: cand.cornerIdx });
          }
        } else {
          // Multi-way star vertex (center O): branch onto same-color opposite sectors
          const vx1 = t.cx - vCoord.x;
          const vy1 = t.cy - vCoord.y;
          const l1 = Math.hypot(vx1, vy1) || 1;
          for (const cand of candidates) {
            const other = tiles[cand.y][cand.x];
            if (other.isLight !== t.isLight) continue;
            const vx2 = other.cx - vCoord.x;
            const vy2 = other.cy - vCoord.y;
            const l2 = Math.hypot(vx2, vy2) || 1;
            const dot = (vx1 * vx2 + vy1 * vy2) / (l1 * l2);
            if (dot <= centerDotCutoff) {
              t.diagLinks[c].push({ x: cand.x, y: cand.y, oppCorner: cand.cornerIdx });
            }
          }
        }
      }
      delete t._vids;
    }
  }
}

function buildStarBoardGeometry(sectorCount, ranks = 4, rules = {}) {
  const filesPerSector = 8;
  const width = sectorCount * filesPerSector;
  const height = ranks;
  const tiles = createBlankGrid(width, height, () => true);

  let dOuter;
  let wingHalfW;
  let rSeam;
  let vFracs;

  if (sectorCount === 3) {
    const rHex = 360;
    dOuter = rHex * Math.cos(Math.PI / 6);
    wingHalfW = rHex * 0.5;
    rSeam = dOuter;
    vFracs = [0, 0.25, 0.5, 0.75, 1];
  } else if (sectorCount === 5) {
    dOuter = 420;
    wingHalfW = 208;
    rSeam = 305;
    vFracs = [0, 0.21, 0.43, 0.68, 1];
  } else {
    dOuter = 560;
    wingHalfW = 192;
    rSeam = 415;
    vFracs = [0, 0.18, 0.38, 0.63, 1];
  }

  const sectorAngleStep = (Math.PI * 2) / sectorCount;
  const halfAngle = sectorAngleStep * 0.5;
  const baseAngle = Math.PI / 2;

  const seamVerts = Array.from({ length: sectorCount }, (_, idx) => {
    const ang = baseAngle + idx * sectorAngleStep - halfAngle;
    return { x: Math.cos(ang) * rSeam, y: Math.sin(ang) * rSeam };
  });

  const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const lerpQuad = (p00, p10, p01, p11, u, v) => lerp(lerp(p00, p10, u), lerp(p01, p11, u), v);
  const O = { x: 0, y: 0 };

  const factionZones = [];
  const allSectorPerimeters = Array.from({ length: sectorCount }, () => []);

  for (let s = 0; s < sectorCount; s++) {
    const theta = baseAngle + s * sectorAngleStep;
    const ux = Math.cos(theta);
    const uy = Math.sin(theta);
    // Tangent along increasing file 0..7 (left-to-right when facing inward from player edge)
    const tx = Math.sin(theta);
    const ty = -Math.cos(theta);

    const mCenter = { x: ux * dOuter, y: uy * dOuter };
    const vLeft = { x: mCenter.x - tx * wingHalfW, y: mCenter.y - ty * wingHalfW };
    const vRight = { x: mCenter.x + tx * wingHalfW, y: mCenter.y + ty * wingHalfW };
    const mRightSeam = seamVerts[s];
    const mLeftSeam = seamVerts[(s + 1) % sectorCount];

    const backSlots = [];
    const frontSlots = [];
    for (let f = 0; f < filesPerSector; f++) {
      const x = s * filesPerSector + f;
      const isRightHalf = f >= 4;
      const k = isRightHalf ? f - 4 : f;
      const u0 = k / 4;
      const u1 = (k + 1) / 4;

      for (let r = 0; r < ranks; r++) {
        const v0 = vFracs[r];
        const v1 = vFracs[r + 1];
        const corners = isRightHalf
          ? [
              lerpQuad(mCenter, vRight, O, mRightSeam, u0, v0),
              lerpQuad(mCenter, vRight, O, mRightSeam, u1, v0),
              lerpQuad(mCenter, vRight, O, mRightSeam, u1, v1),
              lerpQuad(mCenter, vRight, O, mRightSeam, u0, v1)
            ]
          : [
              lerpQuad(vLeft, mCenter, mLeftSeam, O, u0, v0),
              lerpQuad(vLeft, mCenter, mLeftSeam, O, u1, v0),
              lerpQuad(vLeft, mCenter, mLeftSeam, O, u1, v1),
              lerpQuad(vLeft, mCenter, mLeftSeam, O, u0, v1)
            ];

        const t = tiles[r][x];
        const metrics = computePolyMetrics(corners);
        t.poly = corners;
        t.cx = metrics.cx;
        t.cy = metrics.cy;
        t.pieceRadius = metrics.pieceRadius;
        t.isLight = (f + r) % 2 === 1;
        t.sector = s;
        t.localFile = f;
        t.localRank = r;
      }

      backSlots.push({ x, y: 0 });
      frontSlots.push({ x, y: 1 });
      allSectorPerimeters[s].push(tileKey(x, 0));

      if (rules.kingOfTheHill && (f === 3 || f === 4)) {
        tiles[ranks - 1][x].type = 'hill';
      }
    }

    factionZones.push({
      id: s,
      forward: { dx: -ux, dy: -uy },
      backSlots,
      frontSlots,
      extraSlots: [],
      promotionTiles: new Set()
    });
  }

  for (let s = 0; s < sectorCount; s++) {
    for (let o = 0; o < sectorCount; o++) {
      if (o === s) continue;
      for (const k of allSectorPerimeters[o]) factionZones[s].promotionTiles.add(k);
    }
  }

  buildStarTopology(tiles, width, height, sectorCount);

  return {
    width,
    height,
    tiles,
    factionZones,
    topology: 'star',
    hasCustomGeometry: true,
    circularMeta: null
  };
}

function buildCircularBoardGeometry(playerCount, ranks = 4, rules = {}) {
  const filesPerSector = 8;
  const width = playerCount * filesPerSector;
  const height = ranks;
  const tiles = createBlankGrid(width, height, () => true);

  const ringMinArc = 28;
  const hubR = Math.max(165, Math.round((width * ringMinArc) / (Math.PI * 2)));
  const dr = 52;
  const outerR = hubR + ranks * dr;
  const dTheta = (Math.PI * 2) / width;
  const thetaStart = Math.PI / 2 - 4 * dTheta;

  const factionZones = [];
  const promoRing = new Set();
  for (let x = 0; x < width; x++) {
    promoRing.add(tileKey(x, ranks - 1));
  }

  for (let x = 0; x < width; x++) {
    const aStart = thetaStart + x * dTheta;
    const aEnd = aStart + dTheta;
    const aMid = (aStart + aEnd) * 0.5;
    const sector = Math.floor(x / filesPerSector);

    for (let y = 0; y < height; y++) {
      const rOut = outerR - y * dr;
      const rIn = rOut - dr;
      const rMid = (rOut + rIn) * 0.5;

      // 8-point arc-following polygon for exact clipping/overlay outlines
      const poly = [];
      for (let i = 0; i <= 3; i++) {
        const a = aStart + (dTheta * i) / 3;
        poly.push({ x: Math.cos(a) * rOut, y: Math.sin(a) * rOut });
      }
      for (let i = 3; i >= 0; i--) {
        const a = aStart + (dTheta * i) / 3;
        poly.push({ x: Math.cos(a) * rIn, y: Math.sin(a) * rIn });
      }

      const arcW = rMid * dTheta;
      const t = tiles[y][x];
      t.poly = poly;
      t.polar = { cx: 0, cy: 0, innerR: rIn, outerR: rOut, aStart, aEnd };
      t.cx = Math.cos(aMid) * rMid;
      t.cy = Math.sin(aMid) * rMid;
      t.pieceRadius = Math.max(13, Math.min(26, Math.min(dr, arcW) * 0.44));
      t.isLight = (x + y) % 2 === 1;
      t.sector = sector;

      if (rules.kingOfTheHill && y === ranks - 1 && (x % filesPerSector === 3 || x % filesPerSector === 4)) {
        t.type = 'hill';
      }
    }
  }

  for (let s = 0; s < playerCount; s++) {
    const backSlots = [];
    const frontSlots = [];
    // Populate left-to-right from the player's outward facing perspective
    for (let f = filesPerSector - 1; f >= 0; f--) {
      const x = s * filesPerSector + f;
      backSlots.push({ x, y: 0 });
      frontSlots.push({ x, y: 1 });
    }
    factionZones.push({
      id: s,
      forward: { dx: 0, dy: 1 },
      backSlots,
      frontSlots,
      extraSlots: [],
      promotionTiles: new Set(promoRing)
    });
  }

  return {
    width,
    height,
    tiles,
    factionZones,
    topology: 'circular',
    hasCustomGeometry: true,
    circularMeta: {
      hubR,
      outerR,
      dr,
      files: width,
      ranks,
      sectorCount: playerCount,
      dTheta,
      thetaStart
    }
  };
}

export function wrapBoardX(state, x) {
  if (state?.topology !== 'circular') return x;
  const w = state.width || 1;
  return ((x % w) + w) % w;
}

export function getOrthoNeighbors(state, x, y) {
  const { width, height, tiles, topology } = state;
  const tile = tiles[y]?.[x];
  if (!tile || !tile.active) return [];

  if (topology === 'star' && tile.edgeLinks) {
    const out = [];
    for (let e = 0; e < 4; e++) {
      const lnk = tile.edgeLinks[e];
      if (lnk && tiles[lnk.y]?.[lnk.x]?.active) {
        out.push({ x: lnk.x, y: lnk.y, edgeIdx: e, oppEdge: lnk.oppEdge });
      }
    }
    return out;
  }

  const dirs = [
    { dx: 0, dy: -1, edgeIdx: 0 },
    { dx: 1, dy: 0, edgeIdx: 1 },
    { dx: 0, dy: 1, edgeIdx: 2 },
    { dx: -1, dy: 0, edgeIdx: 3 }
  ];
  const out = [];
  for (const d of dirs) {
    const ny = y + d.dy;
    if (ny < 0 || ny >= height) continue;
    const nx = topology === 'circular' ? wrapBoardX(state, x + d.dx) : x + d.dx;
    if (nx < 0 || nx >= width) continue;
    if (tiles[ny][nx].active) {
      out.push({ x: nx, y: ny, edgeIdx: d.edgeIdx, oppEdge: (d.edgeIdx + 2) % 4 });
    }
  }
  return out;
}

export function getDiagNeighbors(state, x, y) {
  const { width, height, tiles, topology } = state;
  const tile = tiles[y]?.[x];
  if (!tile || !tile.active) return [];

  if (topology === 'star' && tile.diagLinks) {
    const out = [];
    for (let c = 0; c < 4; c++) {
      for (const lnk of tile.diagLinks[c]) {
        if (tiles[lnk.y]?.[lnk.x]?.active) {
          out.push({ x: lnk.x, y: lnk.y, cornerIdx: c, oppCorner: lnk.oppCorner });
        }
      }
    }
    return out;
  }

  const dirs = [
    { dx: -1, dy: -1, cornerIdx: 0 },
    { dx: 1, dy: -1, cornerIdx: 1 },
    { dx: 1, dy: 1, cornerIdx: 2 },
    { dx: -1, dy: 1, cornerIdx: 3 }
  ];
  const out = [];
  for (const d of dirs) {
    const ny = y + d.dy;
    if (ny < 0 || ny >= height) continue;
    const nx = topology === 'circular' ? wrapBoardX(state, x + d.dx) : x + d.dx;
    if (nx < 0 || nx >= width) continue;
    if (tiles[ny][nx].active) {
      out.push({ x: nx, y: ny, cornerIdx: d.cornerIdx, oppCorner: (d.cornerIdx + 2) % 4 });
    }
  }
  return out;
}

export function getAllNeighbors(state, x, y) {
  const seen = new Set();
  const out = [];
  for (const nb of [...getOrthoNeighbors(state, x, y), ...getDiagNeighbors(state, x, y)]) {
    const k = tileKey(nb.x, nb.y);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(nb);
    }
  }
  return out;
}

export function getTilesWithinChebyshevRadius(state, cx, cy, radius = 2) {
  const { width, height, tiles, topology } = state;
  if (topology === 'star') {
    const visited = new Set([tileKey(cx, cy)]);
    const out = [{ x: cx, y: cy, dist: 0 }];
    let head = 0;
    while (head < out.length) {
      const cur = out[head++];
      if (cur.dist >= radius) continue;
      for (const nb of getAllNeighbors(state, cur.x, cur.y)) {
        const k = tileKey(nb.x, nb.y);
        if (visited.has(k)) continue;
        visited.add(k);
        out.push({ x: nb.x, y: nb.y, dist: cur.dist + 1 });
      }
    }
    return out;
  }

  const out = [];
  const seen = new Set();
  for (let dy = -radius; dy <= radius; dy++) {
    const ny = cy + dy;
    if (ny < 0 || ny >= height) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = topology === 'circular' ? wrapBoardX(state, cx + dx) : cx + dx;
      if (nx < 0 || nx >= width || !tiles[ny][nx].active) continue;
      const k = tileKey(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ x: nx, y: ny, dist: Math.max(Math.abs(dx), Math.abs(dy)) });
    }
  }
  return out;
}

export function getTileWorldDistance(state, ax, ay, bx, by) {
  if (state?.hasCustomGeometry) {
    const ta = state.tiles[ay]?.[ax];
    const tb = state.tiles[by]?.[bx];
    if (ta?.cx !== undefined && tb?.cx !== undefined) {
      return Math.hypot(ta.cx - tb.cx, ta.cy - tb.cy) / 64;
    }
  }
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

function applyCustomBoardTerrain(tiles, width, height) {
  if (height < 4) return;
  for (let x = 0; x < width; x++) {
    const t = tiles[2]?.[x];
    if (!t || !t.active || t.type !== 'normal' || t.zoneOwner !== null) continue;
    const f = x % 8;
    if (f === 1) t.terrain = 'forest';
    else if (f === 6) t.terrain = 'ford';
    if (height >= 5 && (f === 2 || f === 5)) {
      const t3 = tiles[3]?.[x];
      if (t3 && t3.active && t3.type === 'normal' && t3.zoneOwner === null) {
        t3.terrain = 'forest';
      }
    }
  }
}

/**
 * Creates empty 2D tile grid of size width × height.
 */
function createBlankGrid(width, height, activePredicate) {
  const tiles = [];
  for (let y = 0; y < height; y++) {
    const row = [];
    for (let x = 0; x < width; x++) {
      const active = activePredicate(x, y);
      row.push({
        x,
        y,
        active,
        type: 'normal', // 'normal' | 'citadel' | 'hill' | 'supply_node'
        terrain: 'none', // 'none' | 'forest' | 'mountain' | 'river' | 'ford'
        citadelOwner: null,
        zoneOwner: null,
        palaceOwner: null
      });
    }
    tiles.push(row);
  }
  return tiles;
}

function applyTacticalTerrain(tiles, width, height) {
  const cx1 = Math.floor((width - 1) / 2);
  const cx2 = Math.ceil((width - 1) / 2);
  const cy1 = Math.floor((height - 1) / 2);
  const cy2 = Math.ceil((height - 1) / 2);

  const canStamp = (x, y) => {
    const t = tiles[y]?.[x];
    if (!t || !t.active || t.type !== 'normal' || t.zoneOwner !== null) return false;
    // Keep 2-rank home margin completely clear on smaller boards
    if (width <= 10 && (y <= 1 || y >= height - 2)) return false;
    if (width >= 12 && (x < 3 || x > width - 4 || y < 3 || y > height - 4)) return false;
    return true;
  };

  const stamp = (x, y, terrain) => {
    if (canStamp(x, y)) tiles[y][x].terrain = terrain;
  };

  if (width >= 12 && height >= 12) {
    // Symmetric Mountain bastions framing center
    for (const [mx, my] of [
      [cx1 - 3, cy1 - 3], [cx2 + 3, cy1 - 3],
      [cx1 - 3, cy2 + 3], [cx2 + 3, cy2 + 3]
    ]) stamp(mx, my, 'mountain');

    // Flanking River channels & Ford bridges
    for (const [rx, ry] of [
      [cx1 - 2, cy1 - 2], [cx2 + 2, cy1 - 2],
      [cx1 - 2, cy2 + 2], [cx2 + 2, cy2 + 2],
      [cx1 - 3, cy1 - 1], [cx2 + 3, cy1 - 1],
      [cx1 - 3, cy2 + 1], [cx2 + 3, cy2 + 1]
    ]) stamp(rx, ry, 'river');

    for (const [fx, fy] of [
      [cx1, cy1 - 2], [cx2, cy1 - 2],
      [cx1, cy2 + 2], [cx2, cy2 + 2],
      [cx1 - 3, cy1], [cx2 + 3, cy1],
      [cx1 - 3, cy2], [cx2 + 3, cy2]
    ]) stamp(fx, fy, 'ford');

    // Tactical Forest groves (stops sliding pieces)
    for (const [tx, ty] of [
      [cx1 - 1, cy1 - 3], [cx2 + 1, cy1 - 3],
      [cx1 - 1, cy2 + 3], [cx2 + 1, cy2 + 3],
      [cx1 - 2, cy1], [cx2 + 2, cy2],
      [cx1 - 1, cy1 + 1], [cx2 + 1, cy2 - 1]
    ]) stamp(tx, ty, 'forest');
  } else {
    // 8x8 & 10x10 compact terrain layout
    for (const [tx, ty] of [
      [1, cy1], [width - 2, cy2],
      [2, cy1 - 1], [width - 3, cy2 + 1]
    ]) stamp(tx, ty, 'forest');
    stamp(1, cy2, 'ford');
    stamp(width - 2, cy1, 'ford');
    if (width >= 10) {
      stamp(2, cy2, 'mountain');
      stamp(width - 3, cy1, 'mountain');
    }
  }
}

/**
 * Generates board geometry, faction zones, promotion tiles, and initial piece placements.
 */
export function createBoardSetup(config) {
  const {
    boardId = 'classic_8x8',
    playerCount = 2,
    presetId = 'classic',
    deployment = 'standard',
    rules = {},
    players = [],
    rng = Math.random
  } = config;

  const activeCount = Math.max(2, Math.min(12, playerCount));
  let width = 8;
  let height = 8;
  let tiles;
  let factionZones = [];
  let topology = 'grid';
  let hasCustomGeometry = false;
  let circularMeta = null;

  if (boardId === 'classic_8x8') {
    width = 8;
    height = 8;
    tiles = createBlankGrid(width, height, () => true);
    if (rules.kingOfTheHill) {
      for (const [hx, hy] of [[3, 3], [4, 3], [3, 4], [4, 4]]) {
        tiles[hy][hx].type = 'hill';
      }
    }
    const z0 = makeRectFactionZone(0, { x: 0, y: 7 }, { x: 1, y: 0 }, 8, { x: 0, y: -1 }, 0, width, height);
    const z1 = makeRectFactionZone(1, { x: 0, y: 0 }, { x: 1, y: 0 }, 8, { x: 0, y: 1 }, 7, width, height);
    if (presetId === 'makruk' || rules.makruk) {
      z0.promotionTiles.clear();
      z1.promotionTiles.clear();
      for (let x = 0; x < 8; x++) {
        z0.promotionTiles.add(tileKey(x, 2));
        z0.promotionTiles.add(tileKey(x, 1));
        z0.promotionTiles.add(tileKey(x, 0));
        z1.promotionTiles.add(tileKey(x, 5));
        z1.promotionTiles.add(tileKey(x, 6));
        z1.promotionTiles.add(tileKey(x, 7));
      }
    }
    factionZones.push(z0, z1);
  } else if (boardId === 'shogi_9x9') {
    width = 9;
    height = 9;
    tiles = createBlankGrid(width, height, () => true);
    if (rules.kingOfTheHill) {
      tiles[4][4].type = 'hill';
    }
    const z0 = makeRectFactionZone(0, { x: 0, y: 8 }, { x: 1, y: 0 }, 9, { x: 0, y: -1 }, 0, width, height, { pawnOffset: -2 });
    const z1 = makeRectFactionZone(1, { x: 0, y: 0 }, { x: 1, y: 0 }, 9, { x: 0, y: 1 }, 8, width, height, { pawnOffset: 2 });
    // Shogi promotes on opponent's last 3 ranks
    z0.promotionTiles.clear();
    z1.promotionTiles.clear();
    for (let x = 0; x < 9; x++) {
      for (const py of [0, 1, 2]) z0.promotionTiles.add(tileKey(x, py));
      for (const py of [6, 7, 8]) z1.promotionTiles.add(tileKey(x, py));
    }
    factionZones.push(z0, z1);
  } else if (boardId === 'xiangqi_9x10') {
    width = 9;
    height = 10;
    tiles = createBlankGrid(width, height, () => true);
    if (rules.kingOfTheHill) {
      tiles[4][4].type = 'hill';
      tiles[5][4].type = 'hill';
    }
    const p0Palace = new Set();
    const p1Palace = new Set();
    for (let x = 3; x <= 5; x++) {
      for (let y = 7; y <= 9; y++) {
        tiles[y][x].palaceOwner = 0;
        p0Palace.add(tileKey(x, y));
      }
      for (let y = 0; y <= 2; y++) {
        tiles[y][x].palaceOwner = 1;
        p1Palace.add(tileKey(x, y));
      }
    }
    const z0 = makeRectFactionZone(0, { x: 0, y: 9 }, { x: 1, y: 0 }, 9, { x: 0, y: -1 }, 0, width, height, { pawnOffset: -3 });
    const z1 = makeRectFactionZone(1, { x: 0, y: 0 }, { x: 1, y: 0 }, 9, { x: 0, y: 1 }, 9, width, height, { pawnOffset: 3 });
    z0.palaceTiles = p0Palace;
    z1.palaceTiles = p1Palace;
    factionZones.push(z0, z1);
  } else if (boardId === 'capablanca_10x8') {
    width = 10;
    height = 8;
    tiles = createBlankGrid(width, height, () => true);
    if (rules.kingOfTheHill) {
      for (const [hx, hy] of [[4, 3], [5, 3], [4, 4], [5, 4]]) tiles[hy][hx].type = 'hill';
    }
    factionZones.push(
      makeRectFactionZone(0, { x: 0, y: 7 }, { x: 1, y: 0 }, 10, { x: 0, y: -1 }, 0, width, height),
      makeRectFactionZone(1, { x: 0, y: 0 }, { x: 1, y: 0 }, 10, { x: 0, y: 1 }, 7, width, height)
    );
  } else if (boardId === 'grand_10x10') {
    width = 10;
    height = 10;
    tiles = createBlankGrid(width, height, () => true);
    if (rules.kingOfTheHill) {
      for (const [hx, hy] of [[4, 4], [5, 4], [4, 5], [5, 5]]) tiles[hy][hx].type = 'hill';
    }
    factionZones.push(
      makeRectFactionZone(0, { x: 0, y: 9 }, { x: 1, y: 0 }, 10, { x: 0, y: -1 }, 0, width, height),
      makeRectFactionZone(1, { x: 0, y: 0 }, { x: 1, y: 0 }, 10, { x: 0, y: 1 }, 9, width, height)
    );
  } else if (boardId === 'tamerlane_13x10') {
    width = 13;
    height = 10;
    tiles = createBlankGrid(width, height, (x, y) => {
      if (x >= 1 && x <= 11) return true;
      if (rules.citadels && ((x === 0 && y === 8) || (x === 12 && y === 1))) return true;
      return false;
    });
    if (rules.citadels) {
      tiles[8][0].type = 'citadel';
      tiles[8][0].citadelOwner = 0;
      tiles[1][12].type = 'citadel';
      tiles[1][12].citadelOwner = 1;
    }
    factionZones.push(
      makeRectFactionZone(0, { x: 1, y: 9 }, { x: 1, y: 0 }, 11, { x: 0, y: -1 }, 0, width, height, { backXRange: [1, 11], pawnOffset: -2 }),
      makeRectFactionZone(1, { x: 1, y: 0 }, { x: 1, y: 0 }, 11, { x: 0, y: 1 }, 9, width, height, { backXRange: [1, 11], pawnOffset: 2 })
    );
  } else if (boardId === 'grand_12x12') {
    width = 12;
    height = 12;
    tiles = createBlankGrid(width, height, () => true);
    if (rules.kingOfTheHill) {
      for (const [hx, hy] of [[5, 5], [6, 5], [5, 6], [6, 6]]) tiles[hy][hx].type = 'hill';
    }
    if (rules.citadels) {
      for (const [cx, cy, owner] of [[0, 11, 0], [11, 0, 1]]) {
        tiles[cy][cx].type = 'citadel';
        tiles[cy][cx].citadelOwner = owner;
      }
    }
    if (activeCount <= 2) {
      factionZones.push(
        makeRectFactionZone(0, { x: 0, y: 11 }, { x: 1, y: 0 }, 12, { x: 0, y: -1 }, 0, width, height),
        makeRectFactionZone(1, { x: 0, y: 0 }, { x: 1, y: 0 }, 12, { x: 0, y: 1 }, 11, width, height)
      );
    } else {
      factionZones.push(
        makeRectFactionZone(0, { x: 2, y: 11 }, { x: 1, y: 0 }, 8, { x: 0, y: -1 }, 0, width, height),
        makeRectFactionZone(1, { x: 0, y: 2 }, { x: 0, y: 1 }, 8, { x: 1, y: 0 }, 11, width, height),
        makeRectFactionZone(2, { x: 2, y: 0 }, { x: 1, y: 0 }, 8, { x: 0, y: 1 }, 11, width, height),
        makeRectFactionZone(3, { x: 11, y: 2 }, { x: 0, y: 1 }, 8, { x: -1, y: 0 }, 0, width, height)
      );
    }
  } else if (boardId === 'hex_3p') {
    const built = buildStarBoardGeometry(3, 4, rules);
    ({ width, height, tiles, factionZones, topology, hasCustomGeometry, circularMeta } = built);
  } else if (boardId === 'cross_4p') {
    width = 14;
    height = 14;
    tiles = createBlankGrid(width, height, (x, y) => {
      const inCorner = (x < 3 || x > 10) && (y < 3 || y > 10);
      return !inCorner;
    });
    if (rules.kingOfTheHill) {
      for (const [hx, hy] of [[6, 6], [7, 6], [6, 7], [7, 7]]) tiles[hy][hx].type = 'hill';
    }
    // Clockwise turn order: South -> West -> North -> East
    factionZones.push(
      makeRectFactionZone(0, { x: 3, y: 13 }, { x: 1, y: 0 }, 8, { x: 0, y: -1 }, 0, width, height),
      makeRectFactionZone(1, { x: 0, y: 3 }, { x: 0, y: 1 }, 8, { x: 1, y: 0 }, 13, width, height),
      makeRectFactionZone(2, { x: 3, y: 0 }, { x: 1, y: 0 }, 8, { x: 0, y: 1 }, 13, width, height),
      makeRectFactionZone(3, { x: 13, y: 3 }, { x: 0, y: 1 }, 8, { x: -1, y: 0 }, 0, width, height)
    );
  } else if (boardId === 'pentagon_5p') {
    const built = buildStarBoardGeometry(5, 4, rules);
    ({ width, height, tiles, factionZones, topology, hasCustomGeometry, circularMeta } = built);
  } else if (boardId === 'circular_6p') {
    const built = buildCircularBoardGeometry(6, 4, rules);
    ({ width, height, tiles, factionZones, topology, hasCustomGeometry, circularMeta } = built);
  } else if (boardId === 'circular_8p') {
    const built = buildCircularBoardGeometry(8, 5, rules);
    ({ width, height, tiles, factionZones, topology, hasCustomGeometry, circularMeta } = built);
  } else if (boardId === 'circular_9p') {
    const built = buildCircularBoardGeometry(9, 5, rules);
    ({ width, height, tiles, factionZones, topology, hasCustomGeometry, circularMeta } = built);
  } else if (boardId === 'circular_10p') {
    const built = buildCircularBoardGeometry(10, 5, rules);
    ({ width, height, tiles, factionZones, topology, hasCustomGeometry, circularMeta } = built);
  } else if (boardId === 'circular_12p') {
    const built = buildCircularBoardGeometry(12, 5, rules);
    ({ width, height, tiles, factionZones, topology, hasCustomGeometry, circularMeta } = built);
  } else {
    // Default / octagon_8p (True 8-sector Octagonal Star Arena)
    const built = buildStarBoardGeometry(8, 4, rules);
    ({ width, height, tiles, factionZones, topology, hasCustomGeometry, circularMeta } = built);
  }

  const rngFn = config.seed ? createSeededRng(config.seed) : rng;

  // Mark home zones onto tiles & trim to activeCount
  const usedZones = factionZones.slice(0, activeCount);
  for (const z of usedZones) {
    for (const t of [...z.backSlots, ...z.frontSlots, ...(z.extraSlots || [])]) {
      if (tiles[t.y]?.[t.x]?.active) {
        tiles[t.y][t.x].zoneOwner = z.id;
      }
    }
  }

  // Stamp tactical terrain outside home zones & objectives
  if (rules.terrain) {
    if (hasCustomGeometry) {
      applyCustomBoardTerrain(tiles, width, height);
    } else {
      applyTacticalTerrain(tiles, width, height);
    }
  }

  // Build faction metadata
  const factions = usedZones.map((zone, idx) => {
    const tpl = FACTION_TEMPLATES[idx % FACTION_TEMPLATES.length];
    const custom = players[idx] || {};
    const doctrine = custom.doctrine || 'balanced';
    const baseSp = rules.logistics
      ? (deployment === 'draft' ? Number(config.draftBudget || 60) : (16 + (doctrine === 'balanced' ? 1 : 0)))
      : 0;
    return {
      id: idx,
      name: custom.name || tpl.name,
      short: tpl.short,
      color: custom.color || tpl.color,
      rim: tpl.rim,
      fill: tpl.fill,
      badge: tpl.badge,
      doctrine,
      isAI: Boolean(custom.isAI),
      eliminated: false,
      vassalOf: null,
      sp: baseSp,
      maxSp: 60,
      checksDelivered: 0,
      checksReceived: 0,
      forward: zone.forward,
      backSlots: zone.backSlots,
      frontSlots: zone.frontSlots,
      extraSlots: zone.extraSlots || [],
      homeTiles: [...zone.backSlots, ...zone.frontSlots, ...(zone.extraSlots || [])],
      promotionTiles: zone.promotionTiles,
      palaceTiles: zone.palaceTiles || new Set(),
      draftReady: deployment !== 'draft'
    };
  });

  // Deploy pieces
  const pieces = [];
  let nextPieceUid = 1;
  const addPiece = (typeId, ownerId, x, y, extra = {}) => {
    if (!tiles[y]?.[x]?.active) return null;
    const p = {
      uid: `p${nextPieceUid++}`,
      type: typeId,
      owner: ownerId,
      x,
      y,
      hasMoved: false,
      entrenched: false,
      forcedMarch: false,
      promotedFrom: null,
      isRoyal: typeId === 'king',
      ...extra
    };
    pieces.push(p);
    return p;
  };

  if ((presetId === 'racing_kings' || rules.racingKings) && deployment !== 'draft') {
    // Official Racing Kings starting layout on ranks 1 & 2 (no pawns)
    const rkWhiteRank2 = [
      [4, 'knight'], [5, 'bishop'], [6, 'rook'], [7, 'queen']
    ];
    const rkWhiteRank1 = [
      [4, 'knight'], [5, 'bishop'], [6, 'rook'], [7, 'king']
    ];
    const rkBlackRank2 = [
      [0, 'queen'], [1, 'rook'], [2, 'bishop'], [3, 'knight']
    ];
    const rkBlackRank1 = [
      [0, 'king'], [1, 'rook'], [2, 'bishop'], [3, 'knight']
    ];
    for (const [x, t] of rkWhiteRank2) addPiece(t, 0, x, height - 2);
    for (const [x, t] of rkWhiteRank1) addPiece(t, 0, x, height - 1);
    for (const [x, t] of rkBlackRank2) addPiece(t, 1, x, height - 2);
    for (const [x, t] of rkBlackRank1) addPiece(t, 1, x, height - 1);
  } else {
    for (const faction of factions) {
      deployFactionArmy(faction, { boardId, presetId, deployment, rules, width, height, rng: rngFn, addPiece });
    }
  }

  return {
    boardId,
    width,
    height,
    tiles,
    factions,
    pieces,
    nextPieceUid,
    topology,
    hasCustomGeometry,
    circularMeta
  };
}

function makeRectFactionZone(id, start, step, len, forward, promoteCoord, width, height, opts = {}) {
  const stepVec = { dx: step.dx ?? step.x ?? 0, dy: step.dy ?? step.y ?? 0 };
  const fwdVec = { dx: forward.dx ?? forward.x ?? 0, dy: forward.dy ?? forward.y ?? 0 };
  const backSlots = [];
  const frontSlots = [];
  const extraSlots = [];
  const promotionTiles = new Set();

  for (let i = 0; i < len; i++) {
    const bx = start.x + stepVec.dx * i;
    const by = start.y + stepVec.dy * i;
    backSlots.push({ x: bx, y: by });

    const fx = bx + fwdVec.dx * (opts.pawnOffset ? Math.abs(opts.pawnOffset) : 1);
    const fy = by + fwdVec.dy * (opts.pawnOffset ? Math.abs(opts.pawnOffset) : 1);
    frontSlots.push({ x: fx, y: fy });

    if (opts.pawnOffset && Math.abs(opts.pawnOffset) === 2) {
      extraSlots.push({ x: bx + fwdVec.dx, y: by + fwdVec.dy });
    }
  }

  // Promotion zone along far edge perpendicular to forward
  if (fwdVec.dy !== 0) {
    for (let x = 0; x < width; x++) promotionTiles.add(tileKey(x, promoteCoord));
  } else {
    for (let y = 0; y < height; y++) promotionTiles.add(tileKey(promoteCoord, y));
  }

  return { id, forward: fwdVec, backSlots, frontSlots, extraSlots, promotionTiles };
}

function makeCornerFactionZone(id, corner, width, height) {
  // Base NW coordinates (forward SE {dx:1, dy:1})
  const rawBack = [
    { x: 1, y: 4 }, { x: 2, y: 3 }, { x: 3, y: 2 },
    { x: 4, y: 1 }, { x: 1, y: 5 }, { x: 5, y: 1 }
  ];
  const rawFront = [
    { x: 2, y: 5 }, { x: 2, y: 4 }, { x: 3, y: 3 },
    { x: 4, y: 2 }, { x: 5, y: 2 }
  ];

  const transform = (pt) => {
    if (corner === 'NW') return { x: pt.x, y: pt.y };
    if (corner === 'NE') return { x: width - 1 - pt.x, y: pt.y };
    if (corner === 'SE') return { x: width - 1 - pt.x, y: height - 1 - pt.y };
    return { x: pt.x, y: height - 1 - pt.y }; // SW
  };

  const forwardMap = {
    NW: { dx: 1, dy: 1 },
    NE: { dx: -1, dy: 1 },
    SE: { dx: -1, dy: -1 },
    SW: { dx: 1, dy: -1 }
  };

  const promotionTiles = new Set();
  // Opposite corner perimeter acts as promotion boundary
  const opp = corner === 'NW' ? 'SE' : corner === 'NE' ? 'SW' : corner === 'SE' ? 'NW' : 'NE';
  for (let i = 0; i < 6; i++) {
    const t = transformCornerEdge(opp, i, width, height);
    promotionTiles.add(tileKey(t.x, t.y));
  }
  // Also far opposite edges promote
  if (corner === 'NW' || corner === 'NE') {
    for (let x = 0; x < width; x++) promotionTiles.add(tileKey(x, height - 1));
  } else {
    for (let x = 0; x < width; x++) promotionTiles.add(tileKey(x, 0));
  }

  return {
    id,
    forward: forwardMap[corner],
    backSlots: rawBack.map(transform),
    frontSlots: rawFront.map(transform),
    extraSlots: [],
    promotionTiles
  };
}

function transformCornerEdge(corner, idx, width, height) {
  const x = idx;
  const y = 5 - idx;
  if (corner === 'NW') return { x, y };
  if (corner === 'NE') return { x: width - 1 - x, y };
  if (corner === 'SE') return { x: width - 1 - x, y: height - 1 - y };
  return { x, y: height - 1 - y };
}

function deployFactionArmy(faction, ctx) {
  const { boardId, presetId, deployment, rules, width = 8, height = 8, rng, addPiece } = ctx;
  const back = faction.backSlots;
  const front = faction.frontSlots;
  const extra = faction.extraSlots;

  if (deployment === 'draft') {
    // Draft starts with King on center back slot (+ optional Baggage Train beside it)
    const mid = Math.floor(back.length / 2);
    addPiece('king', faction.id, back[mid].x, back[mid].y);
    if (rules.logistics && back[mid - 1]) {
      addPiece('baggage_train', faction.id, back[mid - 1].x, back[mid - 1].y);
    }
    return;
  }

  if (boardId === 'shogi_9x9') {
    const sBack = ['lance', 'shogi_knight', 'silver_general', 'gold_general', 'king', 'gold_general', 'silver_general', 'shogi_knight', 'lance'];
    sBack.forEach((t, i) => addPiece(t, faction.id, back[i].x, back[i].y));
    front.forEach((slot) => addPiece('pawn', faction.id, slot.x, slot.y));
    if (faction.id === 0) {
      addPiece('bishop', 0, 1, height - 2);
      addPiece('rook', 0, 7, height - 2);
    } else {
      addPiece('rook', 1, 1, 1);
      addPiece('bishop', 1, 7, 1);
    }
    return;
  }

  if (boardId === 'xiangqi_9x10') {
    if (presetId === 'janggi' || rules.janggi) {
      const jBack = ['rook', 'xiangqi_elephant', 'knight', 'advisor', 'advisor', 'knight', 'xiangqi_elephant', 'rook'];
      const xs = [0, 1, 2, 3, 5, 6, 7, 8];
      const by = faction.id === 0 ? 9 : 0;
      const ky = faction.id === 0 ? 8 : 1;
      const cy = faction.id === 0 ? 7 : 2;
      const py = faction.id === 0 ? 6 : 3;
      jBack.forEach((t, i) => addPiece(t, faction.id, xs[i], by));
      addPiece('king', faction.id, 4, ky);
      addPiece('cannon', faction.id, 1, cy);
      addPiece('cannon', faction.id, 7, cy);
      for (const px of [0, 2, 4, 6, 8]) addPiece('pawn', faction.id, px, py);
    } else {
      // Standard Xiangqi 9x10
      const xBack = ['rook', 'knight', 'xiangqi_elephant', 'advisor', 'king', 'advisor', 'xiangqi_elephant', 'knight', 'rook'];
      xBack.forEach((t, i) => addPiece(t, faction.id, back[i].x, back[i].y));
      const cy = faction.id === 0 ? 7 : 2;
      const py = faction.id === 0 ? 6 : 3;
      addPiece('cannon', faction.id, 1, cy);
      addPiece('cannon', faction.id, 7, cy);
      for (const px of [0, 2, 4, 6, 8]) addPiece('pawn', faction.id, px, py);
    }
    return;
  }

  if ((presetId === 'horde' || rules.horde) && faction.id === 0) {
    // 36 White Pawns across ranks 1–4 + b5, c5, f5, g5
    for (let y = height - 4; y < height; y++) {
      for (let x = 0; x < Math.min(8, width); x++) {
        addPiece('pawn', 0, x, y);
      }
    }
    const r5 = height - 5;
    if (r5 >= 0) {
      for (const x of [1, 2, 5, 6]) {
        if (x < width) addPiece('pawn', 0, x, r5);
      }
    }
    return;
  }

  if (presetId === 'makruk' || rules.makruk) {
    const mBack = faction.id === 0
      ? ['rook', 'knight', 'silver_general', 'king', 'vizier', 'silver_general', 'knight', 'rook']
      : ['rook', 'knight', 'silver_general', 'vizier', 'king', 'silver_general', 'knight', 'rook'];
    mBack.forEach((t, i) => addPiece(t, faction.id, back[i].x, back[i].y));
    const py = faction.id === 0 ? height - 3 : 2;
    for (let x = 0; x < Math.min(8, width); x++) addPiece('pawn', faction.id, x, py);
    return;
  }

  if (boardId === 'tamerlane_13x10') {
    const tBack = ['rook', 'knight', 'picket', 'giraffe', 'dabbaba', 'king', 'vizier', 'giraffe', 'picket', 'knight', 'rook'];
    const tFront = ['pawn_rook', 'pawn_knight', 'pawn_bishop', 'pawn_camel', 'pawn_queen', 'pawn', 'pawn_queen', 'pawn_camel', 'pawn_bishop', 'pawn_knight', 'pawn_rook'];
    tBack.forEach((t, i) => addPiece(t, faction.id, back[i].x, back[i].y));
    tFront.forEach((t, i) => addPiece(t, faction.id, front[i].x, front[i].y));
    // Tamerlane 2nd rank special engines & Prince heir
    const midElites = [
      [0, 'alfil'], [2, 'camel'], [4, 'prince'], [6, 'courier'], [8, 'camel'], [10, 'alfil']
    ];
    for (const [idx, type] of midElites) {
      if (extra[idx]) addPiece(type, faction.id, extra[idx].x, extra[idx].y);
    }
    return;
  }

  if (presetId === 'shatranj' || presetId === 'chaturanga') {
    const sBack = ['rook', 'knight', 'alfil', 'vizier', 'king', 'alfil', 'knight', 'rook'];
    sBack.forEach((t, i) => addPiece(t, faction.id, back[i].x, back[i].y));
    front.forEach((slot) => addPiece('pawn', faction.id, slot.x, slot.y));
    return;
  }

  let backLine;
  if (deployment === 'chess960') {
    backLine = adapt960ToLength(back.length, rng);
  } else if (back.length === 8) {
    if (rules.logistics && (boardId === 'octagon_8p' || boardId.startsWith('circular_'))) {
      backLine = ['rook', 'knight', 'bishop', 'queen', 'king', 'archbishop', 'camel', 'rook'];
    } else if (rules.logistics && (boardId === 'cross_4p' || boardId === 'hex_3p' || boardId === 'pentagon_5p')) {
      backLine = ['rook', 'knight', 'bishop', 'queen', 'king', 'archbishop', 'camel', 'rook'];
    } else {
      backLine = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
    }
  } else if (back.length === 10) {
    backLine = ['rook', 'knight', 'archbishop', 'bishop', 'queen', 'king', 'bishop', 'chancellor', 'knight', 'rook'];
  } else if (back.length === 12) {
    backLine = ['catapult', 'rook', 'knight', 'bishop', 'archbishop', 'queen', 'king', 'chancellor', 'courier', 'camel', 'rook', 'baggage_train'];
  } else {
    // 6-slot compact armies fallback
    backLine = ['rook', 'knight', 'queen', 'king', 'archbishop', 'catapult'];
  }

  backLine.forEach((type, i) => {
    if (back[i]) addPiece(type, faction.id, back[i].x, back[i].y);
  });

  // Front infantry line
  front.forEach((slot, i) => {
    if (rules.logistics && (boardId === 'octagon_8p' || boardId === 'cross_4p' || boardId === 'pentagon_5p' || boardId.startsWith('circular_'))) {
      if (i === 0) addPiece('spearman', faction.id, slot.x, slot.y);
      else if (i === front.length - 1) addPiece('berserker', faction.id, slot.x, slot.y);
      else if (i === 3) addPiece('baggage_train', faction.id, slot.x, slot.y);
      else addPiece('pawn', faction.id, slot.x, slot.y);
    } else {
      addPiece('pawn', faction.id, slot.x, slot.y);
    }
  });
}
