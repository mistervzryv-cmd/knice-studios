/**
 * OmniChess: Grand Wargame — Smart Greedy Tactical & Logistics AI Bot
 * Evaluates piece weights, threat heatmaps, king/check urgency, KotH/Atomic/Antichess
 * objectives, supply line preservation, and enemy encirclement for 2–8 player matches.
 */

import { PIECE_DEFS } from './pieces.js';
import { tileKey, getTileWorldDistance } from './boards.js';
import {
  buildOccupancyGrid,
  getLegalActionsForFaction,
  getAttackedSquareSet,
  isFactionInCheck,
  cloneMatchState,
  applyActionCore,
  computeVisibilitySet,
  getLegalDuckSquares,
  importMatchFEN
} from './rules.js';
import {
  computeSupplyNetwork,
  getActionSpCost,
  canAffordAction,
  getReinforcementSpawnTiles,
  executeReinforcementDeploy,
  getRegroupTargets,
  getMinePlacementTiles,
  getRecruitSpCost
} from './logistics.js';

export const BOT_LADDER = Object.freeze([
  { id: 'elo_400', name: 'Elara the Apprentice', elo: 400, difficulty: 'novice', doctrine: 'balanced', badge: '🌱' },
  { id: 'elo_1000', name: 'Sir Cedric the Squire', elo: 1000, difficulty: 'tactician', doctrine: 'nomad', badge: '🛡' },
  { id: 'elo_1500', name: 'Commander Vane', elo: 1500, difficulty: 'tactician', doctrine: 'siege', badge: '⚔' },
  { id: 'elo_2000', name: 'Lady Isolde (Master)', elo: 2000, difficulty: 'grandmaster', doctrine: 'mercantile', badge: '♛' },
  { id: 'elo_2500', name: 'Grandmaster Kronos', elo: 2500, difficulty: 'grandmaster', doctrine: 'zealot', badge: '👑' }
]);

