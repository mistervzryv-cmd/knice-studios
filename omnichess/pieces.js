/**
 * OmniChess: Grand Wargame — Declarative Piece Database (31 Core + 9 World Variant Types)
 * Pure ES6+ data registry using movement vectors:
 *   slides, leaps, steps, ranged, special
 */

export const CARDINAL_DIRS = Object.freeze([
  { dx: 0, dy: -1 },
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 }
]);

export const DIAGONAL_DIRS = Object.freeze([
  { dx: 1, dy: -1 },
  { dx: 1, dy: 1 },
  { dx: -1, dy: 1 },
  { dx: -1, dy: -1 }
]);

export const ALL_8_DIRS = Object.freeze([...CARDINAL_DIRS, ...DIAGONAL_DIRS]);

/**
 * Computes directional vector sets (forward, backward, lateral, diagonals, shogiKnight)
 * for both cardinal ({dx:0,dy:-1}) and diagonal ({dx:1,dy:1}) faction orientations.
 */
export function getRelativeForwardVectors(forward) {
  const { dx, dy } = forward;
  if (dx === 0 || dy === 0) {
    const left = { dx: dy, dy: -dx };
    const right = { dx: -dy, dy: dx };
    const back = { dx: -dx, dy: -dy };
    const diagL = { dx: dx + left.dx, dy: dy + left.dy };
    const diagR = { dx: dx + right.dx, dy: dy + right.dy };
    const bDiagL = { dx: back.dx + left.dx, dy: back.dy + left.dy };
    const bDiagR = { dx: back.dx + right.dx, dy: back.dy + right.dy };
    return {
      forward: [{ dx, dy }],
      forwardDiag: [diagL, diagR],
      forward3: [{ dx, dy }, diagL, diagR],
      backward: [back],
      backwardDiag: [bDiagL, bDiagR],
      lateral: [left, right],
      shogiKnight: [
        { dx: dx * 2 + left.dx, dy: dy * 2 + left.dy },
        { dx: dx * 2 + right.dx, dy: dy * 2 + right.dy }
      ]
    };
  }
  const flankA = { dx, dy: 0 };
  const flankB = { dx: 0, dy };
  return {
    forward: [{ dx, dy }],
    forwardDiag: [flankA, flankB],
    forward3: [{ dx, dy }, flankA, flankB],
    backward: [{ dx: -dx, dy: -dy }],
    backwardDiag: [{ dx: -dx, dy: 0 }, { dx: 0, dy: -dy }],
    lateral: [{ dx: dy, dy: -dx }, { dx: -dy, dy: dx }],
    shogiKnight: [
      { dx: dx * 2, dy },
      { dx, dy: dy * 2 }
    ]
  };
}

/**
 * Expands a {dx, dy, symmetric} leap definition into unique offset pairs.
 */