export const PUZZLE_CATALOG = Object.freeze([
  {
    id: 'mate_back_rank',
    title: 'Back-Rank Strike (Mate in 1)',
    objective: 'Deliver immediate checkmate with your Rook.',
    presetId: 'classic',
    fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
    solutionFrom: { x: 0, y: 7 },
    solutionTo: { x: 0, y: 0 },
    requireMate: true
  },
  {
    id: 'mate_queen_kiss',
    title: 'Royal Battery Checkmate (Mate in 1)',
    objective: 'Coordinate Queen and Bishop to deliver checkmate.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 6, 0], ['pawn', 1, 5, 1], ['pawn', 1, 7, 1],
      ['queen', 0, 6, 4], ['bishop', 0, 3, 4], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 6, y: 4 },
    solutionTo: { x: 6, y: 1 },
    requireMate: true
  },
  {
    id: 'knight_royal_fork',
    title: 'Knight Royal Fork (Win Queen)',
    objective: 'Leap with the Knight to fork the Black King and Queen!',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 4, 0], ['queen', 1, 2, 0], ['pawn', 1, 4, 1],
      ['knight', 0, 4, 4], ['king', 0, 4, 7]
    ],
    solutionFrom: { x: 4, y: 4 },
    solutionTo: { x: 3, y: 2 },
    requireMate: false
  },
  {
    id: 'smothered_mate',
    title: 'Smothered Cavalerie (Mate in 1)',
    objective: 'Deliver a classic Knight smothered mate in the corner.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 7, 0], ['rook', 1, 6, 0], ['pawn', 1, 7, 1], ['pawn', 1, 6, 1],
      ['knight', 0, 4, 3], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 4, y: 3 },
    solutionTo: { x: 5, y: 1 },
    requireMate: true
  },
  {
    id: 'capablanca_chancellor',
    title: 'Chancellor Blitz (Capablanca 10×8)',
    objective: 'Use the compound Rook+Knight Chancellor to win the undefended Queen.',
    presetId: 'capablanca',
    setupOverride: [
      ['king', 1, 5, 0], ['queen', 1, 3, 2], ['pawn', 1, 5, 1],
      ['chancellor', 0, 4, 4], ['king', 0, 5, 7]
    ],
    solutionFrom: { x: 4, y: 4 },
    solutionTo: { x: 3, y: 2 },
    requireMate: false
  },
  {
    id: 'xiangqi_cannon_mate',
    title: 'Xiangqi Cannon Screen Strike (Mate in 1)',
    objective: 'Swing the Cannon onto the back rank to deliver a screen checkmate supported by the Flying General!',
    presetId: 'xiangqi',
    setupOverride: [
      ['king', 1, 5, 0], ['knight', 0, 3, 0], ['rook', 0, 8, 1],
      ['cannon', 0, 1, 2], ['king', 0, 4, 9]
    ],
    solutionFrom: { x: 1, y: 2 },
    solutionTo: { x: 1, y: 0 },
    requireMate: true
  },
  {
    id: 'back_rank_queen_mate',
    title: 'Queen Corridor Mate (Mate in 1)',
    objective: 'Exploit Black’s back-rank weakness directly with your Queen.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 6, 0], ['pawn', 1, 5, 1], ['pawn', 1, 6, 1], ['pawn', 1, 7, 1],
      ['queen', 0, 3, 5], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 3, y: 5 },
    solutionTo: { x: 3, y: 0 },
    requireMate: true
  },
  {
    id: 'anastasia_mate',
    title: 'Anastasia’s Net (Mate in 1)',
    objective: 'Lock the King on the edge file with Knight + Rook.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 7, 1], ['pawn', 1, 6, 1],
      ['knight', 0, 4, 1], ['rook', 0, 2, 4], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 2, y: 4 },
    solutionTo: { x: 7, y: 4 },
    requireMate: true
  },
  {
    id: 'arabian_mate',
    title: 'Arabian Checkmate (Mate in 1)',
    objective: 'Team Rook and Knight in the ancient corner mating net.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 7, 0],
      ['knight', 0, 5, 2], ['rook', 0, 1, 1], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 1, y: 1 },
    solutionTo: { x: 7, y: 1 },
    requireMate: true
  },
  {
    id: 'boden_mate',
    title: 'Boden’s Criss-Cross (Mate in 1)',
    objective: 'Deliver crisscrossing checkmate with the Bishop pair.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 2, 0], ['rook', 1, 3, 0], ['pawn', 1, 3, 1],
      ['bishop', 0, 2, 4], ['bishop', 0, 5, 4], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 2, y: 4 },
    solutionTo: { x: 0, y: 2 },
    requireMate: true
  },
  {
    id: 'lolli_mate',
    title: 'Lolli’s Wedge Mate (Mate in 1)',
    objective: 'Infiltrate the f6 pawn wedge with your Queen.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 6, 0], ['pawn', 1, 5, 1], ['pawn', 1, 7, 1],
      ['pawn', 0, 5, 2], ['queen', 0, 6, 4], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 6, y: 4 },
    solutionTo: { x: 6, y: 1 },
    requireMate: true
  },
  {
    id: 'promotion_mate',
    title: 'Coronation Mate (Mate in 1)',
    objective: 'Promote the advanced pawn to deliver instant checkmate.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 7, 0], ['pawn', 1, 7, 1],
      ['pawn', 0, 5, 1], ['king', 0, 5, 2]
    ],
    solutionFrom: { x: 5, y: 1 },
    solutionTo: { x: 5, y: 0 },
    requireMate: true
  },
  {
    id: 'bishop_pin_queen',
    title: 'Absolute Royal Pin (Win Queen)',
    objective: 'Pin Black’s Queen directly against the King using pawn support.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 6, 0], ['queen', 1, 5, 1], ['pawn', 1, 6, 1], ['pawn', 1, 7, 1],
      ['bishop', 0, 1, 5], ['pawn', 0, 5, 3], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 1, y: 5 },
    solutionTo: { x: 4, y: 2 },
    requireMate: false
  },
  {
    id: 'rook_skewer_queen',
    title: 'Rank 7 Royal Skewer (Win Queen)',
    objective: 'Check the Black King along the 7th rank to skewer the Queen behind it.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 4, 1], ['queen', 1, 7, 1],
      ['rook', 0, 0, 2], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 0, y: 2 },
    solutionTo: { x: 0, y: 1 },
    requireMate: false
  },
  {
    id: 'discovered_check_win',
    title: 'Discovered Unmasking (Win Queen)',
    objective: 'Unmask Rook check while simultaneously attacking Black’s Queen.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 4, 0], ['queen', 1, 7, 1], ['pawn', 1, 3, 1],
      ['bishop', 0, 4, 4], ['rook', 0, 4, 6], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 4, y: 4 },
    solutionTo: { x: 6, y: 2 },
    requireMate: false
  },
  {
    id: 'queen_royal_fork',
    title: 'Grand Diagonal Fork (Win Rook)',
    objective: 'Centralize the Queen with check to capture the loose corner Rook.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 7, 0], ['rook', 1, 0, 3], ['pawn', 1, 7, 1],
      ['queen', 0, 4, 6], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 4, y: 6 },
    solutionTo: { x: 4, y: 3 },
    requireMate: false
  },
  {
    id: 'mate2_corridor',
    title: 'Deflection Sacrifice (Mate in 2)',
    objective: 'Sacrifice the Queen on e8 to deflect the defender for Re8#.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 7, 0], ['rook', 1, 3, 0], ['pawn', 1, 6, 1], ['pawn', 1, 7, 1],
      ['queen', 0, 4, 3], ['rook', 0, 4, 7], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 4, y: 3 },
    solutionTo: { x: 4, y: 0 },
    solutionLine: [
      { from: { x: 4, y: 3 }, to: { x: 4, y: 0 } },
      { replyFrom: { x: 3, y: 0 }, replyTo: { x: 4, y: 0 } },
      { from: { x: 4, y: 7 }, to: { x: 4, y: 0 } }
    ],
    requireMate: true
  },
  {
    id: 'mate2_smothered_legacy',
    title: 'Philidor’s Legacy (Mate in 2)',
    objective: 'Pull the Rook into the corner with Qg8+ followed by smothered Nf7#.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 7, 0], ['rook', 1, 5, 0], ['pawn', 1, 6, 1], ['pawn', 1, 7, 1],
      ['queen', 0, 4, 2], ['knight', 0, 7, 2], ['king', 0, 6, 7]
    ],
    solutionFrom: { x: 4, y: 2 },
    solutionTo: { x: 6, y: 0 },
    solutionLine: [
      { from: { x: 4, y: 2 }, to: { x: 6, y: 0 } },
      { replyFrom: { x: 5, y: 0 }, replyTo: { x: 6, y: 0 } },
      { from: { x: 7, y: 2 }, to: { x: 5, y: 1 } }
    ],
    requireMate: true
  },
  {
    id: 'mate2_morphy_opera',
    title: 'Morphy’s Opera Finale (Mate in 2)',
    objective: 'Sacrifice on b8 (Qb8+ Nxb8) to open the d-file for Rd8#.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 4, 0], ['bishop', 1, 5, 0], ['knight', 1, 3, 1], ['pawn', 1, 5, 1],
      ['queen', 0, 1, 4], ['rook', 0, 3, 7], ['bishop', 0, 6, 3], ['king', 0, 2, 7]
    ],
    solutionFrom: { x: 1, y: 4 },
    solutionTo: { x: 1, y: 0 },
    solutionLine: [
      { from: { x: 1, y: 4 }, to: { x: 1, y: 0 } },
      { replyFrom: { x: 3, y: 1 }, replyTo: { x: 1, y: 0 } },
      { from: { x: 3, y: 7 }, to: { x: 3, y: 0 } }
    ],
    requireMate: true
  },
  {
    id: 'mate2_damiano',
    title: 'Damiano’s Rook Lift (Mate in 2)',
    objective: 'Drag the King out with Rh8+ followed by Qh7# backed by your Bishop.',
    presetId: 'classic',
    setupOverride: [
      ['king', 1, 6, 0], ['rook', 1, 5, 0], ['pawn', 1, 5, 1], ['pawn', 1, 6, 1],
      ['rook', 0, 7, 4], ['queen', 0, 5, 3], ['bishop', 0, 2, 6], ['king', 0, 2, 7]
    ],
    solutionFrom: { x: 7, y: 4 },
    solutionTo: { x: 7, y: 0 },
    solutionLine: [
      { from: { x: 7, y: 4 }, to: { x: 7, y: 0 } },
      { replyFrom: { x: 6, y: 0 }, replyTo: { x: 7, y: 0 } },
      { from: { x: 5, y: 3 }, to: { x: 7, y: 1 } }
    ],
    requireMate: true
  },
  {
    id: 'shogi_dragon_mate',
    title: 'Shogi Dragon King Mate (9×9)',
    objective: 'Advance the promoted Dragon King to seal the enemy King on the rim.',
    presetId: 'shogi',
    setupOverride: [
      ['king', 1, 4, 0],
      ['dragon_king', 0, 4, 3], ['gold_general', 0, 5, 2], ['king', 0, 4, 8]
    ],
    solutionFrom: { x: 4, y: 3 },
    solutionTo: { x: 4, y: 1 },
    requireMate: true
  },
  {
    id: 'shogi_gold_head_mate',
    title: 'Shogi Head Gold Strike (9×9)',
    objective: 'Deliver a classic lance-supported Gold General head mate.',
    presetId: 'shogi',
    setupOverride: [
      ['king', 1, 4, 0], ['lance', 1, 3, 0], ['lance', 1, 5, 0],
      ['gold_general', 0, 3, 2], ['lance', 0, 4, 5], ['king', 0, 4, 8]
    ],
    solutionFrom: { x: 3, y: 2 },
    solutionTo: { x: 4, y: 1 },
    requireMate: true
  },
  {
    id: 'grand_amazon_smothered',
    title: 'Amazon Corner Smother (Grand 10×10)',
    objective: 'Unleash the Queen+Knight Amazon to smother-mate the cornered King.',
    presetId: 'grand',
    setupOverride: [
      ['king', 1, 9, 0], ['rook', 1, 8, 0], ['pawn', 1, 8, 1], ['pawn', 1, 9, 1],
      ['amazon', 0, 5, 3], ['king', 0, 5, 9]
    ],
    solutionFrom: { x: 5, y: 3 },
    solutionTo: { x: 7, y: 1 },
    requireMate: true
  }
]);

export function createPuzzleMatch(puzzleId) {
  const puz = PUZZLE_CATALOG.find((p) => p.id === puzzleId) || PUZZLE_CATALOG[0];
  let state;
  const presetMap = {
    classic: { presetId: 'classic', boardId: 'classic_8x8', fen: '8/8/8/8/8/8/8/8 w - - 0 1', rules: { classicCheckmate: true, kingCapture: false, castling: false } },
    capablanca: { presetId: 'capablanca', boardId: 'capablanca_10x8', fen: '10/10/10/10/10/10/10/10 w - - 0 1', rules: { classicCheckmate: true, kingCapture: false, castling: false } },
    grand: { presetId: 'grand', boardId: 'grand_10x10', fen: '10/10/10/10/10/10/10/10/10/10 w - - 0 1', rules: { classicCheckmate: true, kingCapture: false, castling: false } },
    shogi: { presetId: 'shogi', boardId: 'shogi_9x9', fen: '9/9/9/9/9/9/9/9/9 w - - 0 1', rules: { classicCheckmate: true, kingCapture: false, shogi: true, crazyhouse: true, nifu: true, castling: false } },
    xiangqi: { presetId: 'xiangqi', boardId: 'xiangqi_9x10', fen: '9/9/9/9/9/9/9/9/9/9 w - - 0 1', rules: { classicCheckmate: true, kingCapture: false, xiangqi: true, palace: true, flyingGeneral: true, riverBarrier: true, castling: false } }
  };
  const metaClone = {
    ...puz,
    solutionLine: puz.solutionLine ? puz.solutionLine.map((s) => ({ ...s })) : null,
    stepIdx: 0,
    solved: false
  };
  if (puz.setupOverride) {
    const presetCfg = presetMap[puz.presetId] || presetMap.classic;
    state = createBoardStateForPuzzle(presetCfg, puz.setupOverride, metaClone);
  } else {
    state = importMatchFEN(puz.fen, {
      presetId: puz.presetId || 'classic',
      players: [{ name: 'Challenger', isAI: false }, { name: 'Puzzle Defender', isAI: true }],
      puzzleMeta: metaClone
    });
  }
  return state;
}

function createBoardStateForPuzzle(presetCfg, setupOverride, puzzleMeta) {
  const state = importMatchFEN(presetCfg.fen, {
    presetId: presetCfg.presetId,
    boardId: presetCfg.boardId,
    rules: presetCfg.rules,
    playerCount: 2,
    players: [{ name: 'Challenger', isAI: false }, { name: 'Puzzle Defender', isAI: true }],
    puzzleMeta
  });
  state.pieces = [];
  for (const [type, owner, x, y] of setupOverride) {
    state.pieces.push({
      uid: `p${state.nextPieceUid++}`,
      type,
      owner,
      x,
      y,
      hasMoved: false,
      entrenched: false,
      forcedMarch: false,
      promotedFrom: null,
      isRoyal: type === 'king'
    });
  }
  return state;
}

export const AI_DIFFICULTY_PROFILES = Object.freeze({
  novice: {
    id: 'novice',
    depth: 0,
    lookaheadK: 2,
    secondPlyK: 0,
    threatScale: 0.35,
    logisticsScale: 0.3,
    topBand: 3.5,
    topPool: 5,
    timeFactor: 0.85
  },
  tactician: {
    id: 'tactician',
    depth: 1,
    lookaheadK: 12,
    secondPlyK: 0,
    threatScale: 1.0,
    logisticsScale: 1.0,
    topBand: 0.8,
    topPool: 3,
    timeFactor: 1.0
  },
  grandmaster: {
    id: 'grandmaster',
    depth: 2,
    lookaheadK: 18,
    secondPlyK: 6,
    threatScale: 1.25,
    logisticsScale: 1.35,
    topBand: 0.15,
    topPool: 1,
    timeFactor: 1.15
  }
});

/**
 * Computes realistic AI thinking delay in milliseconds based on board size and tactical tension:
 *   - 600–1200ms for simple/quiet positions
 *   - 1500–3200ms for complex tactical positions on 14×14 and 20×20 boards
 */
export function computeAIDeliberationMs(state, factionId, opts = {}) {
  const difficulty = opts.difficulty || state.aiDifficulty || 'tactician';
  const profile = AI_DIFFICULTY_PROFILES[difficulty] || AI_DIFFICULTY_PROFILES.tactician;
  const area = (state.width || 8) * (state.height || 8);
  const isLargeBoard = area >= 160; // 14x14 (196), 20x14 (280), 20x20 (400)

  const grid = opts.grid || buildOccupancyGrid(state.pieces, state.width, state.height);
  const legalMoves = opts.legalMoves || getLegalActionsForFaction(state, factionId);
  const captures = legalMoves.filter((m) => m.isCapture).length;
  const inCheck = isFactionInCheck(state, factionId, grid);

  if (isLargeBoard || inCheck || captures >= 4 || legalMoves.length >= 42) {
    // Complex tactical or large-grid position: 1500ms – 3200ms
    const boardRatio = Math.min(1, Math.max(0, (area - 64) / 336));
    const tacticalRatio = Math.min(1, captures * 0.12 + (inCheck ? 0.35 : 0) + legalMoves.length / 110);
    const raw = 1520 + boardRatio * 850 + tacticalRatio * 680 + Math.random() * 220;
    return Math.round(Math.max(1500, Math.min(3200, raw * profile.timeFactor)));
  }

  // Simple / routine move on smaller boards: 600ms – 1200ms
  const simpleRatio = Math.min(1, (legalMoves.length + captures * 3) / 45);
  const raw = 620 + simpleRatio * 420 + Math.random() * 140;
  return Math.round(Math.max(600, Math.min(1200, raw * profile.timeFactor)));
}