export function expandLeapOffsets(leap) {
  const seen = new Set();
  const out = [];
  const push = (x, y) => {
    const key = `${x},${y}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ dx: x, dy: y });
    }
  };
  const { dx, dy, symmetric = true } = leap;
  if (!symmetric) {
    push(dx, dy);
    return out;
  }
  const variants = [
    [dx, dy], [-dx, dy], [dx, -dy], [-dx, -dy],
    [dy, dx], [-dy, dx], [dy, -dx], [-dy, -dx]
  ];
  for (const [vx, vy] of variants) push(vx, vy);
  return out;
}

export const PIECE_DEFS = Object.freeze({
  // ======================== COMMANDERS (4) ========================
  king: {
    id: 'king',
    name: 'King',
    shortCode: 'K',
    branch: 'commander',
    glyph: '♔',
    value: 100,
    spMoveCost: 1,
    recruitCost: 0,
    royal: true,
    supplyAnchor: true,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'ALL', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['royal', 'castle', 'supply_anchor']
    },
    svgPaths: [
      'M46 12 H54 V20 H62 V27 H54 V33 H46 V27 H38 V20 H46 Z',
      'M24 38 C32 30 44 33 50 40 C56 33 68 30 76 38 L70 68 H30 Z',
      'M25 74 H75 L78 84 H22 Z'
    ],
    description: 'Royal Commander & primary Supply Anchor. Steps 1 square in any direction; may castle and enter Citadels.'
  },

  vizier: {
    id: 'vizier',
    name: 'Vizier (Ferz)',
    shortCode: 'Fz',
    branch: 'commander',
    glyph: '❖',
    value: 1.8,
    spMoveCost: 1,
    recruitCost: 2,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'DIAG', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['counselor']
    },
    svgPaths: [
      'M50 16 L66 36 L50 56 L34 36 Z',
      'M30 62 L50 52 L70 62 L74 82 H26 Z'
    ],
    description: 'Historical court advisor. Steps 1 square diagonally in any direction.'
  },

  prince: {
    id: 'prince',
    name: 'Prince (Heir)',
    shortCode: 'Pr',
    branch: 'commander',
    glyph: '♕',
    value: 4.5,
    spMoveCost: 1,
    recruitCost: 6,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'ALL', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['royal_heir']
    },
    svgPaths: [
      'M24 44 L36 22 L50 38 L64 22 L76 44 L70 68 H30 Z',
      'M47 13 A4 4 0 1 1 53 13 A4 4 0 1 1 47 13 Z',
      'M26 74 H74 L76 84 H24 Z'
    ],
    description: 'Moves 1 square in any direction. Inherits the Royal Crown & Supply Anchor status if the King falls.'
  },

  decoy_king: {
    id: 'decoy_king',
    name: 'Decoy King',
    shortCode: 'Dk',
    branch: 'commander',
    glyph: '♚',
    value: 3.5,
    spMoveCost: 1,
    recruitCost: 4,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'ALL', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['decoy_royal']
    },
    svgPaths: [
      'M25 38 L37 22 L50 35 L63 22 L75 38 L70 67 H30 Z',
      'M44 43 L56 55 M56 43 L44 55',
      'M25 74 H75 L78 84 H22 Z'
    ],
    description: 'False royal target. Moves 1 square in any direction; losing it never defeats your faction.'
  },

  // ======================== CLASSIC & ELITE (9) ========================
  queen: {
    id: 'queen',
    name: 'Queen',
    shortCode: 'Q',
    branch: 'elite',
    glyph: '♕',
    value: 9.5,
    spMoveCost: 3,
    recruitCost: 11,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'ALL', minDist: 1, maxDist: Infinity }],
      leaps: [],
      steps: [],
      ranged: [],
      special: []
    },
    svgPaths: [
      'M20 34 L34 52 L42 26 L50 50 L58 26 L66 52 L80 34 L72 68 H28 Z',
      'M26 74 H74 L77 84 H23 Z'
    ],
    description: 'Supreme slider. Slides any unobstructed distance orthogonally or diagonally.'
  },

  rook: {
    id: 'rook',
    name: 'Rook',
    shortCode: 'R',
    branch: 'elite',
    glyph: '♖',
    value: 5.0,
    spMoveCost: 2,
    recruitCost: 6,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'ORTHO', minDist: 1, maxDist: Infinity }],
      leaps: [],
      steps: [],
      ranged: [],
      special: ['castle_partner']
    },
    svgPaths: [
      'M28 20 H38 V28 H45 V20 H55 V28 H62 V20 H72 V36 L66 42 V68 H34 V42 L28 36 Z',
      'M26 74 H74 L77 84 H23 Z'
    ],
    description: 'Heavy siege tower. Slides any unobstructed distance orthogonally.'
  },

  bishop: {
    id: 'bishop',
    name: 'Bishop',
    shortCode: 'B',
    branch: 'elite',
    glyph: '♗',
    value: 3.3,
    spMoveCost: 2,
    recruitCost: 4,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'DIAG', minDist: 1, maxDist: Infinity }],
      leaps: [],
      steps: [],
      ranged: [],
      special: []
    },
    svgPaths: [
      'M50 14 C37 26 32 42 36 56 L32 68 H68 L64 56 C68 42 63 26 50 14 Z',
      'M43 34 L57 48',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Diagonal long-range slider. Moves any clear distance along diagonals.'
  },

  knight: {
    id: 'knight',
    name: 'Knight',
    shortCode: 'N',
    branch: 'elite',
    glyph: '♘',
    value: 3.2,
    spMoveCost: 2,
    recruitCost: 4,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [{ dx: 2, dy: 1, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M32 68 C32 52 40 44 45 38 C36 39 29 36 27 29 C32 20 44 16 56 18 C67 21 72 34 69 52 L71 68 Z',
      'M27 74 H73 L76 84 H24 Z'
    ],
    description: 'Classic (2,1) cavalry leaper. Jumps cleanly over intervening friendly or enemy units.'
  },

  chancellor: {
    id: 'chancellor',
    name: 'Chancellor',
    shortCode: 'C',
    branch: 'elite',
    glyph: '♜',
    value: 8.5,
    spMoveCost: 3,
    recruitCost: 10,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'ORTHO', minDist: 1, maxDist: Infinity }],
      leaps: [{ dx: 2, dy: 1, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M26 20 H37 V27 H45 V20 H55 V27 H63 V20 H74 V35 L64 42 L68 68 H32 L36 42 L26 35 Z',
      'M42 46 L50 38 L58 46 L54 58 H46 Z',
      'M26 74 H74 L77 84 H23 Z'
    ],
    description: 'Compound Rook + Knight. Slides orthogonally or leaps in a (2,1) knight arc.'
  },

  archbishop: {
    id: 'archbishop',
    name: 'Archbishop',
    shortCode: 'A',
    branch: 'elite',
    glyph: '♝',
    value: 7.0,
    spMoveCost: 3,
    recruitCost: 8,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'DIAG', minDist: 1, maxDist: Infinity }],
      leaps: [{ dx: 2, dy: 1, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M50 14 L68 38 L62 68 H38 L32 38 Z',
      'M50 26 V48 M41 37 H59',
      'M26 74 H74 L77 84 H23 Z'
    ],
    description: 'Compound Bishop + Knight (Cardinal). Slides diagonally or leaps in a (2,1) arc.'
  },

  amazon: {
    id: 'amazon',
    name: 'Amazon',
    shortCode: 'Am',
    branch: 'elite',
    glyph: '♛',
    value: 12.5,
    spMoveCost: 3,
    recruitCost: 14,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'ALL', minDist: 1, maxDist: Infinity }],
      leaps: [{ dx: 2, dy: 1, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M18 32 L34 48 L43 20 L50 45 L57 20 L66 48 L82 32 L72 68 H28 Z',
      'M50 51 L56 59 L50 65 L44 59 Z',
      'M24 74 H76 L79 84 H21 Z'
    ],
    description: 'Apex compound Queen + Knight. Commands full 8-way sliding plus (2,1) leaps.'
  },

  picket: {
    id: 'picket',
    name: 'Picket',
    shortCode: 'Pk',
    branch: 'elite',
    glyph: '⛨',
    value: 2.8,
    spMoveCost: 2,
    recruitCost: 3,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'DIAG', minDist: 2, maxDist: Infinity }],
      leaps: [],
      steps: [],
      ranged: [],
      special: ['picket_min2']
    },
    svgPaths: [
      'M50 15 L62 32 L54 32 L54 68 H46 V32 H38 Z',
      'M28 52 L42 64 M72 52 L58 64',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Tamerlane scout (Talia). Slides diagonally like a Bishop, but minimum distance is 2 squares.'
  },

  courier: {
    id: 'courier',
    name: 'Courier',
    shortCode: 'Cr',
    branch: 'elite',
    glyph: '⚑',
    value: 4.2,
    spMoveCost: 1,
    recruitCost: 5,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'DIAG', minDist: 1, maxDist: Infinity }],
      leaps: [],
      steps: [{ dirs: 'ORTHO', dist: 1, canMove: true, canCapture: false }],
      ranged: [],
      special: ['scout_step']
    },
    svgPaths: [
      'M26 24 L76 34 L52 46 L48 68 L38 68 L44 44 L22 36 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Long-range scout. Slides diagonally like a Bishop and can step 1 square orthogonally (non-capturing) to switch square colors.'
  },

  // ======================== LEAPERS (8) ========================
  camel: {
    id: 'camel',
    name: 'Camel',
    shortCode: 'Cm',
    branch: 'leaper',
    glyph: '♞',
    value: 2.8,
    spMoveCost: 2,
    recruitCost: 3,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [{ dx: 3, dy: 1, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M26 68 L30 44 C34 32 42 26 48 34 C54 24 62 28 65 40 L74 28 L76 36 L67 52 L69 68 Z',
      'M25 74 H75 L77 84 H23 Z'
    ],
    description: 'Desert (3,1) leaper. Ignores blocking units and remains bound to a single square color.'
  },

  giraffe: {
    id: 'giraffe',
    name: 'Giraffe',
    shortCode: 'Gf',
    branch: 'leaper',
    glyph: '♘',
    value: 2.7,
    spMoveCost: 2,
    recruitCost: 4,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [{ dx: 4, dy: 1, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M32 68 L38 46 L52 18 L64 16 L66 23 L57 26 L53 48 L66 68 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Long-necked (4,1) leaper. Vaults across wide battle lines, ignoring blockers.'
  },

  zebra: {
    id: 'zebra',
    name: 'Zebra',
    shortCode: 'Zb',
    branch: 'leaper',
    glyph: '♞',
    value: 2.6,
    spMoveCost: 2,
    recruitCost: 3,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [{ dx: 3, dy: 2, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M30 68 L35 42 L48 22 L68 24 L62 38 L66 68 Z',
      'M40 44 L58 38 M38 54 L60 48',
      'M27 74 H73 L76 84 H24 Z'
    ],
    description: 'Wide-flank (3,2) color-alternating leaper. Ignores blocking units.'
  },

  antelope: {
    id: 'antelope',
    name: 'Antelope',
    shortCode: 'An',
    branch: 'leaper',
    glyph: '♆',
    value: 2.9,
    spMoveCost: 2,
    recruitCost: 4,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [{ dx: 4, dy: 3, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M36 16 C40 28 45 34 50 38 C55 34 60 28 64 16',
      'M34 68 L42 42 L58 42 L66 68 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Grand-board (4,3) deep-strike leaper. Ignores all blocking pieces.'
  },

  alfil: {
    id: 'alfil',
    name: 'Alfil (War Elephant)',
    shortCode: 'Al',
    branch: 'leaper',
    glyph: '🐘',
    value: 1.9,
    spMoveCost: 2,
    recruitCost: 2,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [{ dx: 2, dy: 2, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M28 48 C28 28 42 20 56 22 C68 24 74 36 70 50 L62 50 L64 68 H34 L36 52 C30 56 26 54 28 48 Z',
      'M58 46 C66 50 72 48 75 40',
      'M26 74 H74 L76 84 H24 Z'
    ],
    description: 'Ancient War Elephant. Leaps exactly 2 squares diagonally, jumping over intervening units.'
  },

  dabbaba: {
    id: 'dabbaba',
    name: 'Dabbaba (Siege Engine)',
    shortCode: 'Db',
    branch: 'leaper',
    glyph: '⛫',
    value: 2.2,
    spMoveCost: 2,
    recruitCost: 3,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [{ dx: 2, dy: 0, symmetric: true }],
      steps: [],
      ranged: [],
      special: ['leaper']
    },
    svgPaths: [
      'M24 38 L50 20 L76 38 V66 H24 Z',
      'M35 66 A7 7 0 1 1 35 66.1 M65 66 A7 7 0 1 1 65 66.1',
      'M22 76 H78 V84 H22 Z'
    ],
    description: 'Armored siege engine. Leaps exactly 2 squares orthogonally over walls and troops.'
  },

  trireme: {
    id: 'trireme',
    name: 'Trireme (Ship)',
    shortCode: 'Tr',
    branch: 'leaper',
    glyph: '⛵',
    value: 3.1,
    spMoveCost: 2,
    recruitCost: 4,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [
        { dx: 2, dy: 2, symmetric: true },
        { dx: 1, dy: 1, symmetric: true }
      ],
      steps: [],
      ranged: [],
      special: ['leaper', 'naval_shift']
    },
    svgPaths: [
      'M50 16 L68 48 H32 Z',
      'M20 56 H80 L70 70 H30 Z',
      'M22 78 Q36 72 50 78 T78 78'
    ],
    description: 'Naval 2×2 diagonal-shifted leaper: jumps (2,2) or shifts (1,1) diagonally over obstacles.'
  },

  mann: {
    id: 'mann',
    name: 'Mann (Jester)',
    shortCode: 'Mn',
    branch: 'leaper',
    glyph: '☻',
    value: 3.0,
    spMoveCost: 1,
    recruitCost: 3,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'ALL', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['non_royal_king']
    },
    svgPaths: [
      'M24 38 C32 22 44 26 50 34 C56 26 68 22 76 38 L66 46 L68 68 H32 L34 46 Z',
      'M26 74 H74 L76 84 H24 Z'
    ],
    description: 'Commoner champion. Steps 1 square in any direction without royal check restrictions.'
  },

  // ======================== INFANTRY, SIEGE & LOGISTICS (10) ========================
  pawn: {
    id: 'pawn',
    name: 'Pawn',
    shortCode: 'P',
    branch: 'infantry',
    glyph: '♙',
    value: 1.0,
    spMoveCost: 1,
    recruitCost: 1,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['queen', 'rook', 'bishop', 'knight', 'chancellor', 'archbishop'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [
        { dirs: 'FORWARD', dist: 1, canMove: true, canCapture: false, initialDouble: true },
        { dirs: 'FORWARD_DIAG', dist: 1, canMove: false, canCapture: true }
      ],
      ranged: [],
      special: ['en_passant', 'promote_any']
    },
    svgPaths: [
      'M50 22 A11 11 0 1 1 49.9 22 Z',
      'M37 46 L50 38 L63 46 L67 68 H33 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Line infantry. Advances 1 square forward (2 on first move), captures 1 square diagonally forward, promotes on far rank.'
  },

  berserker: {
    id: 'berserker',
    name: 'Berserker (Sergeant)',
    shortCode: 'Bz',
    branch: 'infantry',
    glyph: '⚔',
    value: 2.3,
    spMoveCost: 1,
    recruitCost: 3,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['chancellor', 'rook', 'knight', 'queen'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'FORWARD_3', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['promote_heavy']
    },
    svgPaths: [
      'M30 22 L70 62 M70 22 L30 62',
      'M26 32 L38 20 M74 32 L62 20',
      'M26 74 H74 L77 84 H23 Z'
    ],
    description: 'Shock infantry. Moves AND captures 1 square straight forward or diagonally forward.'
  },

  spearman: {
    id: 'spearman',
    name: 'Spearman',
    shortCode: 'Sp',
    branch: 'infantry',
    glyph: '↑',
    value: 2.5,
    spMoveCost: 1,
    recruitCost: 3,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['rook', 'chancellor'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'FORWARD', dist: 1, canMove: true, canCapture: false }],
      ranged: [{ dirs: 'FORWARD', minDist: 2, maxDist: 2, arcing: false, spExtra: 0, captureWithoutMoving: true }],
      special: ['long_pike']
    },
    svgPaths: [
      'M50 12 L60 32 H54 V68 H46 V32 H40 Z',
      'M34 44 H66',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Phalanx pikeman. Steps 1 square forward without melee capture; strikes 2 squares straight forward without moving.'
  },

  catapult: {
    id: 'catapult',
    name: 'Catapult / Trebuchet',
    shortCode: 'Ct',
    branch: 'siege',
    glyph: '⚙',
    value: 5.5,
    spMoveCost: 2,
    recruitCost: 6,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'ORTHO', dist: 1, canMove: true, canCapture: false }],
      ranged: [{ dirs: 'ORTHO', minDist: 2, maxDist: 3, arcing: true, spExtra: 2, captureWithoutMoving: true }],
      special: ['siege_arc']
    },
    svgPaths: [
      'M26 64 L54 22 L62 28 L42 64 Z',
      'M20 56 H76 V68 H20 Z',
      'M66 20 A7 7 0 1 1 65.9 20 Z',
      'M24 76 H76 V84 H24 Z'
    ],
    description: 'Siege artillery. Steps 1 square orthogonally; arcs a stone 2–3 squares orthogonally over blockers (+2 SP) without moving.'
  },

  baggage_train: {
    id: 'baggage_train',
    name: 'Baggage Train',
    shortCode: 'Bg',
    branch: 'logistics',
    glyph: '⚑',
    value: 4.0,
    spMoveCost: 1,
    recruitCost: 5,
    royal: false,
    supplyAnchor: true,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'ORTHO', dist: 1, canMove: true, canCapture: false }],
      ranged: [],
      special: ['supply_anchor', 'income_bonus']
    },
    svgPaths: [
      'M24 34 H76 V60 H24 Z',
      'M34 24 H66 V34 H34 Z',
      'M34 68 A7 7 0 1 1 33.9 68 M66 68 A7 7 0 1 1 65.9 68'
    ],
    description: 'Mobile Supply Anchor (+2 SP/turn). Moves 1 square orthogonally (non-capturing) and projects supply lines.'
  },

  // 5 Specialized Branch Pawns (Tamerlane-style officer promotion)
  pawn_knight: {
    id: 'pawn_knight',
    name: 'Cavalry Squire (Knight Pawn)',
    shortCode: 'Pn',
    branch: 'infantry',
    glyph: '♙',
    value: 1.3,
    spMoveCost: 1,
    recruitCost: 2,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['knight'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [
        { dirs: 'FORWARD', dist: 1, canMove: true, canCapture: false, initialDouble: false },
        { dirs: 'FORWARD_DIAG', dist: 1, canMove: false, canCapture: true }
      ],
      ranged: [],
      special: ['branch_pawn']
    },
    svgPaths: [
      'M50 22 L62 34 L50 44 L38 34 Z',
      'M36 48 H64 L68 68 H32 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Specialized Cavalry Pawn. Moves like a Pawn and promotes exclusively into a Knight.'
  },

  pawn_rook: {
    id: 'pawn_rook',
    name: 'Siege Sapper (Rook Pawn)',
    shortCode: 'Prk',
    branch: 'infantry',
    glyph: '♙',
    value: 1.4,
    spMoveCost: 1,
    recruitCost: 2,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['rook'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [
        { dirs: 'FORWARD', dist: 1, canMove: true, canCapture: false, initialDouble: false },
        { dirs: 'FORWARD_DIAG', dist: 1, canMove: false, canCapture: true }
      ],
      ranged: [],
      special: ['branch_pawn']
    },
    svgPaths: [
      'M38 22 H45 V28 H55 V22 H62 V38 H38 Z',
      'M36 46 H64 L68 68 H32 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Specialized Siege Pawn. Moves like a Pawn and promotes exclusively into a Rook.'
  },

  pawn_bishop: {
    id: 'pawn_bishop',
    name: 'Cleric Acolyte (Bishop Pawn)',
    shortCode: 'Pbs',
    branch: 'infantry',
    glyph: '♙',
    value: 1.3,
    spMoveCost: 1,
    recruitCost: 2,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['bishop'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [
        { dirs: 'FORWARD', dist: 1, canMove: true, canCapture: false, initialDouble: false },
        { dirs: 'FORWARD_DIAG', dist: 1, canMove: false, canCapture: true }
      ],
      ranged: [],
      special: ['branch_pawn']
    },
    svgPaths: [
      'M50 18 L60 34 L50 44 L40 34 Z',
      'M46 28 H54 M50 24 V38',
      'M36 48 H64 L68 68 H32 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Specialized Cleric Pawn. Moves like a Pawn and promotes exclusively into a Bishop.'
  },

  pawn_queen: {
    id: 'pawn_queen',
    name: 'Royal Page (Queen Pawn)',
    shortCode: 'Pqn',
    branch: 'infantry',
    glyph: '♙',
    value: 1.6,
    spMoveCost: 1,
    recruitCost: 3,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['queen'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [
        { dirs: 'FORWARD', dist: 1, canMove: true, canCapture: false, initialDouble: false },
        { dirs: 'FORWARD_DIAG', dist: 1, canMove: false, canCapture: true }
      ],
      ranged: [],
      special: ['branch_pawn']
    },
    svgPaths: [
      'M34 26 L42 36 L50 20 L58 36 L66 26 L62 42 H38 Z',
      'M36 48 H64 L68 68 H32 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Specialized Royal Guard Pawn. Moves like a Pawn and promotes exclusively into a Queen.'
  },

  pawn_camel: {
    id: 'pawn_camel',
    name: 'Nomad Outrider (Camel Pawn)',
    shortCode: 'Pcm',
    branch: 'infantry',
    glyph: '♙',
    value: 1.2,
    spMoveCost: 1,
    recruitCost: 2,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['camel'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [
        { dirs: 'FORWARD', dist: 1, canMove: true, canCapture: false, initialDouble: false },
        { dirs: 'FORWARD_DIAG', dist: 1, canMove: false, canCapture: true }
      ],
      ranged: [],
      special: ['branch_pawn']
    },
    svgPaths: [
      'M32 42 C36 28 44 26 50 32 C56 24 64 28 68 42 Z',
      'M36 48 H64 L68 68 H32 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Specialized Nomad Pawn. Moves like a Pawn and promotes exclusively into a Camel.'
  },

  // ======================== SHOGI, XIANGQI & JANGGI UNITS (9) ========================
  gold_general: {
    id: 'gold_general',
    name: 'Gold General',
    shortCode: 'G',
    branch: 'commander',
    glyph: '金',
    value: 4.2,
    spMoveCost: 1,
    recruitCost: 4,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [
        { dirs: 'FORWARD_3', dist: 1, canMove: true, canCapture: true },
        { dirs: 'LATERAL', dist: 1, canMove: true, canCapture: true },
        { dirs: 'BACKWARD', dist: 1, canMove: true, canCapture: true }
      ],
      ranged: [],
      special: ['shogi_general']
    },
    svgPaths: [
      'M50 14 L74 32 L78 82 H22 L26 32 Z',
      'M38 42 H62 M50 34 V66 M36 56 H64'
    ],
    description: 'Shogi Gold General (Kinsho). Steps 1 square orthogonally or forward-diagonally.'
  },

  silver_general: {
    id: 'silver_general',
    name: 'Silver General',
    shortCode: 'S',
    branch: 'elite',
    glyph: '銀',
    value: 3.4,
    spMoveCost: 1,
    recruitCost: 3,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['gold_general'],
    vectors: {
      slides: [],
      leaps: [],
      steps: [
        { dirs: 'FORWARD', dist: 1, canMove: true, canCapture: true },
        { dirs: 'DIAG', dist: 1, canMove: true, canCapture: true }
      ],
      ranged: [],
      special: ['shogi_general']
    },
    svgPaths: [
      'M50 14 L72 32 L76 82 H24 L28 32 Z',
      'M34 36 L66 68 M66 36 L34 68 M50 30 V48'
    ],
    description: 'Shogi Silver / Makruk Khon. Steps 1 square diagonally or straight forward; promotes to Gold General.'
  },

  lance: {
    id: 'lance',
    name: 'Lance (Chariot)',
    shortCode: 'L',
    branch: 'siege',
    glyph: '香',
    value: 2.8,
    spMoveCost: 1,
    recruitCost: 3,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['gold_general'],
    vectors: {
      slides: [{ dirs: 'FORWARD', minDist: 1, maxDist: Infinity }],
      leaps: [],
      steps: [],
      ranged: [],
      special: ['forward_slider']
    },
    svgPaths: [
      'M50 12 L64 38 H56 V80 H44 V38 H36 Z',
      'M30 74 H70 V84 H30 Z'
    ],
    description: 'Shogi Lance (Kyosha). Slides any clear distance straight forward; promotes to Gold General.'
  },

  shogi_knight: {
    id: 'shogi_knight',
    name: 'Shogi Knight',
    shortCode: 'Nk',
    branch: 'leaper',
    glyph: '桂',
    value: 2.6,
    spMoveCost: 1,
    recruitCost: 3,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: true,
    promotesTo: ['gold_general'],
    vectors: {
      slides: [],
      leaps: [{ dirMode: 'SHOGI_KNIGHT', dx: 1, dy: 2, symmetric: false }],
      steps: [],
      ranged: [],
      special: ['leaper', 'forward_leaper']
    },
    svgPaths: [
      'M34 26 L50 14 L66 26 L56 42 L68 68 H32 L44 42 Z',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Shogi Knight (Keima). Leaps 2 squares forward and 1 sideways over blockers; promotes to Gold General.'
  },

  dragon_king: {
    id: 'dragon_king',
    name: 'Dragon King (+Rook)',
    shortCode: '+R',
    branch: 'elite',
    glyph: '龍',
    value: 7.5,
    spMoveCost: 2,
    recruitCost: 0,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'ORTHO', minDist: 1, maxDist: Infinity }],
      leaps: [],
      steps: [{ dirs: 'DIAG', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['shogi_promoted_rook']
    },
    svgPaths: [
      'M24 20 H36 V28 H44 V18 H56 V28 H64 V20 H76 V38 L66 46 L72 68 H28 L34 46 L24 38 Z',
      'M38 48 L50 36 L62 48 L50 60 Z',
      'M24 74 H76 L79 84 H21 Z'
    ],
    description: 'Promoted Shogi Rook (Ryuo). Combines unlimited orthogonal sliding with 1-step diagonal King moves.'
  },

  dragon_horse: {
    id: 'dragon_horse',
    name: 'Dragon Horse (+Bishop)',
    shortCode: '+B',
    branch: 'elite',
    glyph: '馬',
    value: 6.2,
    spMoveCost: 2,
    recruitCost: 0,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [{ dirs: 'DIAG', minDist: 1, maxDist: Infinity }],
      leaps: [],
      steps: [{ dirs: 'ORTHO', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['shogi_promoted_bishop']
    },
    svgPaths: [
      'M50 14 L68 38 L64 68 H36 L32 38 Z',
      'M50 28 V52 M38 40 H62',
      'M26 74 H74 L77 84 H23 Z'
    ],
    description: 'Promoted Shogi Bishop (Ryuma). Combines unlimited diagonal sliding with 1-step orthogonal King moves.'
  },

  cannon: {
    id: 'cannon',
    name: 'Cannon (Xiangqi)',
    shortCode: 'Cn',
    branch: 'siege',
    glyph: '砲',
    value: 4.8,
    spMoveCost: 2,
    recruitCost: 5,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [],
      ranged: [],
      special: ['cannon_screen']
    },
    svgPaths: [
      'M22 44 L76 26 L80 38 L30 56 Z',
      'M26 60 H74 L78 72 H22 Z',
      'M36 74 A7 7 0 1 1 35.9 74 M64 74 A7 7 0 1 1 63.9 74'
    ],
    description: 'Chinese/Korean Cannon. Slides orthogonally when empty; captures ONLY by jumping over exactly 1 intervening screen piece.'
  },

  xiangqi_elephant: {
    id: 'xiangqi_elephant',
    name: 'Elephant (Xiangqi)',
    shortCode: 'El',
    branch: 'leaper',
    glyph: '象',
    value: 2.2,
    spMoveCost: 1,
    recruitCost: 2,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [],
      ranged: [],
      special: ['eye_blocked_2diag', 'river_bound']
    },
    svgPaths: [
      'M30 46 C30 26 44 18 58 22 C70 26 74 40 66 52 L68 68 H32 L34 52 Z',
      'M56 44 C66 50 72 44 74 36',
      'M26 74 H74 L77 84 H23 Z'
    ],
    description: 'Xiangqi Elephant. Moves 2 squares diagonally (blocked if center eye square is occupied) and cannot cross the center river.'
  },

  advisor: {
    id: 'advisor',
    name: 'Advisor (Mandarin)',
    shortCode: 'Ad',
    branch: 'commander',
    glyph: '士',
    value: 2.0,
    spMoveCost: 1,
    recruitCost: 2,
    variantOnly: true,
    royal: false,
    supplyAnchor: false,
    canPromote: false,
    promotesTo: null,
    vectors: {
      slides: [],
      leaps: [],
      steps: [{ dirs: 'DIAG', dist: 1, canMove: true, canCapture: true }],
      ranged: [],
      special: ['palace_bound']
    },
    svgPaths: [
      'M50 16 L66 34 L58 68 H42 L34 34 Z',
      'M40 42 H60 M50 30 V58',
      'M28 74 H72 L75 84 H25 Z'
    ],
    description: 'Xiangqi & Janggi Palace Guard. Steps 1 square diagonally inside the 3×3 Palace.'
  }
});

// Core 31 wargame roster (preserved for Shop & existing assertions) + full 40-unit ALL_PIECE_LIST
export const PIECE_LIST = Object.freeze(Object.values(PIECE_DEFS).filter((p) => !p.variantOnly));
export const ALL_PIECE_LIST = Object.freeze(Object.values(PIECE_DEFS));

/**
 * Units available in the Reinforcement Shop and Army Draft (excludes true Royal King).
 */
export const RECRUITABLE_PIECES = Object.freeze(
  PIECE_LIST.filter((p) => p.recruitCost > 0)
);