/**
 * Picks the best action for AI `factionId`:
 * returns { type: 'move' | 'reinforce' | 'order' | 'forage' | 'pass', ... }
 */
export function chooseAIAction(state, factionId, opts = {}) {
  const ctx = prepareAISearchContext(state, factionId, opts);
  if (ctx.immediate) return ctx.immediate;
  const scored = scoreMoveCandidates(
    state,
    factionId,
    ctx.affordableMoves,
    ctx.grid,
    ctx.enemyAttacks,
    ctx.supplyNet,
    ctx.visibleSet,
    ctx.profile
  );
  return finalizeAISearchResult(state, factionId, scored, ctx);
}

/**
 * Non-blocking async wrapper yielding to the browser event loop every 2 candidates
 * during 2-ply lookahead (and every 6 regular candidates on large grids) so 20×20
 * Grandmaster turns maintain 60 FPS without frame drops.
 */
export async function chooseAIActionAsync(state, factionId, opts = {}) {
  let yields = 0;
  const yieldTick = () => {
    yields++;
    return new Promise((resolve) => setTimeout(resolve, 0));
  };
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const targetMs = computeAIDeliberationMs(state, factionId, opts);
  await yieldTick();

  const ctx = prepareAISearchContext(state, factionId, opts);
  if (ctx.immediate) {
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
    return { action: ctx.immediate, targetMs, remainingMs: Math.max(0, targetMs - elapsed), yields };
  }

  const prelim = computePrelimScored(state, factionId, ctx);
  const topK = prelim.slice(0, ctx.profile.lookaheadK);
  for (let i = 0; i < topK.length; i++) {
    evaluateCandidateItem(state, topK[i], i, factionId, ctx.profile);
    const inSecondPly = ctx.profile.secondPlyK > 0 && i < ctx.profile.secondPlyK;
    if ((inSecondPly && (i + 1) % 2 === 0) || (i + 1) % 6 === 0) {
      await yieldTick();
    }
  }
  prelim.sort((a, b) => b.score - a.score);

  const action = finalizeAISearchResult(state, factionId, prelim, ctx);
  await yieldTick();
  const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
  return { action, targetMs, remainingMs: Math.max(0, targetMs - elapsed), yields };
}

function prepareAISearchContext(state, factionId, opts = {}) {
  const faction = state.factions[factionId];
  const difficulty = opts.difficulty || state.aiDifficulty || 'tactician';
  const profile = AI_DIFFICULTY_PROFILES[difficulty] || AI_DIFFICULTY_PROFILES.tactician;
  if (!faction || faction.eliminated) {
    return { profile, immediate: { type: 'pass' } };
  }

  const grid = buildOccupancyGrid(state.pieces, state.width, state.height);
  const legalMoves = getLegalActionsForFaction(state, factionId);
  const supplyNet = state.rules.logistics ? computeSupplyNetwork(state, factionId) : null;
  const affordableMoves = state.rules.logistics
    ? legalMoves.filter((m) => canAffordAction(state, factionId, m, supplyNet, legalMoves))
    : legalMoves;

  const visibleSet = state.rules.fogOfWar
    ? computeVisibilitySet(state, factionId, supplyNet?.suppliedTiles)
    : null;
  const enemyAttacks = getAttackedSquareSet(state, factionId, grid);

  // Pre-move Tactical Orders (Entrench, Regroup, Plant Mine)
  if (!opts.skipPreOrders && state.rules.logistics && faction.sp >= 7 && profile.depth >= 1) {
    const highValueThreatened = state.pieces
      .filter(
        (p) =>
          p.owner === factionId &&
          !p.entrenched &&
          (PIECE_DEFS[p.type]?.value || 0) >= 4.5 &&
          enemyAttacks.has(tileKey(p.x, p.y))
      )
      .sort((a, b) => (PIECE_DEFS[b.type]?.value || 0) - (PIECE_DEFS[a.type]?.value || 0));

    if (highValueThreatened.length > 0 && Math.random() < (profile.depth >= 2 ? 0.8 : 0.65)) {
      return {
        profile,
        immediate: { type: 'order', orderType: 'entrench', params: { pieceUid: highValueThreatened[0].uid } }
      };
    }

    const cutoffElites = state.pieces.filter((p) => {
      if (p.owner !== factionId || p.isRoyal) return false;
      const sup = supplyNet?.suppliedPieces.get(p.uid);
      return sup && !sup.supplied && (PIECE_DEFS[p.type]?.value || 0) >= 4.5;
    });
    if (cutoffElites.length > 0 && faction.sp >= 6 && Math.random() < 0.35) {
      const targets = getRegroupTargets(state, cutoffElites[0].uid);
      if (targets.length > 0) {
        return {
          profile,
          immediate: { type: 'order', orderType: 'regroup', params: { pieceUid: cutoffElites[0].uid, toX: targets[0].x, toY: targets[0].y } }
        };
      }
    }
  }

  if (!opts.skipPreOrders && state.rules.logistics && state.rules.terrain && faction.sp >= 9 && profile.depth >= 1 && Math.random() < 0.2) {
    const inf = state.pieces.find((p) => p.owner === factionId && PIECE_DEFS[p.type]?.branch === 'infantry');
    if (inf) {
      const mTiles = getMinePlacementTiles(state, inf.uid);
      if (mTiles.length > 0) {
        const cx = (state.width - 1) / 2;
        const cy = (state.height - 1) / 2;
        mTiles.sort((a, b) => (Math.abs(a.x - cx) + Math.abs(a.y - cy)) - (Math.abs(b.x - cx) + Math.abs(b.y - cy)));
        return {
          profile,
          immediate: { type: 'order', orderType: 'plant_mine', params: { pieceUid: inf.uid, toX: mTiles[0].x, toY: mTiles[0].y } }
        };
      }
    }
  }

  return {
    profile,
    faction,
    grid,
    legalMoves,
    affordableMoves,
    supplyNet,
    visibleSet,
    enemyAttacks,
    immediate: null
  };
}

function finalizeAISearchResult(state, factionId, scored, ctx) {
  const { faction, grid, profile } = ctx;
  const bestMoveScore = scored.length > 0 ? scored[0].score : -999;

  if (
    state.rules.logistics &&
    !state.rules.antichess &&
    faction.sp >= 7 &&
    bestMoveScore < 22 &&
    !isFactionInCheck(state, factionId, grid)
  ) {
    const reinforceChoice = pickAIReinforcement(state, factionId);
    if (reinforceChoice && Math.random() < (profile.depth >= 2 ? 0.7 : 0.55)) {
      return reinforceChoice;
    }
  }

  if (
    state.rules.logistics &&
    faction.sp <= 1 &&
    !isFactionInCheck(state, factionId, grid) &&
    bestMoveScore < 18
  ) {
    return { type: 'order', orderType: 'forage', params: {} };
  }

  if (scored.length === 0) {
    if (state.rules.logistics && !isFactionInCheck(state, factionId, grid)) {
      return { type: 'order', orderType: 'forage', params: {} };
    }
    return { type: 'pass' };
  }

  const topScore = scored[0].score;
  const nearTop = scored.filter((s) => s.score >= topScore - profile.topBand);
  const picked = nearTop[Math.floor(Math.random() * Math.min(profile.topPool, nearTop.length))];

  const chosenMove = { ...picked.move };
  if (chosenMove.promotes && chosenMove.promoteChoices?.length) {
    chosenMove.promoteTo = [...chosenMove.promoteChoices].sort(
      (a, b) => (PIECE_DEFS[b]?.value || 0) - (PIECE_DEFS[a]?.value || 0)
    )[0];
    if (state.rules.antichess) {
      chosenMove.promoteTo = chosenMove.promoteChoices[chosenMove.promoteChoices.length - 1];
    }
  }

  return { type: 'move', move: chosenMove };
}

function computePrelimScored(state, factionId, ctx) {
  const { affordableMoves, enemyAttacks, supplyNet, visibleSet, profile } = ctx;
  const { rules, width, height, tiles } = state;
  const faction = state.factions[factionId];
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const ownMines = new Set((state.mines || []).filter((m) => m.owner === factionId).map((m) => tileKey(m.x, m.y)));

  const hillTiles = [];
  if (rules.kingOfTheHill) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (tiles[y][x].type === 'hill') hillTiles.push({ x, y });
      }
    }
  }

  const enemyCitadels = [];
  if (rules.citadels) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = tiles[y][x];
        if (t.type === 'citadel' && t.citadelOwner !== null && t.citadelOwner !== factionId) {
          enemyCitadels.push({ x, y });
        }
      }
    }
  }

  const enemySupplyAnchors = state.pieces.filter((p) => {
    if (p.owner === factionId) return false;
    if (visibleSet && !visibleSet.has(tileKey(p.x, p.y))) return false;
    return p.isRoyal || PIECE_DEFS[p.type]?.supplyAnchor;
  });

  const prelim = affordableMoves.map((m) => {
    let score = 0;
    const piece = m.pieceUid ? state.pieces.find((p) => p.uid === m.pieceUid) : null;
    const pDef = piece ? PIECE_DEFS[piece.type] : PIECE_DEFS[m.dropType];
    const pVal = pDef?.value || 1;
    let victim = m.capturedUid ? state.pieces.find((p) => p.uid === m.capturedUid) : null;
    if (victim && visibleSet && !visibleSet.has(tileKey(victim.x, victim.y))) {
      victim = null;
    }
    const vDef = victim ? PIECE_DEFS[victim.type] : null;

    if (rules.antichess) {
      const dstAttacked = enemyAttacks.has(tileKey(m.toX, m.toY));
      if (dstAttacked) score += pVal * 8;
      if (victim) score += Math.max(1, 15 - (vDef?.value || 1));
      if (!dstAttacked) score -= 2;
      return { move: m, score };
    }

    if (victim && vDef) {
      if (victim.isRoyal || (rules.fogOfWar && victim.type === 'decoy_king')) score += 50000;
      else score += vDef.value * 10;
      if (victim.type === 'baggage_train') score += 16;
    }

    if (rules.terrain) {
      const dstTerr = tiles[m.toY][m.toX].terrain;
      if (dstTerr === 'forest') score += 0.9;
      if (dstTerr === 'ford') score += 0.6;
      if (ownMines.has(tileKey(m.toX, m.toY))) score += 0.2;
    }

    if (m.promotes) {
      const bestPromo = m.promoteChoices?.[0] || 'queen';
      score += (PIECE_DEFS[bestPromo]?.value || 9) * 8;
    }

    const srcAttacked = piece ? enemyAttacks.has(tileKey(piece.x, piece.y)) : false;
    const dstAttacked = enemyAttacks.has(tileKey(m.toX, m.toY));

    if (!m.isRanged) {
      if (dstAttacked) score -= pVal * (victim ? 4.2 : 6.2) * profile.threatScale;
      if (srcAttacked && !dstAttacked) score += pVal * 3.4 * profile.threatScale;
    } else {
      score += 4.5;
    }

    if (piece?.isRoyal) {
      if (rules.kingOfTheHill && tiles[m.toY][m.toX].type === 'hill') score += 90000;
      if (rules.racingKings && m.toY === 0) score += 95000;
      if (rules.racingKings) score += (m.fromY - m.toY) * 6;
      if (rules.citadels && tiles[m.toY][m.toX].type === 'citadel' && tiles[m.toY][m.toX].citadelOwner !== factionId) {
        score += 85000;
      }
      if (rules.kingOfTheHill && hillTiles.length > 0) {
        const minCur = Math.min(...hillTiles.map((h) => getTileWorldDistance(state, piece.x, piece.y, h.x, h.y)));
        const minNew = Math.min(...hillTiles.map((h) => getTileWorldDistance(state, m.toX, m.toY, h.x, h.y)));
        score += (minCur - minNew) * 4;
      }
      if (rules.citadels && enemyCitadels.length > 0) {
        const minCur = Math.min(...enemyCitadels.map((c) => getTileWorldDistance(state, piece.x, piece.y, c.x, c.y)));
        const minNew = Math.min(...enemyCitadels.map((c) => getTileWorldDistance(state, m.toX, m.toY, c.x, c.y)));
        score += (minCur - minNew) * 2.5;
      }
      if (!rules.kingOfTheHill && !rules.racingKings && state.pieces.length > 10 && dstAttacked) score -= 50;
    }

    const curCenterDist = state.hasCustomGeometry
      ? Math.hypot(tiles[m.fromY]?.[m.fromX]?.cx || 0, tiles[m.fromY]?.[m.fromX]?.cy || 0) / 64
      : Math.abs(m.fromX - centerX) + Math.abs(m.fromY - centerY);
    const newCenterDist = state.hasCustomGeometry
      ? Math.hypot(tiles[m.toY]?.[m.toX]?.cx || 0, tiles[m.toY]?.[m.toX]?.cy || 0) / 64
      : Math.abs(m.toX - centerX) + Math.abs(m.toY - centerY);
    if (!piece?.isRoyal) {
      score += (curCenterDist - newCenterDist) * 0.65;
    }
    if (pDef?.branch === 'infantry') {
      const fwdGain = state.hasCustomGeometry && tiles[m.toY]?.[m.toX]?.cx !== undefined
        ? ((tiles[m.toY][m.toX].cx - (tiles[m.fromY]?.[m.fromX]?.cx || 0)) * faction.forward.dx +
           (tiles[m.toY][m.toX].cy - (tiles[m.fromY]?.[m.fromX]?.cy || 0)) * faction.forward.dy) / 64 +
          (state.topology === 'circular' ? (m.toY - m.fromY) : 0)
        : (m.toX - m.fromX) * faction.forward.dx + (m.toY - m.fromY) * faction.forward.dy;
      score += fwdGain * 1.4;
    }

    if (rules.logistics && supplyNet) {
      const spCost = getActionSpCost(state, m, supplyNet);
      score -= spCost * 0.45 * profile.logisticsScale;
      if (piece) {
        const curSup = supplyNet.suppliedPieces.get(piece.uid);
        const dstInSupply = supplyNet.suppliedTiles.has(tileKey(m.toX, m.toY));
        if (curSup && !curSup.supplied && dstInSupply) {
          score += (5.0 + pVal * 0.5) * profile.logisticsScale;
        } else if (curSup && curSup.supplied && !dstInSupply) {
          score -= (2.2 + pVal * 0.35) * profile.logisticsScale;
        }
      }
      for (const ea of enemySupplyAnchors) {
        const dist = getTileWorldDistance(state, m.toX, m.toY, ea.x, ea.y);
        if (dist <= 3) score += (4 - dist) * 0.85 * profile.logisticsScale;
      }
    }

    return { move: m, score };
  });

  prelim.sort((a, b) => b.score - a.score);
  return prelim;
}

function evaluateCandidateItem(state, item, index, factionId, profile) {
  const { rules } = state;
  if (rules.antichess) return;
  const sim = cloneMatchState(state);
  const ev = applyActionCore(sim, item.move, { checkEndGame: true, skipDuck: true });

  if (sim.winner?.factionId === factionId) {
    item.score += 100000;
    return;
  }
  if (ev.eliminatedFactions.length > 0) {
    item.score += 500 * ev.eliminatedFactions.length;
  }
  if (ev.checkTargets.length > 0) {
    item.score += rules.threeCheck ? 85 : 14;
  }
  if (rules.atomic && ev.blasted.length > 0) {
    let netBlast = 0;
    for (const b of ev.blasted) {
      const bv = PIECE_DEFS[b.type]?.value || 1;
      netBlast += b.owner === factionId ? -bv * 9 : bv * 9.5;
    }
    item.score += netBlast;
  }

  if (profile.secondPlyK > 0 && index < profile.secondPlyK) {
    const nextOpp = findNextLivingOpponent(sim, factionId);
    if (nextOpp !== null) {
      if (rules.classicCheckmate && isFactionInCheck(sim, nextOpp)) {
        const oppMovesForMate = getLegalActionsForFaction(sim, nextOpp);
        if (oppMovesForMate.length === 0) {
          item.score += 100000;
          return;
        }
      }
      const oppMoves = getLegalActionsForFaction(sim, nextOpp);
      let worstReplyPenalty = 0;
      for (const om of oppMoves) {
        let replyGain = 0;
        if (om.capturedUid) {
          const cap = sim.pieces.find((p) => p.uid === om.capturedUid);
          if (cap) {
            if (cap.isRoyal) replyGain = 80000;
            else replyGain = (PIECE_DEFS[cap.type]?.value || 1) * 9.5;
          }
        }
        if (om.promotes) replyGain += 60;
        // Detect if opponent has a mate-in-1 capture or quiet check!
        if (rules.classicCheckmate && !rules.antichess && replyGain < 80000 && oppMoves.length <= 36) {
          const sim2 = cloneMatchState(sim);
          applyActionCore(sim2, om, { checkEndGame: false, skipDuck: true });
          if (isFactionInCheck(sim2, factionId) && getLegalActionsForFaction(sim2, factionId).length === 0) {
            replyGain = 90000;
          }
        }
        if (replyGain > worstReplyPenalty) worstReplyPenalty = replyGain;
      }
      item.score -= worstReplyPenalty * 0.72;
    }
  }
}

function scoreMoveCandidates(state, factionId, moves, grid, enemyAttacks, supplyNet, visibleSet = null, profile = AI_DIFFICULTY_PROFILES.tactician) {
  const prelim = computePrelimScored(state, factionId, {
    affordableMoves: moves,
    enemyAttacks,
    supplyNet,
    visibleSet,
    profile
  });
  const topK = prelim.slice(0, profile.lookaheadK);
  for (let i = 0; i < topK.length; i++) {
    evaluateCandidateItem(state, topK[i], i, factionId, profile);
  }
  prelim.sort((a, b) => b.score - a.score);
  return prelim;
}

function findNextLivingOpponent(state, factionId) {
  const n = state.factions.length;
  for (let s = 1; s < n; s++) {
    const idx = (factionId + s) % n;
    if (!state.factions[idx].eliminated) return idx;
  }
  return null;
}

function pickAIReinforcement(state, factionId) {
  const faction = state.factions[factionId];
  const baggageCount = state.pieces.filter(
    (p) => p.owner === factionId && p.type === 'baggage_train'
  ).length;

  const priority = baggageCount === 0 && faction.sp >= 5
    ? ['baggage_train', 'rook', 'catapult', 'knight', 'spearman']
    : ['chancellor', 'rook', 'catapult', 'archbishop', 'knight', 'camel', 'spearman', 'berserker'];

  for (const typeId of priority) {
    const def = PIECE_DEFS[typeId];
    const cost = getRecruitSpCost(state, factionId, typeId);
    if (!def || cost > faction.sp) continue;
    const spawns = getReinforcementSpawnTiles(state, factionId, typeId, { isDraft: false });
    if (spawns.length === 0) continue;
    // Prefer spawn closest to center
    const cx = (state.width - 1) / 2;
    const cy = (state.height - 1) / 2;
    spawns.sort((a, b) => (Math.abs(a.x - cx) + Math.abs(a.y - cy)) - (Math.abs(b.x - cx) + Math.abs(b.y - cy)));
    return {
      type: 'reinforce',
      pieceType: typeId,
      x: spawns[0].x,
      y: spawns[0].y
    };
  }
  return null;
}

/**
 * Automatically spends an AI faction's starting SP budget during Army Draft mode.
 */
export function executeAIDraft(state, factionId) {
  const faction = state.factions[factionId];
  if (!faction || faction.draftReady) return [];
  const logs = [];
  const draftOrder = [
    'queen', 'rook', 'catapult', 'knight', 'bishop', 'camel',
    'spearman', 'berserker', 'pawn', 'pawn', 'pawn', 'pawn'
  ];

  let safety = 0;
  while (faction.sp >= 1 && safety++ < 25) {
    let bought = false;
    for (const typeId of draftOrder) {
      const def = PIECE_DEFS[typeId];
      if (!def || def.recruitCost > faction.sp) continue;
      const spawns = getReinforcementSpawnTiles(state, factionId, typeId, { isDraft: true });
      if (spawns.length === 0) continue;

      // Place infantry on frontSlots when possible, elites on backSlots
      const preferFront = def.branch === 'infantry';
      const preferred = spawns.filter((s) =>
        (preferFront ? faction.frontSlots : faction.backSlots).some((fs) => fs.x === s.x && fs.y === s.y)
      );
      const pool = preferred.length > 0 ? preferred : spawns;
      const slot = pool[Math.floor(Math.random() * pool.length)];

      const res = executeReinforcementDeploy(state, factionId, typeId, slot.x, slot.y, { isDraft: true });
      if (res.ok) {
        logs.push(res.notation);
        bought = true;
        break;
      }
    }
    if (!bought) break;
  }

  faction.draftReady = true;
  return logs;
}

/**
 * Picks a tactical Duck blocker destination for AI in Duck Chess.
 */
export function chooseDuckPlacement(state, factionId) {
  const squares = getLegalDuckSquares(state);
  if (squares.length === 0) return null;
  const cx = (state.width - 1) / 2;
  const cy = (state.height - 1) / 2;
  const enemySliders = state.pieces.filter(
    (p) => p.owner !== factionId && ['queen', 'rook', 'bishop', 'chancellor', 'archbishop', 'amazon'].includes(p.type)
  );
  const ownKing = state.pieces.find((p) => p.owner === factionId && p.isRoyal);

  let best = squares[0];
  let bestScore = -Infinity;
  for (const sq of squares) {
    let sc = 0;
    sc -= (Math.abs(sq.x - cx) + Math.abs(sq.y - cy)) * 0.25;
    if (ownKing) {
      const kd = Math.max(Math.abs(sq.x - ownKing.x), Math.abs(sq.y - ownKing.y));
      if (kd === 1) sc += 2.2;
    }
    for (const es of enemySliders) {
      const alignedOrtho = es.x === sq.x || es.y === sq.y;
      const alignedDiag = Math.abs(es.x - sq.x) === Math.abs(es.y - sq.y);
      const dist = Math.max(Math.abs(es.x - sq.x), Math.abs(es.y - sq.y));
      if (dist <= 2 && (alignedOrtho || alignedDiag)) sc += 3.5 / dist;
    }
    if (sc > bestScore) {
      bestScore = sc;
      best = sq;
    }
  }
  return best;
}

/**
 * Computes real-time positional evaluation (material + supply + center + checks)
 * from `refFactionId`'s perspective (default Player 0).
 */
export function evaluatePosition(state, refFactionId = 0) {
  if (!state) return { score: 0, display: '0.0', percent: 50 };
  if (state.winner) {
    if (state.winner.factionId === null) return { score: 0, display: '0.0', percent: 50 };
    const winSign = state.winner.factionId === refFactionId ? 1 : -1;
    return {
      score: winSign * 99,
      display: winSign > 0 ? '+M' : '-M',
      percent: winSign > 0 ? 100 : 0
    };
  }

  const cx = (state.width - 1) / 2;
  const cy = (state.height - 1) / 2;
  const maxDist = cx + cy || 1;
  const scoresByFaction = new Map();
  for (const f of state.factions) scoresByFaction.set(f.id, 0);

  for (const p of state.pieces) {
    const f = state.factions[p.owner];
    if (!f || f.eliminated) continue;
    const def = PIECE_DEFS[p.type];
    const mat = p.isRoyal ? 0 : (def?.value || 1);
    const centerFrac = state.hasCustomGeometry
      ? Math.max(0, 1 - (Math.hypot(state.tiles[p.y]?.[p.x]?.cx || 0, state.tiles[p.y]?.[p.x]?.cy || 0) / 600))
      : Math.max(0, 1 - (Math.abs(p.x - cx) + Math.abs(p.y - cy)) / maxDist);
    scoresByFaction.set(p.owner, (scoresByFaction.get(p.owner) || 0) + mat + centerFrac * 0.25);
  }

  if (state.rules.logistics) {
    for (const f of state.factions) {
      if (f.eliminated) continue;
      scoresByFaction.set(f.id, (scoresByFaction.get(f.id) || 0) + (f.sp || 0) * 0.08);
    }
  }

  const living = state.factions.filter((f) => !f.eliminated);
  for (const f of living) {
    if (isFactionInCheck(state, f.id)) {
      scoresByFaction.set(f.id, (scoresByFaction.get(f.id) || 0) - 0.65);
    }
  }

  const myScore = scoresByFaction.get(refFactionId) || 0;
  let oppMax = 0;
  for (const f of living) {
    if (f.id === refFactionId) continue;
    oppMax = Math.max(oppMax, scoresByFaction.get(f.id) || 0);
  }
  const diff = Number((myScore - oppMax).toFixed(1));
  const clamped = Math.max(-10, Math.min(10, diff));
  const percent = Math.max(5, Math.min(95, 50 + clamped * 4.5));
  const display = diff >= 0 ? `+${diff.toFixed(1)}` : diff.toFixed(1);
  return { score: diff, display, percent };
}

/**
 * Computes material totals and net material advantage badges per faction.
 */
export function computeMaterialSummary(state) {
  const totals = new Map();
  for (const f of state.factions) totals.set(f.id, 0);
  for (const p of state.pieces) {
    if (p.isRoyal) continue;
    totals.set(p.owner, (totals.get(p.owner) || 0) + (PIECE_DEFS[p.type]?.value || 1));
  }
  const summary = {};
  for (const f of state.factions) {
    let bestOpp = 0;
    for (const o of state.factions) {
      if (o.id !== f.id && !o.eliminated) {
        bestOpp = Math.max(bestOpp, totals.get(o.id) || 0);
      }
    }
    const lead = (totals.get(f.id) || 0) - bestOpp;
    summary[f.id] = {
      material: Number((totals.get(f.id) || 0).toFixed(1)),
      lead: lead > 0.5 ? Number(lead.toFixed(1)) : 0,
      captured: state.capturedPieces?.[f.id] || []
    };
  }
  return summary;
}

/**
 * Classifies a played move relative to the engine's top choices (`!!`, `!`, `★`, `?!`, `?`, `??`).
 */
export function classifyPlayedMove(preState, move) {
  if (!preState || !move || preState.rules.antichess) return { badge: '', label: 'Move', cls: 'good', lossPawns: 0 };
  try {
    const ctx = prepareAISearchContext(preState, move.owner, { difficulty: 'tactician', skipPreOrders: true });
    if (ctx.immediate || !ctx.affordableMoves?.length) return { badge: '', label: 'Move', cls: 'good', lossPawns: 0 };

    const smallBoard = !preState.hasCustomGeometry && preState.width <= 12;
    const fastProfile = {
      ...AI_DIFFICULTY_PROFILES.tactician,
      lookaheadK: Math.min(10, ctx.affordableMoves.length),
      secondPlyK: smallBoard ? Math.min(8, ctx.affordableMoves.length) : 0
    };
    const scored = scoreMoveCandidates(
      preState,
      move.owner,
      ctx.affordableMoves,
      ctx.grid,
      ctx.enemyAttacks,
      ctx.supplyNet,
      ctx.visibleSet,
      fastProfile
    );
    if (scored.length === 0) return { badge: '', label: 'Move', cls: 'good', lossPawns: 0 };

    let matchItem = scored.find((s) => {
      if (move.kind === 'drop') return s.move.kind === 'drop' && s.move.dropType === move.dropType && s.move.toX === move.toX && s.move.toY === move.toY;
      return s.move.pieceUid === move.pieceUid && s.move.toX === move.toX && s.move.toY === move.toY;
    });
    if (matchItem && !scored.slice(0, fastProfile.lookaheadK).includes(matchItem)) {
      evaluateCandidateItem(preState, matchItem, 0, move.owner, fastProfile);
      scored.sort((a, b) => b.score - a.score);
    }

    const bestScore = scored[0].score;
    const secondScore = scored[1]?.score ?? bestScore;
    const playedScore = matchItem ? matchItem.score : bestScore - 10;
    const rawDiff = Math.max(0, bestScore - playedScore);
    const lossPawns = playedScore >= 90000 ? 0 : Math.min(9, rawDiff / 10);

    const movedPiece = move.pieceUid ? preState.pieces.find((p) => p.uid === move.pieceUid) : null;
    const movedVal = movedPiece ? (PIECE_DEFS[movedPiece.type]?.value || 1) : 1;
    const victim = move.capturedUid ? preState.pieces.find((p) => p.uid === move.capturedUid) : null;
    const victimVal = victim ? (PIECE_DEFS[victim.type]?.value || 1) : 0;
    const dstAttacked = ctx.enemyAttacks?.has(tileKey(move.toX, move.toY));
    const isSacrifice = dstAttacked && movedVal >= 3 && movedVal > victimVal + 0.5;

    if (lossPawns <= 0.45 && isSacrifice) return { badge: '!!', label: 'Brilliant', cls: 'brilliant', lossPawns: Number(lossPawns.toFixed(2)) };
    if (lossPawns <= 0.25 && (bestScore - secondScore) / 10 >= 1.5) return { badge: '!', label: 'Great Move', cls: 'great', lossPawns: Number(lossPawns.toFixed(2)) };
    if (lossPawns <= 0.35) return { badge: '★', label: 'Best Move', cls: 'best', lossPawns: Number(lossPawns.toFixed(2)) };
    if (lossPawns <= 0.85) return { badge: '✓', label: 'Good', cls: 'good', lossPawns: Number(lossPawns.toFixed(2)) };
    if (lossPawns <= 1.6) return { badge: '?!', label: 'Inaccuracy', cls: 'inaccuracy', lossPawns: Number(lossPawns.toFixed(2)) };
    if (lossPawns <= 3.0) return { badge: '?', label: 'Mistake', cls: 'mistake', lossPawns: Number(lossPawns.toFixed(2)) };
    return { badge: '??', label: 'Blunder', cls: 'blunder', lossPawns: Number(lossPawns.toFixed(2)) };
  } catch {
    return { badge: '', label: 'Move', cls: 'good', lossPawns: 0 };
  }
}

/**
 * Aggregates per-faction accuracy percentages and move quality counts from recorded replay frames.
 */
export function computeAccuracyStats(frames = []) {
  const byFaction = new Map();
  for (let i = 1; i < frames.length; i++) {
    const f = frames[i];
    if (f.plyOwner === null || f.plyOwner === undefined || !f.clsInfo) continue;
    let entry = byFaction.get(f.plyOwner);
    if (!entry) {
      entry = {
        factionId: f.plyOwner,
        moves: 0,
        lossSum: 0,
        brilliant: 0,
        great: 0,
        best: 0,
        good: 0,
        inaccuracy: 0,
        mistake: 0,
        blunder: 0
      };
      byFaction.set(f.plyOwner, entry);
    }
    entry.moves++;
    entry.lossSum += Math.min(8, Math.max(0, Number(f.clsInfo.lossPawns || 0)));
    const cls = f.clsInfo.cls;
    if (cls && cls in entry) entry[cls]++;
  }
  const result = {};
  for (const [fid, e] of byFaction.entries()) {
    const avgLossPawns = e.moves > 0 ? e.lossSum / e.moves : 0;
    const rawAcc = 100 * Math.exp(-0.38 * avgLossPawns);
    result[fid] = {
      ...e,
      accuracy: Math.max(0, Math.min(100, Math.round(rawAcc * 10) / 10))
    };
  }
  return result;
}

export function shouldAIAcceptDraw(state, factionId) {
  const ev = evaluatePosition(state, factionId);
  return ev.score <= 0.6;
}
