/**
 * OmniChess: Grand Wargame — Modular Rules, Vector Move Generator & Victory Engine
 * Handles vector movement, Shogi/Xiangqi/Janggi/Capablanca/Makruk/Horde/Racing Kings/Duck/
 * Classic/Shatranj/Tamerlane/Atomic/Antichess/Crazyhouse/Three-Check/KotH/Chess960 rules,
 * Premoves, Draw rules (3-fold/50-move/insufficient material), Clocks, Openings, and FEN/JSON.
 */

import {
  PIECE_DEFS,
  CARDINAL_DIRS,
  DIAGONAL_DIRS,
  ALL_8_DIRS,
  getRelativeForwardVectors,
  expandLeapOffsets
} from './pieces.js';
import {
  VARIANT_PRESETS,
  createBoardSetup,
  tileKey,
  coordToAlgebraic,
  wrapBoardX,
  getOrthoNeighbors,
  getDiagNeighbors,
  getAllNeighbors,
  getTilesWithinChebyshevRadius
} from './boards.js';
import {
  createDiplomacyState,
  cloneDiplomacyState,
  hasActiveNAP,
  hasSupplyTransit
} from './diplomacy.js';

export const TIME_CONTROLS = Object.freeze({
  unlimited: { id: 'unlimited', baseMs: 0, incMs: 0 },
  bullet_1_0: { id: 'bullet_1_0', baseMs: 60 * 1000, incMs: 0 },
  blitz_3_2: { id: 'blitz_3_2', baseMs: 180 * 1000, incMs: 2000 },
  rapid_10_0: { id: 'rapid_10_0', baseMs: 600 * 1000, incMs: 0 },
  war_30_15: { id: 'war_30_15', baseMs: 1800 * 1000, incMs: 15000 }
});

export const SHOGI_PROMO_MAP = Object.freeze({
  rook: 'dragon_king',
  bishop: 'dragon_horse',
  silver_general: 'gold_general',
  lance: 'gold_general',
  shogi_knight: 'gold_general',
  pawn: 'gold_general'
});

const OPENING_BOOK = Object.freeze([
  ['e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6', 'Sicilian Defense: Najdorf'],
  ['e2e4 c7c5 g1f3 d7d6', 'Sicilian Defense: Open'],
  ['e2e4 c7c5', 'Sicilian Defense'],
  ['e2e4 e7e5 g1f3 b8c6 f1b5 a7a6', 'Ruy Lopez: Morphy Defense'],
  ['e2e4 e7e5 g1f3 b8c6 f1b5', 'Ruy Lopez (Spanish Game)'],
  ['e2e4 e7e5 g1f3 b8c6 f1c4', 'Italian Game'],
  ['e2e4 e7e5 g1f3 b8c6 d2d4', 'Scotch Game'],
  ['e2e4 e7e5 g1f3 g8f6', "Petrov's Defense"],
  ['e2e4 e7e5 g1f3 d7d6', 'Philidor Defense'],
  ['e2e4 e7e5 f2f4', "King's Gambit"],
  ['e2e4 e7e5', "King's Pawn Game"],
  ['e2e4 e7e6', 'French Defense'],
  ['e2e4 c7c6', 'Caro-Kann Defense'],
  ['e2e4 d7d5', 'Scandinavian Defense'],
  ['e2e4 d7d6', 'Pirc Defense'],
  ['e2e4 g8f6', "Alekhine's Defense"],
  ['d2d4 g8f6 c2c4 e7e6 b1c3 f8b4', 'Nimzo-Indian Defense'],
  ['d2d4 g8f6 c2c4 g7g6', "King's Indian Defense"],
  ['d2d4 g8f6 c2c4 c7c5', 'Benoni Defense'],
  ['d2d4 d7d5 c2c4 e7e6', "Queen's Gambit Declined"],
  ['d2d4 d7d5 c2c4 c7c6', 'Slav Defense'],
  ['d2d4 d7d5 c2c4 d5c4', "Queen's Gambit Accepted"],
  ['d2d4 d7d5 c2c4', "Queen's Gambit"],
  ['d2d4 d7d5 c1f4', 'London System'],
  ['d2d4 g8f6 c1f4', 'London System'],
  ['d2d4 f7f5', 'Dutch Defense'],
  ['e2e4 b8c6', 'Nimzowitsch Defense'],
  ['e2e4 g7g6', 'Modern Defense'],
  ['e2e4 b7b6', "Owen's Defense"],
  ['e2e4 e7e5', "King's Pawn Game"],
  ['e2e4', "King's Pawn Opening"],
  ['d2d4 d7d5', "Queen's Pawn Game"],
  ['d2d4 g8f6', 'Indian Defense'],
  ['d2d4 e7e6', 'Horwitz Defense'],
  ['d2d4', "Queen's Pawn Opening"],
  ['c2c4', 'English Opening'],
  ['g1f3', 'Réti Opening'],
  ['f2f4', "Bird's Opening"],
  ['b1c3', 'Dunst Opening']
]);

/**
 * Builds an O(1) 2D lookup grid [y][x] -> piece | null.
 */
export function buildOccupancyGrid(pieces, width, height) {
  const grid = Array.from({ length: height }, () => new Array(width).fill(null));
  for (const p of pieces) {
    if (p.x >= 0 && p.x < width && p.y >= 0 && p.y < height) {
      grid[p.y][p.x] = p;
    }
  }
  return grid;
}

/**
 * Creates a fresh match state from lobby configuration.
 */
export function createMatchState(config) {
  const board = createBoardSetup(config);
  const rules = {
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
    janggi: false,
    palace: false,
    flyingGeneral: false,
    riverBarrier: false,
    makruk: false,
    horde: false,
    racingKings: false,
    duckChess: false,
    fogClassic: false,
    drawRules: true,
    vassalage: false,
    citadels: false,
    logistics: false,
    terrain: false,
    fogOfWar: false,
    castling: true,
    enPassant: true,
    doublePawnStep: true,
    ...(config.rules || {})
  };

  // In Antichess, kings are non-royal
  if (rules.antichess) {
    for (const p of board.pieces) p.isRoyal = false;
  }

  const tc = TIME_CONTROLS[config.timeControlId] || TIME_CONTROLS.unlimited;

  const pockets = {};
  const plannedOrders = {};
  const premoveQueues = {};
  const capturedPieces = {};
  for (const f of board.factions) {
    f.clockMs = tc.baseMs;
    pockets[f.id] = [];
    plannedOrders[f.id] = null;
    premoveQueues[f.id] = [];
    capturedPieces[f.id] = [];
  }

  const isDraft = config.deployment === 'draft';

  const st = {
    presetId: config.presetId || 'classic',
    deployment: config.deployment || 'standard',
    turnMode: config.turnMode || 'round_robin',
    aiDifficulty: config.aiDifficulty || 'tactician',
    timeControl: { ...tc },
    draftBudget: Number(config.draftBudget || 60),
    rules,
    boardId: board.boardId,
    topology: board.topology || 'grid',
    hasCustomGeometry: Boolean(board.hasCustomGeometry),
    circularMeta: board.circularMeta || null,
    width: board.width,
    height: board.height,
    tiles: board.tiles,
    factions: board.factions,
    pieces: board.pieces,
    nextPieceUid: board.nextPieceUid,
    pockets,
    plannedOrders,
    premoveQueues,
    capturedPieces,
    uciMoves: [],
    sanMoves: [],
    initialFen: null,
    positionCounts: {},
    duck: null,
    pendingDuckPlacement: null,
    puzzleMeta: config.puzzleMeta ? { ...config.puzzleMeta } : null,
    mines: [],
    nextMineUid: 1,
    diplomacy: createDiplomacyState(),
    seed: config.seed || Date.now(),
    turnNumber: 1,
    activeFactionIndex: 0,
    phase: isDraft ? 'DRAFT' : (config.turnMode === 'simultaneous' ? 'PLANNING' : 'PLAYING'),
    enPassantTarget: null,
    halfMoveClock: 0,
    winner: null,
    lastAtomicBlast: null,
    history: []
  };

  const initKey = computePositionKey(st);
  st.positionCounts[initKey] = 1;
  if (!st.hasCustomGeometry && st.width <= 26) {
    try {
      st.initialFen = exportMatchFEN(st);
    } catch {
      st.initialFen = null;
    }
  }
  return st;
}

/**
 * Deep-clones minimal mutable simulation state for legality / AI lookahead.
 */
export function cloneMatchState(state) {
  return {
    ...state,
    timeControl: state.timeControl ? { ...state.timeControl } : { id: 'unlimited', baseMs: 0, incMs: 0 },
    factions: state.factions.map((f) => ({ ...f })),
    pieces: state.pieces.map((p) => ({ ...p })),
    pockets: Object.fromEntries(
      Object.entries(state.pockets).map(([k, v]) => [k, [...v]])
    ),
    plannedOrders: { ...state.plannedOrders },
    premoveQueues: Object.fromEntries(
      Object.entries(state.premoveQueues || {}).map(([k, v]) => [k, v.map((q) => ({ ...q }))])
    ),
    capturedPieces: Object.fromEntries(
      Object.entries(state.capturedPieces || {}).map(([k, v]) => [k, [...v]])
    ),
    uciMoves: [...(state.uciMoves || [])],
    sanMoves: [...(state.sanMoves || [])],
    positionCounts: { ...(state.positionCounts || {}) },
    duck: state.duck ? { ...state.duck } : null,
    mines: (state.mines || []).map((m) => ({ ...m })),
    diplomacy: cloneDiplomacyState(state.diplomacy),
    enPassantTarget: state.enPassantTarget ? { ...state.enPassantTarget } : null,
    winner: state.winner ? { ...state.winner } : null
  };
}

function getDirsByName(name, forward) {
  if (name === 'ORTHO') return CARDINAL_DIRS;
  if (name === 'DIAG') return DIAGONAL_DIRS;
  if (name === 'ALL') return ALL_8_DIRS;
  const rel = getRelativeForwardVectors(forward);
  if (name === 'FORWARD') return rel.forward;
  if (name === 'FORWARD_DIAG') return rel.forwardDiag;
  if (name === 'FORWARD_3') return rel.forward3;
  if (name === 'BACKWARD') return rel.backward;
  if (name === 'BACKWARD_DIAG') return rel.backwardDiag;
  if (name === 'LATERAL') return rel.lateral;
  if (name === 'SHOGI_KNIGHT') return rel.shogiKnight;
  return [];
}

function getStarDirsByName(state, tile, piece, faction, dirName) {
  const fVec = faction.forward || { dx: 0, dy: -1 };
  const inOwnSector = tile.sector === faction.id;

  const edgeVec = (lnk) => {
    const nb = state.tiles[lnk.y]?.[lnk.x];
    if (!nb) return -2;
    const dx = nb.cx - tile.cx;
    const dy = nb.cy - tile.cy;
    const len = Math.hypot(dx, dy) || 1;
    return (dx * fVec.dx + dy * fVec.dy) / len;
  };

  let fwdEdges = [];
  let backEdges = [];
  let latEdges = [];
  if (inOwnSector) {
    if (tile.edgeLinks?.[2]) fwdEdges.push({ ...tile.edgeLinks[2], edgeIdx: 2 });
    if (tile.edgeLinks?.[0]) backEdges.push({ ...tile.edgeLinks[0], edgeIdx: 0 });
    for (const e of [1, 3]) {
      if (tile.edgeLinks?.[e]) latEdges.push({ ...tile.edgeLinks[e], edgeIdx: e });
    }
  } else {
    const cands = [];
    for (let e = 0; e < 4; e++) {
      const lnk = tile.edgeLinks?.[e];
      if (!lnk) continue;
      cands.push({ ...lnk, edgeIdx: e, dot: edgeVec(lnk) });
    }
    cands.sort((a, b) => b.dot - a.dot);
    if (cands.length > 0 && cands[0].dot >= 0.3) fwdEdges.push(cands[0]);
    if (cands.length > 1 && cands[cands.length - 1].dot <= -0.3) backEdges.push(cands[cands.length - 1]);
    const used = new Set([...fwdEdges, ...backEdges].map((c) => c.edgeIdx));
    latEdges = cands.filter((c) => !used.has(c.edgeIdx));
  }

  let fwdCorners = [];
  let backCorners = [];
  if (inOwnSector) {
    for (const c of [2, 3]) {
      for (const lnk of tile.diagLinks?.[c] || []) fwdCorners.push({ ...lnk, cornerIdx: c });
    }
    for (const c of [0, 1]) {
      for (const lnk of tile.diagLinks?.[c] || []) backCorners.push({ ...lnk, cornerIdx: c });
    }
  } else {
    for (let c = 0; c < 4; c++) {
      for (const lnk of tile.diagLinks?.[c] || []) {
        const dot = edgeVec(lnk);
        if (dot >= 0.25) fwdCorners.push({ ...lnk, cornerIdx: c });
        else if (dot <= -0.25) backCorners.push({ ...lnk, cornerIdx: c });
      }
    }
  }

  if (dirName === 'FORWARD') return { edges: fwdEdges, corners: [] };
  if (dirName === 'BACKWARD') return { edges: backEdges, corners: [] };
  if (dirName === 'LATERAL') return { edges: latEdges, corners: [] };
  if (dirName === 'FORWARD_DIAG') return { edges: [], corners: fwdCorners };
  if (dirName === 'BACKWARD_DIAG') return { edges: [], corners: backCorners };
  if (dirName === 'FORWARD_3') return { edges: fwdEdges, corners: fwdCorners };
  if (dirName === 'ORTHO') {
    const edges = [];
    for (let e = 0; e < 4; e++) {
      if (tile.edgeLinks?.[e]) edges.push({ ...tile.edgeLinks[e], edgeIdx: e });
    }
    return { edges, corners: [] };
  }
  if (dirName === 'DIAG') {
    const corners = [];
    for (let c = 0; c < 4; c++) {
      for (const lnk of tile.diagLinks?.[c] || []) corners.push({ ...lnk, cornerIdx: c });
    }
    return { edges: [], corners };
  }
  if (dirName === 'ALL') {
    const edges = [];
    for (let e = 0; e < 4; e++) {
      if (tile.edgeLinks?.[e]) edges.push({ ...tile.edgeLinks[e], edgeIdx: e });
    }
    const corners = [];
    for (let c = 0; c < 4; c++) {
      for (const lnk of tile.diagLinks?.[c] || []) corners.push({ ...lnk, cornerIdx: c });
    }
    return { edges, corners };
  }
  return { edges: [], corners: [] };
}

function getStarMovesForPiece(state, piece, grid, opts = {}) {
  const { attacksOnly = false, ignoreBlockers = false } = opts;
  const def = PIECE_DEFS[piece.type];
  const faction = state.factions[piece.owner];
  const { tiles, rules } = state;
  const startTile = tiles[piece.y]?.[piece.x];
  if (!def || !faction || !startTile || !startTile.active) return [];

  const moves = [];
  const isDuckAt = (x, y) => !ignoreBlockers && Boolean(rules.duckChess && state.duck && state.duck.x === x && state.duck.y === y);
  const isPassable = (x, y) => {
    const t = tiles[y]?.[x];
    if (!t || !t.active || isDuckAt(x, y)) return false;
    if (rules.terrain && (t.terrain === 'mountain' || t.terrain === 'river')) return false;
    return true;
  };

  const pushMove = (toX, toY, extra = {}) => {
    if (!isPassable(toX, toY)) return;
    if (rules.palace && faction.palaceTiles?.size > 0 && (piece.type === 'advisor' || piece.isRoyal)) {
      if (!faction.palaceTiles.has(tileKey(toX, toY))) return;
    }
    const target = ignoreBlockers ? null : grid[toY][toX];
    if (target && (target.owner === piece.owner || hasActiveNAP(state, piece.owner, target.owner))) return;
    const tile = tiles[toY][toX];
    if (rules.citadels && tile.type === 'citadel' && piece.isRoyal && tile.citadelOwner === piece.owner && state.presetId === 'tamerlane') {
      return;
    }

    let promotes = false;
    let promoteChoices = null;
    if (def.canPromote && faction.promotionTiles.has(tileKey(toX, toY))) {
      promotes = true;
      promoteChoices = def.promotesTo;
    }

    moves.push({
      kind: extra.kind || 'move',
      pieceUid: piece.uid,
      owner: piece.owner,
      fromX: piece.x,
      fromY: piece.y,
      toX,
      toY,
      isCapture: Boolean(target) || Boolean(extra.enPassantTargetUid),
      capturedUid: target ? target.uid : (extra.enPassantTargetUid || null),
      isLeap: Boolean(extra.isLeap),
      isRanged: Boolean(extra.isRanged),
      arcing: Boolean(extra.arcing),
      spExtra: Number(extra.spExtra || 0),
      promotes,
      promoteChoices,
      castleRookUid: extra.castleRookUid || null,
      castleRookTo: extra.castleRookTo || null,
      enPassantSet: extra.enPassantSet || null,
      enPassantCapture: Boolean(extra.enPassantTargetUid)
    });
  };

  // 1. Topological Slides (with center-seam bending & multi-way center diagonal branching)
  const walkOrthoRay = (startEdge, minDist, maxDist) => {
    let cur = startTile;
    let outEdge = startEdge;
    const visited = new Set([tileKey(cur.x, cur.y)]);
    for (let dist = 1; dist <= maxDist; dist++) {
      const lnk = cur.edgeLinks?.[outEdge];
      if (!lnk) break;
      const nk = tileKey(lnk.x, lnk.y);
      if (visited.has(nk) || !isPassable(lnk.x, lnk.y)) break;
      visited.add(nk);
      const occ = ignoreBlockers ? null : grid[lnk.y][lnk.x];
      const isForest = rules.terrain && tiles[lnk.y][lnk.x].terrain === 'forest';
      if (dist >= minDist) {
        if (!occ) {
          pushMove(lnk.x, lnk.y, { kind: 'slide' });
          if (isForest && !ignoreBlockers) break;
        } else {
          if (occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
            pushMove(lnk.x, lnk.y, { kind: 'slide' });
          }
          break;
        }
      } else if (occ || (isForest && !ignoreBlockers)) {
        break;
      }
      cur = tiles[lnk.y][lnk.x];
      outEdge = (lnk.oppEdge + 2) % 4;
    }
  };

  const walkDiagRay = (startCorner, minDist, maxDist) => {
    const branches = [{
      tile: startTile,
      cornerIdx: startCorner,
      dist: 1,
      visited: new Set([tileKey(startTile.x, startTile.y)])
    }];
    while (branches.length > 0) {
      const b = branches.pop();
      if (b.dist > maxDist) continue;
      const lnks = b.tile.diagLinks?.[b.cornerIdx] || [];
      for (const lnk of lnks) {
        const nk = tileKey(lnk.x, lnk.y);
        if (b.visited.has(nk) || !isPassable(lnk.x, lnk.y)) continue;
        const occ = ignoreBlockers ? null : grid[lnk.y][lnk.x];
        const isForest = rules.terrain && tiles[lnk.y][lnk.x].terrain === 'forest';
        let canContinue = false;
        if (b.dist >= minDist) {
          if (!occ) {
            pushMove(lnk.x, lnk.y, { kind: 'slide' });
            canContinue = !isForest || ignoreBlockers;
          } else if (occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
            pushMove(lnk.x, lnk.y, { kind: 'slide' });
          }
        } else if (!occ && (!isForest || ignoreBlockers)) {
          canContinue = true;
        }
        if (canContinue && b.dist < maxDist) {
          const nextVis = lnks.length > 1 ? new Set(b.visited) : b.visited;
          nextVis.add(nk);
          branches.push({
            tile: tiles[lnk.y][lnk.x],
            cornerIdx: (lnk.oppCorner + 2) % 4,
            dist: b.dist + 1,
            visited: nextVis
          });
        }
      }
    }
  };

  for (const slide of def.vectors.slides) {
    const rel = getStarDirsByName(state, startTile, piece, faction, slide.dirs);
    const minDist = slide.minDist ?? 1;
    const maxDist = slide.maxDist ?? 32;
    for (const e of rel.edges) walkOrthoRay(e.edgeIdx, minDist, maxDist);
    for (const c of rel.corners) walkDiagRay(c.cornerIdx, minDist, maxDist);
  }

  // Cannon (Xiangqi screen capture on Star mesh)
  if (def.vectors.special.includes('cannon_screen')) {
    for (let se = 0; se < 4; se++) {
      let cur = startTile;
      let outEdge = se;
      let screens = 0;
      const visited = new Set([tileKey(cur.x, cur.y)]);
      for (let dist = 1; dist <= 24; dist++) {
        const lnk = cur.edgeLinks?.[outEdge];
        if (!lnk) break;
        const nk = tileKey(lnk.x, lnk.y);
        if (visited.has(nk)) break;
        visited.add(nk);
        const occ = ignoreBlockers ? null : grid[lnk.y][lnk.x];
        const duck = isDuckAt(lnk.x, lnk.y);
        if (screens === 0) {
          if (occ || duck) screens = 1;
          else if (!attacksOnly) pushMove(lnk.x, lnk.y, { kind: 'slide' });
        } else if (occ) {
          if (occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
            pushMove(lnk.x, lnk.y, { kind: 'cannon_capture', isLeap: true });
          }
          break;
        } else if (duck) {
          break;
        }
        cur = tiles[lnk.y][lnk.x];
        outEdge = (lnk.oppEdge + 2) % 4;
      }
    }
  }

  // 2. Topological Leaps ((a,b) walks over blockers across seams)
  const leapSeen = new Set();
  const walkOrthoLeap = (startEdge, major, minor, turnSign) => {
    let cur = startTile;
    let outEdge = startEdge;
    let lastIn = (outEdge + 2) % 4;
    for (let i = 0; i < major; i++) {
      const lnk = cur.edgeLinks?.[outEdge];
      if (!lnk) return;
      cur = tiles[lnk.y][lnk.x];
      lastIn = lnk.oppEdge;
      outEdge = (lnk.oppEdge + 2) % 4;
    }
    if (minor > 0) {
      outEdge = (lastIn + (turnSign > 0 ? 1 : 3)) % 4;
      for (let i = 0; i < minor; i++) {
        const lnk = cur.edgeLinks?.[outEdge];
        if (!lnk) return;
        cur = tiles[lnk.y][lnk.x];
        outEdge = (lnk.oppEdge + 2) % 4;
      }
    }
    const k = tileKey(cur.x, cur.y);
    if (k !== tileKey(piece.x, piece.y) && !leapSeen.has(k)) {
      leapSeen.add(k);
      pushMove(cur.x, cur.y, { kind: 'leap', isLeap: true });
    }
  };

  for (const leap of def.vectors.leaps) {
    if (leap.dirMode === 'SHOGI_KNIGHT') {
      const rel = getStarDirsByName(state, startTile, piece, faction, 'FORWARD');
      for (const e of rel.edges) {
        walkOrthoLeap(e.edgeIdx, 2, 1, 1);
        walkOrthoLeap(e.edgeIdx, 2, 1, -1);
      }
      continue;
    }
    const ax = Math.abs(leap.dx);
    const ay = Math.abs(leap.dy);
    if (ax === ay) {
      // Diagonal Alfil (2,2) / Trireme (1,1)+(2,2)
      for (let c = 0; c < 4; c++) {
        const step1 = startTile.diagLinks?.[c] || [];
        for (const l1 of step1) {
          if (ax === 1) {
            const k1 = tileKey(l1.x, l1.y);
            if (!leapSeen.has(k1)) { leapSeen.add(k1); pushMove(l1.x, l1.y, { kind: 'leap', isLeap: true }); }
          } else {
            const nextC = (l1.oppCorner + 2) % 4;
            for (const l2 of tiles[l1.y][l1.x].diagLinks?.[nextC] || []) {
              const k2 = tileKey(l2.x, l2.y);
              if (!leapSeen.has(k2) && k2 !== tileKey(piece.x, piece.y)) {
                leapSeen.add(k2);
                pushMove(l2.x, l2.y, { kind: 'leap', isLeap: true });
              }
            }
          }
        }
      }
    } else {
      const major = Math.max(ax, ay);
      const minor = Math.min(ax, ay);
      for (let se = 0; se < 4; se++) {
        walkOrthoLeap(se, major, minor, 1);
        if (minor > 0) walkOrthoLeap(se, major, minor, -1);
      }
    }
  }

  // 3. Steps (Pawns, King, Vizier, Cavalry/Logistics step, Forced March double push)
  const stepVisited = new Set();
  for (const step of def.vectors.steps) {
    const rel = getStarDirsByName(state, startTile, piece, faction, step.dirs);
    const maxStep = step.dist || 1;
    for (const e of rel.edges) {
      let cur = startTile;
      let outEdge = e.edgeIdx;
      for (let dist = 1; dist <= maxStep; dist++) {
        const lnk = cur.edgeLinks?.[outEdge];
        if (!lnk || !isPassable(lnk.x, lnk.y)) break;
        const occ = ignoreBlockers ? null : grid[lnk.y][lnk.x];
        const sk = `${step.dirs}_${lnk.x},${lnk.y}`;
        if (!occ) {
          if (step.canMove && !attacksOnly && !stepVisited.has(sk)) {
            stepVisited.add(sk);
            pushMove(lnk.x, lnk.y, { kind: 'step' });
            if (dist === 1 && step.initialDouble && rules.doublePawnStep && !piece.hasMoved) {
              const t1 = tiles[lnk.y][lnk.x];
              const l2 = t1.edgeLinks?.[(lnk.oppEdge + 2) % 4];
              if (l2 && isPassable(l2.x, l2.y) && (!ignoreBlockers ? !grid[l2.y][l2.x] : true)) {
                pushMove(l2.x, l2.y, {
                  kind: 'double_step',
                  enPassantSet: { x: lnk.x, y: lnk.y, victimUid: piece.uid, pawnOwner: piece.owner }
                });
              }
            }
          } else if (step.canCapture && attacksOnly && !step.canMove) {
            pushMove(lnk.x, lnk.y, { kind: 'step' });
          }
        } else {
          if (step.canCapture && occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
            pushMove(lnk.x, lnk.y, { kind: 'step' });
          }
          break;
        }
        cur = tiles[lnk.y][lnk.x];
        outEdge = (lnk.oppEdge + 2) % 4;
      }
    }
    for (const c of rel.corners) {
      if (!isPassable(c.x, c.y)) continue;
      const occ = ignoreBlockers ? null : grid[c.y][c.x];
      const sk = `${step.dirs}_d_${c.x},${c.y}`;
      if (stepVisited.has(sk)) continue;
      stepVisited.add(sk);
      if (!occ) {
        if (step.canMove && !attacksOnly) pushMove(c.x, c.y, { kind: 'step' });
        else if (step.canCapture && attacksOnly && !step.canMove) pushMove(c.x, c.y, { kind: 'step' });
      } else if (step.canCapture && occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
        pushMove(c.x, c.y, { kind: 'step' });
      }
    }
  }

  // 4. Ranged Attacks (Spearman dist 2, Catapult dist 2-3/4)
  for (const rng of def.vectors.ranged) {
    const rel = getStarDirsByName(state, startTile, piece, faction, rng.dirs);
    const maxDist = rng.maxDist + (piece.type === 'catapult' && faction.doctrine === 'siege' ? 1 : 0);
    for (const e of rel.edges) {
      let cur = startTile;
      let outEdge = e.edgeIdx;
      let blocked = false;
      for (let dist = 1; dist <= maxDist; dist++) {
        const lnk = cur.edgeLinks?.[outEdge];
        if (!lnk) break;
        const occ = ignoreBlockers ? null : grid[lnk.y][lnk.x];
        if (dist < rng.minDist) {
          if (!rng.arcing && (occ || (rules.terrain && (tiles[lnk.y][lnk.x].terrain === 'mountain' || tiles[lnk.y][lnk.x].terrain === 'forest')))) {
            blocked = true;
            break;
          }
        } else if (!blocked || rng.arcing) {
          if (occ) {
            if (occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner) && !occ.entrenched) {
              pushMove(lnk.x, lnk.y, { kind: 'ranged', isRanged: true, arcing: rng.arcing, spExtra: rng.spExtra || 0 });
            }
            if (!rng.arcing) break;
          } else if (attacksOnly && isPassable(lnk.x, lnk.y)) {
            pushMove(lnk.x, lnk.y, { kind: 'ranged', isRanged: true, arcing: rng.arcing, spExtra: rng.spExtra || 0 });
          }
        }
        cur = tiles[lnk.y][lnk.x];
        outEdge = (lnk.oppEdge + 2) % 4;
      }
    }
  }

  // 5. Lateral Home-Rank Castling on Star sector outer edge (r === 0)
  if (!attacksOnly && !ignoreBlockers && rules.castling && piece.isRoyal && !piece.hasMoved && startTile.sector === faction.id && piece.y === 0) {
    const enemyAttacks = getAttackedSquareSet(state, piece.owner, grid);
    if (!enemyAttacks.has(tileKey(piece.x, piece.y))) {
      for (const edgeDir of [1, 3]) {
        const path = [];
        let cur = startTile;
        let outEdge = edgeDir;
        let rook = null;
        for (let s = 1; s < 8; s++) {
          const lnk = cur.edgeLinks?.[outEdge];
          if (!lnk || tiles[lnk.y][lnk.x].sector !== faction.id || lnk.y !== 0) break;
          path.push({ x: lnk.x, y: lnk.y });
          const occ = grid[lnk.y][lnk.x];
          if (occ) {
            if (occ.owner === piece.owner && occ.type === 'rook' && !occ.hasMoved) rook = occ;
            break;
          }
          cur = tiles[lnk.y][lnk.x];
          outEdge = (lnk.oppEdge + 2) % 4;
        }
        if (!rook || path.length < 2) continue;
        const stepOut = path.length >= 3 ? 2 : 1;
        const kDest = path[stepOut - 1];
        const rDest = path[stepOut - 2] || startTile;
        const safe = path.slice(0, stepOut).every((sq) => !enemyAttacks.has(tileKey(sq.x, sq.y)));
        if (safe) {
          moves.push({
            kind: 'castle',
            pieceUid: piece.uid,
            owner: piece.owner,
            fromX: piece.x,
            fromY: piece.y,
            toX: kDest.x,
            toY: kDest.y,
            isCapture: false,
            capturedUid: null,
            isLeap: false,
            isRanged: false,
            spExtra: 0,
            promotes: false,
            promoteChoices: null,
            castleRookUid: rook.uid,
            castleRookTo: { x: rDest.x, y: rDest.y }
          });
        }
      }
    }
  }

  return moves;
}

/**
 * Computes pseudo-legal moves for a single piece without check-filtering.
 * @param {object} state
 * @param {object} piece
 * @param {Array<Array<object|null>>} grid
 * @param {object} opts { attacksOnly: boolean, ignoreBlockers: boolean }
 */
export function getPseudoMovesForPiece(state, piece, grid, opts = {}) {
  if (state.topology === 'star') {
    return getStarMovesForPiece(state, piece, grid, opts);
  }

  const { attacksOnly = false, ignoreBlockers = false } = opts;
  const def = PIECE_DEFS[piece.type];
  if (!def) return [];
  const faction = state.factions[piece.owner];
  if (!faction || faction.eliminated) return [];

  const moves = [];
  const { width, height, tiles, rules } = state;
  const isCircular = state.topology === 'circular';
  const wrapX = (x) => (isCircular ? wrapBoardX(state, x) : x);
  const inBounds = (x, y) => {
    if (y < 0 || y >= height) return false;
    const wx = wrapX(x);
    return wx >= 0 && wx < width && tiles[y][wx].active;
  };
  const isDuckAt = (x, y) => !ignoreBlockers && Boolean(rules.duckChess && state.duck && state.duck.x === x && state.duck.y === y);
  const isPassable = (x, y) => {
    if (!inBounds(x, y)) return false;
    const wx = wrapX(x);
    return (
      !isDuckAt(wx, y) &&
      (!rules.terrain || (tiles[y][wx].terrain !== 'mountain' && tiles[y][wx].terrain !== 'river'))
    );
  };

  const isForbiddenOwnCitadel = (tx, ty) => {
    const tile = tiles[ty][tx];
    if (!rules.citadels || tile.type !== 'citadel') return false;
    // In Tamerlane / classic citadel mode, a Royal King cannot enter its own Citadel
    if (piece.isRoyal && tile.citadelOwner === piece.owner && state.presetId === 'tamerlane') {
      return true;
    }
    return false;
  };

  const pushMove = (rawX, toY, extra = {}) => {
    const toX = wrapX(rawX);
    if (!isPassable(toX, toY)) return;
    if (toX === piece.x && toY === piece.y) return;
    if (rules.palace && faction.palaceTiles?.size > 0 && (piece.type === 'advisor' || piece.isRoyal)) {
      if (!faction.palaceTiles.has(tileKey(toX, toY))) return;
    }
    const target = ignoreBlockers ? null : grid[toY][toX];
    if (target && (target.owner === piece.owner || hasActiveNAP(state, piece.owner, target.owner))) return;
    if (isForbiddenOwnCitadel(toX, toY)) return;

    let promotes = false;
    let promoteChoices = null;

    if (rules.shogi) {
      const shogiTarget = SHOGI_PROMO_MAP[piece.type];
      if (shogiTarget && !piece.promotedFrom) {
        const dstInZone = faction.promotionTiles.has(tileKey(toX, toY));
        const srcInZone = faction.promotionTiles.has(tileKey(piece.x, piece.y));
        if (dstInZone || srcInZone) {
          promotes = true;
          const distToEnd = faction.forward.dy < 0 ? toY : (faction.forward.dy > 0 ? height - 1 - toY : 99);
          const forcedLast1 = (piece.type === 'pawn' || piece.type === 'lance') && distToEnd === 0;
          const forcedLast2 = piece.type === 'shogi_knight' && distToEnd <= 1;
          promoteChoices = (forcedLast1 || forcedLast2) ? [shogiTarget] : [shogiTarget, piece.type];
        }
      }
    } else if (def.canPromote && faction.promotionTiles.has(tileKey(toX, toY))) {
      if (!rules.xiangqi && !rules.janggi && !rules.racingKings) {
        promotes = true;
        if (rules.makruk || state.presetId === 'makruk') {
          promoteChoices = ['vizier'];
        } else if (state.boardId === 'capablanca_10x8') {
          promoteChoices = ['queen', 'chancellor', 'archbishop', 'rook', 'bishop', 'knight'];
        } else {
          promoteChoices = def.promotesTo;
        }
      }
    }

    moves.push({
      kind: extra.kind || 'move',
      pieceUid: piece.uid,
      owner: piece.owner,
      fromX: piece.x,
      fromY: piece.y,
      toX,
      toY,
      isCapture: Boolean(target) || Boolean(extra.enPassantTargetUid),
      capturedUid: target ? target.uid : (extra.enPassantTargetUid || null),
      isLeap: Boolean(extra.isLeap),
      isRanged: Boolean(extra.isRanged),
      arcing: Boolean(extra.arcing),
      spExtra: Number(extra.spExtra || 0),
      promotes,
      promoteChoices,
      castleRookUid: extra.castleRookUid || null,
      castleRookTo: extra.castleRookTo || null,
      enPassantSet: extra.enPassantSet || null,
      enPassantCapture: Boolean(extra.enPassantTargetUid)
    });
  };

  // Special Variant Piece Override: Shogi Pawn (1 forward move & capture), Xiangqi/Janggi Soldier, Xiangqi King (Ortho in Palace)
  let customSteps = null;
  if (rules.shogi && piece.type === 'pawn') {
    customSteps = [{ dirs: 'FORWARD', dist: 1, canMove: true, canCapture: true }];
  } else if (rules.xiangqi && piece.type === 'pawn') {
    const crossedRiver = faction.forward.dy < 0 ? piece.y <= Math.floor(height / 2) - 1 : piece.y >= Math.ceil(height / 2);
    customSteps = crossedRiver
      ? [{ dirs: 'FORWARD', dist: 1, canMove: true, canCapture: true }, { dirs: 'LATERAL', dist: 1, canMove: true, canCapture: true }]
      : [{ dirs: 'FORWARD', dist: 1, canMove: true, canCapture: true }];
  } else if (rules.janggi && piece.type === 'pawn') {
    customSteps = [
      { dirs: 'FORWARD', dist: 1, canMove: true, canCapture: true },
      { dirs: 'LATERAL', dist: 1, canMove: true, canCapture: true }
    ];
  } else if (rules.xiangqi && piece.type === 'king') {
    customSteps = [{ dirs: 'ORTHO', dist: 1, canMove: true, canCapture: true }];
  } else if (rules.janggi && piece.type === 'king' && faction.palaceTiles?.size > 0) {
    // Janggi King moves orthogonal + Palace diagonals only when on palace center or corner
    const onCenter = piece.x === 4 && (piece.y === 8 || piece.y === 1);
    const onCorner = (piece.x === 3 || piece.x === 5) && (piece.y === 0 || piece.y === 2 || piece.y === 7 || piece.y === 9);
    customSteps = (onCenter || onCorner)
      ? [{ dirs: 'ALL', dist: 1, canMove: true, canCapture: true }]
      : [{ dirs: 'ORTHO', dist: 1, canMove: true, canCapture: true }];
  }

  // 1. Slides (with minDist/maxDist e.g. Picket minDist:2, plus Forest/Mountain/River terrain)
  for (const slide of def.vectors.slides) {
    const dirs = getDirsByName(slide.dirs, faction.forward);
    const minDist = slide.minDist ?? 1;
    const maxDist = Math.min(slide.maxDist ?? Infinity, isCircular ? width - 1 : Infinity);
    for (const d of dirs) {
      for (let dist = 1; dist <= maxDist; dist++) {
        const nx = wrapX(piece.x + d.dx * dist);
        const ny = piece.y + d.dy * dist;
        if ((nx === piece.x && ny === piece.y) || !isPassable(nx, ny)) break;
        const occ = ignoreBlockers ? null : grid[ny][nx];
        const isForest = rules.terrain && tiles[ny][nx].terrain === 'forest';
        if (dist >= minDist) {
          if (!occ) {
            pushMove(nx, ny, { kind: 'slide' });
            if (isForest && !ignoreBlockers) break; // Forest halts sliding beyond the forest tile
          } else {
            if (occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
              pushMove(nx, ny, { kind: 'slide' });
            }
            break;
          }
        } else if (occ || (isForest && !ignoreBlockers)) {
          // Blocked before reaching minimum distance
          break;
        }
      }
    }
  }

  // 1b. Xiangqi / Janggi Cannon (orthogonal slide on empty squares + capture over EXACTLY 1 intervening screen)
  if (def.vectors.special.includes('cannon_screen')) {
    const maxCannon = isCircular ? width - 1 : Math.max(width, height);
    for (const d of CARDINAL_DIRS) {
      let screens = 0;
      for (let dist = 1; dist < maxCannon; dist++) {
        const nx = wrapX(piece.x + d.dx * dist);
        const ny = piece.y + d.dy * dist;
        if ((nx === piece.x && ny === piece.y) || !inBounds(nx, ny)) break;
        if (rules.terrain && (tiles[ny][nx].terrain === 'mountain' || tiles[ny][nx].terrain === 'river')) break;
        const occ = ignoreBlockers ? null : grid[ny][nx];
        const duckHere = isDuckAt(nx, ny);
        if (screens === 0) {
          if (occ || duckHere) {
            screens = 1;
          } else if (!attacksOnly) {
            pushMove(nx, ny, { kind: 'slide' });
          }
        } else {
          if (occ) {
            if (occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
              pushMove(nx, ny, { kind: 'cannon_capture', isLeap: true });
            }
            break;
          }
          if (duckHere) break;
          if (attacksOnly) {
            pushMove(nx, ny, { kind: 'cannon_attack', isLeap: true });
          }
        }
      }
    }
  }

  // 1c. Xiangqi Elephant (2-step diagonal blocked by eye square + cannot cross center river)
  if (def.vectors.special.includes('eye_blocked_2diag')) {
    const riverEnforced = rules.riverBarrier || (width === 9 && height === 10);
    for (const d of DIAGONAL_DIRS) {
      const ex = piece.x + d.dx;
      const ey = piece.y + d.dy;
      if (!isPassable(ex, ey) || grid[ey][ex]) continue; // Eye square blocked!
      const nx = piece.x + d.dx * 2;
      const ny = piece.y + d.dy * 2;
      if (!isPassable(nx, ny)) continue;
      if (riverEnforced) {
        const staysBottom = faction.forward.dy < 0 && ny >= Math.ceil(height / 2);
        const staysTop = faction.forward.dy > 0 && ny < Math.floor(height / 2);
        if (!staysBottom && !staysTop) continue;
      }
      pushMove(nx, ny, { kind: 'step' });
    }
  }

  // 2. Leaps (ignore blocking pieces)
  for (const leap of def.vectors.leaps) {
    if (leap.dirMode === 'SHOGI_KNIGHT') {
      const sOffsets = getDirsByName('SHOGI_KNIGHT', faction.forward);
      for (const o of sOffsets) {
        const nx = piece.x + o.dx;
        const ny = piece.y + o.dy;
        if (!inBounds(nx, ny)) continue;
        pushMove(nx, ny, { kind: 'leap', isLeap: true });
      }
      continue;
    }
    const offsets = expandLeapOffsets(leap);
    for (const o of offsets) {
      const nx = piece.x + o.dx;
      const ny = piece.y + o.dy;
      if (!inBounds(nx, ny)) continue;
      pushMove(nx, ny, { kind: 'leap', isLeap: true });
    }
  }

  // 3. Steps (King, Vizier, Courier ortho scout, Pawns, Berserker, Catapult step, Baggage Train)
  const stepList = customSteps || def.vectors.steps;
  for (const step of stepList) {
    const dirs = getDirsByName(step.dirs, faction.forward);
    const maxStep = step.dist || 1;
    for (const d of dirs) {
      for (let dist = 1; dist <= maxStep; dist++) {
        const nx = wrapX(piece.x + d.dx * dist);
        const ny = piece.y + d.dy * dist;
        if (!isPassable(nx, ny)) break;
        const occ = ignoreBlockers ? null : grid[ny][nx];

        if (!occ) {
          if (step.canMove && !attacksOnly) {
            pushMove(nx, ny, { kind: 'step' });
            // Initial double pawn push (Horde rank-1 y=7 pawns push 1 or from rank-2 y=6 push 2)
            const canDoubleHere = !(rules.horde && piece.owner === 0 && piece.y === height - 1);
            if (
              dist === 1 &&
              step.initialDouble &&
              rules.doublePawnStep &&
              canDoubleHere &&
              !piece.hasMoved
            ) {
              const nx2 = wrapX(piece.x + d.dx * 2);
              const ny2 = piece.y + d.dy * 2;
              if (isPassable(nx2, ny2) && (ignoreBlockers || !grid[ny2][nx2])) {
                pushMove(nx2, ny2, {
                  kind: 'double_step',
                  enPassantSet: { x: nx, y: ny, victimUid: piece.uid, pawnOwner: piece.owner }
                });
              }
            }
          } else if (step.canCapture && attacksOnly && !step.canMove) {
            // For attack heatmaps (e.g. pawn diagonal threat squares)
            pushMove(nx, ny, { kind: 'step' });
          }
        } else {
          if (step.canCapture && occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
            pushMove(nx, ny, { kind: 'step' });
          }
          break;
        }
      }
    }
  }

  // 4. En Passant (for pawns)
  if (!attacksOnly && !ignoreBlockers && rules.enPassant && def.vectors.special.includes('en_passant') && state.enPassantTarget) {
    const ep = state.enPassantTarget;
    if (ep.pawnOwner !== piece.owner) {
      const diagDirs = getDirsByName('FORWARD_DIAG', faction.forward);
      for (const d of diagDirs) {
        if (wrapX(piece.x + d.dx) === ep.x && piece.y + d.dy === ep.y && !grid[ep.y][ep.x]) {
          pushMove(ep.x, ep.y, {
            kind: 'en_passant',
            enPassantTargetUid: ep.victimUid
          });
        }
      }
    }
  }

  // 5. Ranged Attacks (Spearman dist 2, Catapult dist 2-3 arcing or 4 with Siege Doctrine)
  for (const rng of def.vectors.ranged) {
    const dirs = getDirsByName(rng.dirs, faction.forward);
    const rangeBonus = (piece.type === 'catapult' && faction.doctrine === 'siege') ? 1 : 0;
    const maxDist = rng.maxDist + rangeBonus;
    for (const d of dirs) {
      let blocked = false;
      for (let dist = 1; dist <= maxDist; dist++) {
        const nx = wrapX(piece.x + d.dx * dist);
        const ny = piece.y + d.dy * dist;
        if (!inBounds(nx, ny)) break;
        const occ = ignoreBlockers ? null : grid[ny][nx];

        if (dist < rng.minDist) {
          if (!rng.arcing && (occ || (rules.terrain && (tiles[ny][nx].terrain === 'mountain' || tiles[ny][nx].terrain === 'forest')))) {
            blocked = true;
            break;
          }
          continue;
        }
        if (blocked && !rng.arcing) break;

        if (occ) {
          if (occ.owner !== piece.owner && !hasActiveNAP(state, piece.owner, occ.owner)) {
            // Entrenched targets are immune to ranged fire
            if (!occ.entrenched) {
              pushMove(nx, ny, {
                kind: 'ranged',
                isRanged: true,
                arcing: rng.arcing,
                spExtra: rng.spExtra || 0
              });
            }
          }
          if (!rng.arcing) break;
        } else if (attacksOnly && isPassable(nx, ny)) {
          pushMove(nx, ny, {
            kind: 'ranged',
            isRanged: true,
            arcing: rng.arcing,
            spExtra: rng.spExtra || 0
          });
        }
      }
    }
  }

  // 6. Castling (Classic & Chess960 along faction lateral axis)
  if (
    !attacksOnly &&
    !ignoreBlockers &&
    rules.castling &&
    piece.isRoyal &&
    !piece.hasMoved &&
    (faction.forward.dx === 0 || faction.forward.dy === 0)
  ) {
    // Lateral perpendicular axis
    const lat = { dx: -faction.forward.dy, dy: faction.forward.dx };
    const enemyAttacks = getAttackedSquareSet(state, piece.owner, grid);
    if (!enemyAttacks.has(tileKey(piece.x, piece.y))) {
      for (const dirSign of [1, -1]) {
        const sx = lat.dx * dirSign;
        const sy = lat.dy * dirSign;
        let rook = null;
        const scanPath = [];
        for (let step = 1; step <= (isCircular ? 7 : Math.max(width, height)); step++) {
          const rx = wrapX(piece.x + sx * step);
          const ry = piece.y + sy * step;
          if (!inBounds(rx, ry)) break;
          if (isCircular && tiles[ry][rx].sector !== tiles[piece.y][piece.x].sector) break;
          scanPath.push({ x: rx, y: ry });
          const occ = grid[ry][rx];
          if (occ) {
            if (occ.owner === piece.owner && occ.type === 'rook' && !occ.hasMoved) {
              rook = occ;
            }
            break;
          }
        }
        if (!rook || scanPath.length < 2) continue;

        const stepOut = scanPath.length >= 3 ? 2 : 1;
        const kDestX = wrapX(piece.x + sx * stepOut);
        const kDestY = piece.y + sy * stepOut;
        const rDestX = wrapX(kDestX - sx);
        const rDestY = kDestY - sy;
        if (!inBounds(kDestX, kDestY) || !inBounds(rDestX, rDestY)) continue;

        const isSegClear = (x0, y0, steps) => {
          for (let i = 0; i <= steps; i++) {
            const cx = wrapX(x0 + sx * i);
            const cy = y0 + sy * i;
            const occ = grid[cy]?.[cx];
            if (occ && occ.uid !== piece.uid && occ.uid !== rook.uid) return false;
          }
          return true;
        };
        const rDistSteps = Math.max(1, scanPath.length - stepOut + 1);
        const kClear = isSegClear(piece.x, piece.y, stepOut);
        const safe = !Array.from({ length: stepOut }, (_, idx) => {
          const cx = wrapX(piece.x + sx * (idx + 1));
          const cy = piece.y + sy * (idx + 1);
          return enemyAttacks.has(tileKey(cx, cy));
        }).some(Boolean);

        if (kClear && rDistSteps >= 0 && safe) {
          moves.push({
            kind: 'castle',
            pieceUid: piece.uid,
            owner: piece.owner,
            fromX: piece.x,
            fromY: piece.y,
            toX: kDestX,
            toY: kDestY,
            isCapture: false,
            capturedUid: null,
            isLeap: false,
            isRanged: false,
            spExtra: 0,
            promotes: false,
            promoteChoices: null,
            castleRookUid: rook.uid,
            castleRookTo: { x: rDestX, y: rDestY }
          });
        }
      }
    }
  }

  return moves;
}

/**
 * Returns a Set<"x,y"> of all squares attacked by any living opponent of `defenderFactionId`.
 */
export function getAttackedSquareSet(state, defenderFactionId, existingGrid = null) {
  const grid = existingGrid || buildOccupancyGrid(state.pieces, state.width, state.height);
  const attacked = new Set();
  for (const p of state.pieces) {
    if (p.owner === defenderFactionId || hasActiveNAP(state, p.owner, defenderFactionId)) continue;
    const f = state.factions[p.owner];
    if (!f || f.eliminated) continue;
    const pseudo = getPseudoMovesForPiece(state, p, grid, { attacksOnly: true });
    for (const m of pseudo) {
      attacked.add(tileKey(m.toX, m.toY));
    }
  }
  return attacked;
}

/**
 * Checks whether `factionId` currently has any royal piece in check.
 */
export function isFactionInCheck(state, factionId, existingGrid = null) {
  if (state.rules.antichess) return false;
  const royals = state.pieces.filter((p) => p.owner === factionId && p.isRoyal);
  if (royals.length === 0) return false;
  const attacked = getAttackedSquareSet(state, factionId, existingGrid);
  return royals.some((r) => attacked.has(tileKey(r.x, r.y)));
}

/**
 * Checks whether two enemy Royal pieces face each other directly on an open file (Flying General).
 */
export function hasFlyingGeneralViolation(state, existingGrid = null) {
  const royals = state.pieces.filter((p) => p.isRoyal && !state.factions[p.owner]?.eliminated);
  if (royals.length < 2) return false;
  const grid = existingGrid || buildOccupancyGrid(state.pieces, state.width, state.height);
  for (let i = 0; i < royals.length; i++) {
    for (let j = i + 1; j < royals.length; j++) {
      const a = royals[i];
      const b = royals[j];
      if (a.owner === b.owner || a.x !== b.x) continue;
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      let blocked = false;
      for (let y = minY + 1; y < maxY; y++) {
        if (grid[y][a.x] || (state.rules.duckChess && state.duck && state.duck.x === a.x && state.duck.y === y)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return true;
    }
  }
  return false;
}

/**
 * Generates Crazyhouse / Shogi reserve drop actions from `state.pockets[factionId]`.
 */
export function getCrazyhouseDropMoves(state, factionId, grid) {
  if (!state.rules.crazyhouse) return [];
  const pocket = state.pockets[factionId] || [];
  if (pocket.length === 0) return [];
  const faction = state.factions[factionId];
  const uniqueTypes = [...new Set(pocket)];
  const isShogi = Boolean(state.rules.shogi);
  const enforceNifu = Boolean(state.rules.nifu || isShogi);
  const drops = [];

  // Track unpromoted friendly pawn files for Shogi Nifu check
  const pawnFiles = new Set();
  if (enforceNifu) {
    for (const p of state.pieces) {
      if (p.owner === factionId && p.type === 'pawn' && !p.promotedFrom) {
        pawnFiles.add(p.x);
      }
    }
  }

  for (let y = 0; y < state.height; y++) {
    for (let x = 0; x < state.width; x++) {
      const tile = state.tiles[y][x];
      if (!tile.active || grid[y][x]) continue;
      if (state.rules.duckChess && state.duck && state.duck.x === x && state.duck.y === y) continue;
      if (state.rules.terrain && (tile.terrain === 'mountain' || tile.terrain === 'river')) continue;
      for (const typeId of uniqueTypes) {
        const def = PIECE_DEFS[typeId];
        if (!def) continue;

        if (isShogi) {
          if (enforceNifu && typeId === 'pawn' && pawnFiles.has(x)) continue;
          const distFromFar = faction.forward.dy < 0 ? y : (faction.forward.dy > 0 ? state.height - 1 - y : 99);
          if ((typeId === 'pawn' || typeId === 'lance') && distFromFar === 0) continue;
          if (typeId === 'shogi_knight' && distFromFar <= 1) continue;
        } else if (def.canPromote) {
          // Standard Crazyhouse: pawns cannot drop on promotion rank or back rank
          if (faction.promotionTiles.has(tileKey(x, y))) continue;
          if (faction.backSlots.some((s) => s.x === x && s.y === y)) continue;
        }

        drops.push({
          kind: 'drop',
          dropType: typeId,
          pieceUid: null,
          owner: factionId,
          fromX: x,
          fromY: y,
          toX: x,
          toY: y,
          isCapture: false,
          capturedUid: null,
          isLeap: false,
          isRanged: false,
          spExtra: 0,
          promotes: false,
          promoteChoices: null
        });
      }
    }
  }
  return drops;
}

/**
 * Checks whether executing `action` leaves the moving player's King safe (for check-based modes).
 */
export function isActionLegalForChecks(state, action) {
  const { rules } = state;
  if (rules.antichess || rules.kingCapture || !rules.classicCheckmate) {
    if (rules.flyingGeneral) {
      const sim = cloneMatchState(state);
      applyActionCore(sim, action, { checkEndGame: false });
      if (hasFlyingGeneralViolation(sim)) return false;
    }
    // In Atomic + King Capture, still prevent exploding own last royal unless it's not active
    if (rules.atomic && action.isCapture) {
      const sim = cloneMatchState(state);
      applyActionCore(sim, action, { checkEndGame: false });
      const ownRoyals = sim.pieces.filter((p) => p.owner === action.owner && p.isRoyal);
      if (ownRoyals.length === 0 && !sim.pieces.some((p) => p.owner === action.owner && p.type === 'prince')) {
        return false;
      }
    }
    return true;
  }

  const sim = cloneMatchState(state);
  applyActionCore(sim, action, { checkEndGame: false });

  if (rules.flyingGeneral && hasFlyingGeneralViolation(sim)) {
    return false;
  }

  // Horde side (owner 0) has no royal piece
  const isHordeSide = Boolean(rules.horde && action.owner === 0);
  if (!isHordeSide) {
    const stillHasRoyal = sim.pieces.some((p) => p.owner === action.owner && p.isRoyal);
    if (!stillHasRoyal) return false;
  }

  // In Atomic chess, if your capture explodes the enemy King while yours lives, it's an immediate win!
  if (rules.atomic) {
    const enemyHasRoyal = sim.pieces.some((p) => p.owner !== action.owner && p.isRoyal);
    if (!enemyHasRoyal) return true;
  }

  // In Racing Kings, giving check to ANY side is completely forbidden!
  if (rules.racingKings) {
    for (const f of sim.factions) {
      if (!f.eliminated && isFactionInCheck(sim, f.id)) return false;
    }
    return true;
  }

  if (isHordeSide) return true;
  return !isFactionInCheck(sim, action.owner);
}

/**
 * Returns all legal board moves + Crazyhouse drops for `factionId`.
 * Applies Antichess mandatory capture filtering when enabled.
 */
export function getLegalActionsForFaction(state, factionId) {
  const faction = state.factions[factionId];
  if (!faction || faction.eliminated) return [];

  const grid = buildOccupancyGrid(state.pieces, state.width, state.height);
  const raw = [];

  for (const piece of state.pieces) {
    if (piece.owner !== factionId) continue;
    const pseudo = getPseudoMovesForPiece(state, piece, grid);
    for (const m of pseudo) {
      if (isActionLegalForChecks(state, m)) raw.push(m);
    }
  }

  const drops = getCrazyhouseDropMoves(state, factionId, grid);
  for (const d of drops) {
    if (isActionLegalForChecks(state, d)) raw.push(d);
  }

  // Antichess: captures are strictly mandatory if any exist
  if (state.rules.antichess) {
    const captures = raw.filter((m) => m.isCapture);
    if (captures.length > 0) return captures;
  }

  return raw;
}

/**
 * Returns legal actions filtered for a single piece (respecting Antichess mandatory capture).
 */
export function getLegalMovesForPiece(state, pieceUid) {
  const piece = state.pieces.find((p) => p.uid === pieceUid);
  if (!piece) return [];
  const all = getLegalActionsForFaction(state, piece.owner);
  return all.filter((m) => m.pieceUid === pieceUid);
}

/**
 * Executes an action cleanly onto `state` (mutates `state`), returning a rich event summary.
 */
export function applyActionCore(state, action, opts = { checkEndGame: true }) {
  const { rules } = state;
  const faction = state.factions[action.owner];
  const events = {
    captured: [],
    blasted: [],
    promotedTo: null,
    princeAscended: [],
    eliminatedFactions: [],
    vassalized: [],
    checkTargets: [],
    notation: '',
    atomicBlastCenter: null
  };

  state.lastActorId = action.owner;
  state.lastAtomicBlast = null;
  let capturedPiece = null;

  if (action.kind === 'drop') {
    const idx = state.pockets[action.owner].indexOf(action.dropType);
    if (idx >= 0) state.pockets[action.owner].splice(idx, 1);
    const newPiece = {
      uid: `p${state.nextPieceUid++}`,
      type: action.dropType,
      owner: action.owner,
      x: action.toX,
      y: action.toY,
      hasMoved: true,
      entrenched: false,
      forcedMarch: false,
      promotedFrom: null,
      isRoyal: false
    };
    state.pieces.push(newPiece);
    state.enPassantTarget = null;
    state.halfMoveClock++;
    events.notation = `${PIECE_DEFS[action.dropType].shortCode}@${coordToAlgebraic(action.toX, action.toY, state.height)}`;
  } else {
    const piece = state.pieces.find((p) => p.uid === action.pieceUid);
    if (!piece) return events;
    const def = PIECE_DEFS[piece.type];

    // Capture handling
    if (action.capturedUid) {
      const capIdx = state.pieces.findIndex((p) => p.uid === action.capturedUid);
      if (capIdx >= 0) {
        capturedPiece = state.pieces[capIdx];
        state.pieces.splice(capIdx, 1);
        events.captured.push(capturedPiece);
        if (!state.capturedPieces) state.capturedPieces = {};
        if (!state.capturedPieces[action.owner]) state.capturedPieces[action.owner] = [];
        state.capturedPieces[action.owner].push(capturedPiece.type);
      }
    }

    // Move piece unless ranged capture without moving (Spearman / Catapult)
    if (!action.isRanged) {
      piece.x = action.toX;
      piece.y = action.toY;
      piece.hasMoved = true;
      piece.entrenched = false; // Moving clears Entrench fortification
    }

    // Castling rook relocation
    if (action.kind === 'castle' && action.castleRookUid) {
      const rook = state.pieces.find((p) => p.uid === action.castleRookUid);
      if (rook) {
        rook.x = action.castleRookTo.x;
        rook.y = action.castleRookTo.y;
        rook.hasMoved = true;
        rook.entrenched = false;
      }
    }

    // Promotion (handles declining optional Shogi promotion when targetType === piece.type)
    if (action.promotes && !action.isRanged) {
      const targetType = action.promoteTo || (action.promoteChoices && action.promoteChoices[0]) || 'queen';
      if (targetType !== piece.type) {
        piece.promotedFrom = piece.promotedFrom || piece.type;
        piece.type = targetType;
        events.promotedTo = targetType;
      }
    }

    // Crazyhouse pocket absorption (non-Atomic)
    if (rules.crazyhouse && capturedPiece && !rules.atomic && capturedPiece.type !== 'decoy_king') {
      const pocketType = capturedPiece.promotedFrom || capturedPiece.type;
      if (PIECE_DEFS[pocketType] && !capturedPiece.isRoyal) {
        state.pockets[action.owner].push(pocketType);
      }
    }

    // Atomic Chess 3×3 explosion on any capture
    if (rules.atomic && capturedPiece) {
      const bx = action.toX;
      const by = action.toY;
      events.atomicBlastCenter = { x: bx, y: by };
      state.lastAtomicBlast = { x: bx, y: by, timestamp: Date.now() };

      // Capturing piece itself is destroyed on impact (unless ranged, which stayed back!)
      if (!action.isRanged) {
        const selfIdx = state.pieces.findIndex((p) => p.uid === piece.uid);
        if (selfIdx >= 0) {
          events.blasted.push(state.pieces[selfIdx]);
          state.pieces.splice(selfIdx, 1);
        }
      }

      // Collateral blast destroys all non-pawn units within topology radius <= 1
      const blastKeys = new Set(getTilesWithinChebyshevRadius(state, bx, by, 1).map((t) => tileKey(t.x, t.y)));
      for (let i = state.pieces.length - 1; i >= 0; i--) {
        const other = state.pieces[i];
        if (blastKeys.has(tileKey(other.x, other.y))) {
          const oDef = PIECE_DEFS[other.type];
          const isPawn = oDef && oDef.branch === 'infantry' && oDef.canPromote && other.type.startsWith('pawn');
          if (!isPawn) {
            events.blasted.push(other);
            state.pieces.splice(i, 1);
          }
        }
      }
    }

    // Sapper Mine detonation when stepping onto an enemy armed mine
    if (opts.checkEndGame && !action.isRanged && state.mines && state.mines.length > 0) {
      const mIdx = state.mines.findIndex(
        (m) =>
          m.x === piece.x &&
          m.y === piece.y &&
          m.owner !== piece.owner &&
          !hasActiveNAP(state, piece.owner, m.owner)
      );
      if (mIdx >= 0) {
        const mine = state.mines[mIdx];
        state.mines.splice(mIdx, 1);
        events.mineTriggered = {
          x: piece.x,
          y: piece.y,
          victimUid: piece.uid,
          victimType: piece.type,
          mineOwner: mine.owner,
          royalStun: piece.isRoyal
        };
        if (piece.isRoyal) {
          faction.sp = Math.max(-3, faction.sp - 4);
        } else {
          const pIdx = state.pieces.findIndex((p) => p.uid === piece.uid);
          if (pIdx >= 0) {
            events.captured.push(state.pieces[pIdx]);
            state.pieces.splice(pIdx, 1);
          }
        }
      }
    }

    // En Passant tracking
    state.enPassantTarget = action.enPassantSet ? { ...action.enPassantSet } : null;

    if (capturedPiece || def.branch === 'infantry') state.halfMoveClock = 0;
    else state.halfMoveClock++;

    if (!state.uciMoves) state.uciMoves = [];
    if (state.width <= 26) {
      const uci = `${String.fromCharCode(97 + action.fromX)}${state.height - action.fromY}${String.fromCharCode(97 + action.toX)}${state.height - action.toY}`;
      state.uciMoves.push(uci);
    }

    const fromStr = coordToAlgebraic(action.fromX, action.fromY, state.height);
    const toStr = coordToAlgebraic(action.toX, action.toY, state.height);
    const sep = action.isRanged ? '⚡' : (capturedPiece ? '×' : '→');
    const promoStr = events.promotedTo ? `=${PIECE_DEFS[events.promotedTo].shortCode}` : '';
    events.notation =
      action.kind === 'castle'
        ? `O-O (${fromStr}→${toStr})`
        : `${def.shortCode} ${fromStr}${sep}${toStr}${promoStr}`;
  }

  // Check Prince royal inheritance across all affected factions
  for (const f of state.factions) {
    if (f.eliminated) continue;
    const hasRoyal = state.pieces.some((p) => p.owner === f.id && p.isRoyal);
    if (!hasRoyal && !rules.antichess) {
      const prince = state.pieces.find((p) => p.owner === f.id && p.type === 'prince');
      if (prince) {
        prince.isRoyal = true;
        events.princeAscended.push({ factionId: f.id, pieceUid: prince.uid });
      }
    }
  }

  if (opts.checkEndGame) {
    evaluatePostMoveState(state, action, events);
    if (rules.duckChess && state.phase !== 'GAME_OVER' && !opts.skipDuck) {
      state.pendingDuckPlacement = action.owner;
    }
  }

  return events;
}

/**
 * Handles eliminations, Vassalage, Citadels, KotH, Racing Kings, Three-Check, Shatranj, Draws & Victory detection.
 */
export function evaluatePostMoveState(state, action, events) {
  const { rules } = state;
  const actorId = action.owner;
  const actorFaction = state.factions[actorId];

  // 1. Antichess win: moving faction has 0 pieces left
  if (rules.antichess) {
    const actorCount = state.pieces.filter((p) => p.owner === actorId).length;
    if (actorCount === 0) {
      state.winner = { factionId: actorId, reason: 'Antichess Elimination (All pieces sacrificed)' };
      state.phase = 'GAME_OVER';
      return;
    }
  }

  // 2. King of the Hill win
  if (rules.kingOfTheHill && !rules.antichess) {
    const kingOnHill = state.pieces.find(
      (p) => p.owner === actorId && p.isRoyal && state.tiles[p.y][p.x].type === 'hill'
    );
    if (kingOnHill) {
      state.winner = { factionId: actorId, reason: 'King of the Hill Summit!' };
      state.phase = 'GAME_OVER';
      return;
    }
  }

  // 2b. Racing Kings win (first King to reach rank 8 / y === 0)
  if (rules.racingKings) {
    const reachedGoal = state.pieces.find(
      (p) => p.owner === actorId && p.isRoyal && p.y === 0
    );
    if (reachedGoal) {
      state.winner = { factionId: actorId, reason: 'Racing Kings — Reached Rank 8 First!' };
      state.phase = 'GAME_OVER';
      return;
    }
  }

  // 3. Citadel Conquest (entering an opponent's Citadel with a Royal piece)
  if (rules.citadels && !rules.antichess) {
    const conqueringKing = state.pieces.find((p) => {
      if (p.owner !== actorId || !p.isRoyal) return false;
      const tile = state.tiles[p.y][p.x];
      return tile.type === 'citadel' && tile.citadelOwner !== null && tile.citadelOwner !== actorId;
    });
    if (conqueringKing) {
      const victimId = state.tiles[conqueringKing.y][conqueringKing.x].citadelOwner;
      if (state.factions.filter((f) => !f.eliminated).length <= 2) {
        state.winner = { factionId: actorId, reason: 'Citadel Conquest!' };
        state.phase = 'GAME_OVER';
        return;
      } else if (victimId !== null && !state.factions[victimId].eliminated) {
        eliminateFaction(state, victimId, actorId, events, 'Citadel Captured');
      }
    }
  }

  // 4. Royal Loss / Horde Total Pawn Loss / Shatranj Bare King check on every opponent
  for (const f of state.factions) {
    if (f.id === actorId || f.eliminated) continue;

    if (rules.horde && f.id === 0) {
      const count = state.pieces.filter((p) => p.owner === 0).length;
      if (count === 0) {
        eliminateFaction(state, 0, actorId, events, 'Horde Eliminated (All pawns captured)');
        continue;
      }
    } else if (!rules.antichess) {
      const hasRoyal = state.pieces.some((p) => p.owner === f.id && p.isRoyal);
      if (!hasRoyal) {
        eliminateFaction(state, f.id, actorId, events, 'Royal Commander Fallen');
        continue;
      }
    } else {
      const count = state.pieces.filter((p) => p.owner === f.id).length;
      if (count === 0) {
        state.winner = { factionId: f.id, reason: 'Antichess Elimination!' };
        state.phase = 'GAME_OVER';
        return;
      }
    }

    // Shatranj Bare King check (only King left, no other pieces)
    if (rules.shatranj) {
      const fPieces = state.pieces.filter((p) => p.owner === f.id);
      if (fPieces.length === 1 && fPieces[0].isRoyal) {
        const actorPieces = state.pieces.filter((p) => p.owner === actorId);
        if (actorPieces.length > 1) {
          eliminateFaction(state, f.id, actorId, events, 'Shatranj Bare King');
          continue;
        }
      }
    }

    // Three-Check tracking
    if (!rules.antichess && isFactionInCheck(state, f.id)) {
      events.checkTargets.push(f.id);
      f.checksReceived++;
      actorFaction.checksDelivered++;
      if (rules.threeCheck && actorFaction.checksDelivered >= 3) {
        if (state.factions.filter((x) => !x.eliminated).length <= 2) {
          state.winner = { factionId: actorId, reason: 'Three-Check Victory!' };
          state.phase = 'GAME_OVER';
          return;
        } else if (f.checksReceived >= 3) {
          eliminateFaction(state, f.id, actorId, events, 'Three-Check Broken');
        }
      }
    }
  }

  // 5. Check remaining active factions
  const survivors = state.factions.filter((f) => !f.eliminated);
  if (survivors.length === 1) {
    state.winner = { factionId: survivors[0].id, reason: 'Total Hegemony — Last Faction Standing!' };
    state.phase = 'GAME_OVER';
    return;
  }

  // 6. Standard Draw Detection (50-Move, Threefold Repetition, Insufficient Material)
  if (!rules.duckChess) {
    recordPositionAndCheckDraws(state);
  }
}

/**
 * Eliminates a defeated faction and applies Vassalage takeover if enabled.
 */
export function eliminateFaction(state, victimId, conquerorId, events, reason) {
  const victim = state.factions[victimId];
  const conqueror = state.factions[conquerorId];
  if (!victim || victim.eliminated) return;

  victim.eliminated = true;
  events.eliminatedFactions.push({ factionId: victimId, by: conquerorId, reason });

  if (state.rules.vassalage && conqueror && !conqueror.eliminated) {
    victim.vassalOf = conquerorId;
    // Transfer half of SP & all surviving non-royal pieces to conqueror
    const tribute = Math.floor(victim.sp * 0.5);
    conqueror.sp = Math.min(conqueror.maxSp, conqueror.sp + tribute);
    victim.sp = 0;

    let transferred = 0;
    for (let i = state.pieces.length - 1; i >= 0; i--) {
      const p = state.pieces[i];
      if (p.owner !== victimId) continue;
      if (p.isRoyal) {
        state.pieces.splice(i, 1);
      } else {
        p.owner = conquerorId;
        p.vassalOrigin = victimId;
        transferred++;
      }
    }
    // Reclaim any citadels owned by victim
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        if (state.tiles[y][x].citadelOwner === victimId) {
          state.tiles[y][x].citadelOwner = conquerorId;
        }
      }
    }
    events.vassalized.push({ victimId, conquerorId, unitsTransferred: transferred, tribute });
  } else {
    // Purge remaining pieces
    state.pieces = state.pieces.filter((p) => p.owner !== victimId);
  }
}

/**
 * Checks whether the upcoming active faction has any legal move (Checkmate / Stalemate).
 */
export function checkTurnAvailability(state, factionId) {
  const faction = state.factions[factionId];
  if (!faction || faction.eliminated) return { status: 'eliminated', moves: [] };

  const legalMoves = getLegalActionsForFaction(state, factionId);
  if (legalMoves.length > 0) return { status: 'ok', moves: legalMoves };

  // Zero legal moves!
  if (state.rules.antichess) {
    state.winner = { factionId, reason: 'Antichess Victory (No legal moves left)' };
    state.phase = 'GAME_OVER';
    return { status: 'antichess_win', moves: [] };
  }

  const inCheck = isFactionInCheck(state, factionId);
  const survivors = state.factions.filter((f) => !f.eliminated && f.id !== factionId);

  if (inCheck) {
    if (survivors.length === 1) {
      state.winner = { factionId: survivors[0].id, reason: 'Checkmate!' };
      state.phase = 'GAME_OVER';
      return { status: 'checkmate', moves: [] };
    }
    // Multiplayer elimination on checkmate
    const conqueror = (state.lastActorId !== undefined && !state.factions[state.lastActorId]?.eliminated && state.lastActorId !== factionId)
      ? state.lastActorId
      : (survivors[0]?.id ?? factionId);
    const dummyEvents = { eliminatedFactions: [], vassalized: [] };
    eliminateFaction(state, factionId, conqueror, dummyEvents, 'Checkmated');
    return { status: 'eliminated_checkmate', moves: [], events: dummyEvents };
  } else {
    if (state.rules.shatranj && survivors.length === 1) {
      state.winner = { factionId: survivors[0].id, reason: 'Shatranj Stalemate Victory!' };
      state.phase = 'GAME_OVER';
      return { status: 'stalemate_win', moves: [] };
    }
    if (survivors.length <= 1) {
      state.winner = { factionId: null, reason: 'Stalemate Draw' };
      state.phase = 'GAME_OVER';
      return { status: 'stalemate_draw', moves: [] };
    }
    // In 3-8 player games, stalemated player passes or forfeits turn
    return { status: 'stalemate_skip', moves: [] };
  }
}

/**
 * Computes Fog of War visibility Set<"x,y"> for `viewerFactionId`.
 * Includes Chebyshev radius 2 around friendly/allied pieces & Citadels,
 * active BFS supply tiles, and friendly move/attack rays.
 */
export function computeVisibilitySet(state, viewerFactionId, supplyTiles = null) {
  const visible = new Set();
  const { width, height, tiles, pieces } = state;
  const grid = buildOccupancyGrid(pieces, width, height);

  const revealRadius2 = (cx, cy) => {
    for (const sq of getTilesWithinChebyshevRadius(state, cx, cy, 2)) {
      visible.add(tileKey(sq.x, sq.y));
    }
  };

  if (state.rules.fogClassic) {
    for (const p of pieces) {
      const isAllied =
        p.owner === viewerFactionId ||
        hasActiveNAP(state, viewerFactionId, p.owner) ||
        hasSupplyTransit(state, viewerFactionId, p.owner);
      if (!isAllied) continue;
      visible.add(tileKey(p.x, p.y));
      if (p.owner === viewerFactionId) {
        const pseudo = getPseudoMovesForPiece(state, p, grid, { attacksOnly: false });
        for (const m of pseudo) visible.add(tileKey(m.toX, m.toY));
      }
    }
    return visible;
  }

  for (const p of pieces) {
    const isAllied =
      p.owner === viewerFactionId ||
      hasActiveNAP(state, viewerFactionId, p.owner) ||
      hasSupplyTransit(state, viewerFactionId, p.owner);
    if (!isAllied) continue;
    revealRadius2(p.x, p.y);

    if (p.owner === viewerFactionId) {
      const pseudo = getPseudoMovesForPiece(state, p, grid, { attacksOnly: false });
      for (const m of pseudo) {
        visible.add(tileKey(m.toX, m.toY));
      }
    }
  }

  if (state.rules.citadels) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = tiles[y][x];
        if (t.active && t.type === 'citadel' && t.citadelOwner === viewerFactionId) {
          revealRadius2(x, y);
        }
      }
    }
  }

  if (supplyTiles) {
    for (const k of supplyTiles) visible.add(k);
  }

  return visible;
}

// ======================== DUCK CHESS ENGINE ========================
export function getLegalDuckSquares(state) {
  if (!state.rules.duckChess) return [];
  const grid = buildOccupancyGrid(state.pieces, state.width, state.height);
  const out = [];
  for (let y = 0; y < state.height; y++) {
    for (let x = 0; x < state.width; x++) {
      const t = state.tiles[y][x];
      if (!t.active || grid[y][x]) continue;
      if (state.rules.terrain && (t.terrain === 'mountain' || t.terrain === 'river')) continue;
      if (state.duck && state.duck.x === x && state.duck.y === y) continue;
      out.push({ x, y });
    }
  }
  return out;
}

export function applyDuckPlacement(state, factionId, x, y) {
  if (!state.rules.duckChess || state.pendingDuckPlacement !== factionId) {
    return { ok: false, error: 'Duck placement is not active for this faction.' };
  }
  const legal = getLegalDuckSquares(state);
  if (!legal.some((sq) => sq.x === x && sq.y === y)) {
    return { ok: false, error: 'Invalid Duck square (must be empty active tile and not current Duck position).' };
  }
  state.duck = { x, y };
  state.pendingDuckPlacement = null;
  recordPositionAndCheckDraws(state);
  return {
    ok: true,
    notation: `🦆 Duck → ${coordToAlgebraic(x, y, state.height)}`
  };
}

// ======================== DRAW DETECTION (3-FOLD / 50-MOVE / INSUFFICIENT MATERIAL) ========================
export function computePositionKey(state) {
  const piecesKey = [...state.pieces]
    .sort((a, b) => a.owner - b.owner || a.type.localeCompare(b.type) || a.x - b.x || a.y - b.y)
    .map((p) => `${p.owner}:${p.type}:${p.x},${p.y}:${p.hasMoved ? 1 : 0}`)
    .join('|');
  const pocketKey = Object.entries(state.pockets || {})
    .map(([fid, arr]) => `${fid}=${[...arr].sort().join(',')}`)
    .join(';');
  const ep = state.enPassantTarget ? `${state.enPassantTarget.x},${state.enPassantTarget.y}` : '-';
  const dk = state.duck ? `${state.duck.x},${state.duck.y}` : '-';
  return `${state.activeFactionIndex}#${piecesKey}#${pocketKey}#${ep}#${dk}`;
}

export function hasInsufficientMaterial(state) {
  if (state.rules.antichess || state.rules.horde || state.rules.racingKings || state.rules.logistics) {
    return false;
  }
  const pocketCount = Object.values(state.pockets || {}).reduce((acc, a) => acc + (a?.length || 0), 0);
  if (pocketCount > 0) return false;

  const nonRoyals = state.pieces.filter((p) => !p.isRoyal && p.type !== 'decoy_king');
  if (nonRoyals.length === 0) return true; // K vs K
  if (nonRoyals.length === 1) {
    const t = nonRoyals[0].type;
    if (t === 'bishop' || t === 'knight' || t === 'vizier' || t === 'alfil' || t === 'advisor') {
      return true; // K+B vs K, K+N vs K
    }
  }
  if (nonRoyals.length === 2 && nonRoyals[0].type === 'bishop' && nonRoyals[1].type === 'bishop' && nonRoyals[0].owner !== nonRoyals[1].owner) {
    const c1 = (nonRoyals[0].x + nonRoyals[0].y) % 2;
    const c2 = (nonRoyals[1].x + nonRoyals[1].y) % 2;
    if (c1 === c2) return true; // Opposite sides with same-colored Bishops
  }
  return false;
}

export function checkDrawConditions(state) {
  if (state.rules.drawRules === false) return null;
  const survivors = state.factions.filter((f) => !f.eliminated);
  if (survivors.length > 2) return null;

  if (state.halfMoveClock >= 100) {
    return 'Draw by 50-Move Rule';
  }
  const key = computePositionKey(state);
  if ((state.positionCounts?.[key] || 0) >= 3) {
    return 'Draw by Threefold Repetition';
  }
  if (hasInsufficientMaterial(state)) {
    return 'Draw by Insufficient Material';
  }
  return null;
}

export function recordPositionAndCheckDraws(state) {
  if (!state.positionCounts) state.positionCounts = {};
  const key = computePositionKey(state);
  state.positionCounts[key] = (state.positionCounts[key] || 0) + 1;
  const reason = checkDrawConditions(state);
  if (reason && state.phase !== 'GAME_OVER') {
    state.winner = { factionId: null, reason };
    state.phase = 'GAME_OVER';
    return reason;
  }
  return null;
}

// ======================== PREMOVES & MULTI-PREMOVES ========================
export function getPremovePseudoMovesForPiece(state, factionId, queue = [], pieceUid) {
  const sim = cloneMatchState(state);
  for (const pm of queue) {
    if (pm.kind === 'drop') {
      sim.pieces.push({
        uid: `pm_${pm.toX}_${pm.toY}`,
        type: pm.dropType,
        owner: factionId,
        x: pm.toX,
        y: pm.toY,
        hasMoved: true,
        isRoyal: false
      });
    } else {
      const p = sim.pieces.find((u) => u.uid === pm.pieceUid && u.owner === factionId);
      if (p) {
        p.x = pm.toX;
        p.y = pm.toY;
        p.hasMoved = true;
      }
    }
  }

  const piece = sim.pieces.find((p) => p.uid === pieceUid && p.owner === factionId);
  if (!piece) return [];
  const def = PIECE_DEFS[piece.type];
  const faction = sim.factions[factionId];
  if (!def || !faction) return [];

  const emptyGrid = Array.from({ length: sim.height }, () => new Array(sim.width).fill(null));
  const raw = getPseudoMovesForPiece(sim, piece, emptyGrid, { attacksOnly: false, ignoreBlockers: true });
  const seen = new Set();
  const moves = [];
  for (const m of raw) {
    if (m.toX === piece.x && m.toY === piece.y) continue;
    const k = tileKey(m.toX, m.toY);
    if (seen.has(k)) continue;
    seen.add(k);
    moves.push({
      kind: m.kind || 'premove',
      pieceUid: piece.uid,
      owner: factionId,
      fromX: piece.x,
      fromY: piece.y,
      toX: m.toX,
      toY: m.toY,
      promotes: Boolean(def.canPromote && faction.promotionTiles.has(k)),
      promoteChoices: def.promotesTo
    });
  }
  return moves;
}

export function queuePremove(state, factionId, premove) {
  if (!state.premoveQueues) state.premoveQueues = {};
  if (!state.premoveQueues[factionId]) state.premoveQueues[factionId] = [];
  state.premoveQueues[factionId].push({ ...premove });
  return state.premoveQueues[factionId];
}

export function clearPremoveQueue(state, factionId) {
  if (state.premoveQueues) state.premoveQueues[factionId] = [];
}

export function popAndValidatePremove(state, factionId, filterFn = null) {
  const queue = state.premoveQueues?.[factionId];
  if (!queue || queue.length === 0) return { ok: false, empty: true };
  const pm = queue.shift();
  let legal = getLegalActionsForFaction(state, factionId);
  if (filterFn) legal = legal.filter(filterFn);

  const match = legal.find((m) => {
    if (pm.kind === 'drop') return m.kind === 'drop' && m.dropType === pm.dropType && m.toX === pm.toX && m.toY === pm.toY;
    return m.pieceUid === pm.pieceUid && m.toX === pm.toX && m.toY === pm.toY;
  });

  if (!match) {
    // Invalidate remaining queued premoves when sequence breaks
    state.premoveQueues[factionId] = [];
    return { ok: false, invalidated: true };
  }
  const action = { ...match };
  if (action.promotes) {
    action.promoteTo = pm.promoteTo || (action.promoteChoices?.[0] || 'queen');
  }
  return { ok: true, action };
}

// ======================== CHESS CLOCKS & TIME CONTROLS ========================
export function tickFactionClock(state, factionId, deltaMs) {
  if (!state || state.phase !== 'PLAYING' || !state.timeControl || state.timeControl.id === 'unlimited') {
    return { flagged: false };
  }
  const faction = state.factions[factionId];
  if (!faction || faction.eliminated) return { flagged: false };

  faction.clockMs = Math.max(0, (faction.clockMs ?? state.timeControl.baseMs) - Math.max(0, deltaMs));
  if (faction.clockMs > 0) return { flagged: false };

  const survivors = state.factions.filter((f) => !f.eliminated && f.id !== factionId);
  if (survivors.length <= 1) {
    state.winner = {
      factionId: survivors[0]?.id ?? null,
      reason: 'Time Flag-Fall Victory!'
    };
    state.phase = 'GAME_OVER';
    return { flagged: true, winner: state.winner };
  }

  const dummyEvents = { eliminatedFactions: [], vassalized: [] };
  eliminateFaction(state, factionId, survivors[0].id, dummyEvents, 'Time Flag-Fall');
  return { flagged: true, eliminated: factionId };
}

export function applyClockIncrement(state, factionId) {
  if (!state || !state.timeControl || state.timeControl.id === 'unlimited') return 0;
  const faction = state.factions[factionId];
  if (!faction || faction.eliminated) return 0;
  faction.clockMs = (faction.clockMs || 0) + (state.timeControl.incMs || 0);
  return state.timeControl.incMs || 0;
}

// ======================== OPENING DETECTOR & FEN / JSON ========================
export function detectOpening(state) {
  if (!state) return '';
  if (state.presetId === 'shogi' && state.uciMoves?.length > 0) {
    const m0 = state.uciMoves[0];
    if (m0.startsWith('g8') || m0.startsWith('h8')) return 'Static Rook (Ibisha)';
    if (m0.startsWith('c7')) return 'Quick Fortress / Yagura';
    return 'Shogi Opening';
  }
  if ((state.presetId === 'xiangqi' || state.presetId === 'janggi') && state.uciMoves?.length > 0) {
    if (state.uciMoves[0] === 'b3e3' || state.uciMoves[0] === 'h3e3') return 'Central Cannon Opening';
    return 'Elephant / Cannon Formation';
  }
  if (!state.uciMoves || state.uciMoves.length === 0 || state.width !== 8 || state.height !== 8) return '';
  const line = state.uciMoves.join(' ');
  for (const [prefix, name] of OPENING_BOOK) {
    if (line === prefix || line.startsWith(`${prefix} `)) return name;
  }
  return '';
}

const FEN_CHAR_MAP = {
  pawn: 'p',
  knight: 'n',
  bishop: 'b',
  rook: 'r',
  queen: 'q',
  king: 'k'
};
const FEN_REV_MAP = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king'
};

export function exportMatchFEN(state) {
  const grid = buildOccupancyGrid(state.pieces, state.width, state.height);
  const rows = [];
  for (let y = 0; y < state.height; y++) {
    let row = '';
    let empty = 0;
    for (let x = 0; x < state.width; x++) {
      const p = grid[y][x];
      if (!p) {
        empty++;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        const std = FEN_CHAR_MAP[p.type];
        const token = std
          ? (p.owner === 0 ? std.toUpperCase() : std)
          : `[${p.owner}:${PIECE_DEFS[p.type]?.shortCode || p.type}]`;
        row += token;
      }
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }
  const turn = state.activeFactionIndex === 0 ? 'w' : 'b';
  let castle = '';
  const k0 = state.pieces.find((p) => p.owner === 0 && p.type === 'king' && !p.hasMoved);
  const k1 = state.pieces.find((p) => p.owner === 1 && p.type === 'king' && !p.hasMoved);
  if (k0) {
    if (state.pieces.some((p) => p.owner === 0 && p.type === 'rook' && !p.hasMoved && p.x > k0.x)) castle += 'K';
    if (state.pieces.some((p) => p.owner === 0 && p.type === 'rook' && !p.hasMoved && p.x < k0.x)) castle += 'Q';
  }
  if (k1) {
    if (state.pieces.some((p) => p.owner === 1 && p.type === 'rook' && !p.hasMoved && p.x > k1.x)) castle += 'k';
    if (state.pieces.some((p) => p.owner === 1 && p.type === 'rook' && !p.hasMoved && p.x < k1.x)) castle += 'q';
  }
  if (!castle) castle = '-';
  const ep = state.enPassantTarget
    ? `${String.fromCharCode(97 + state.enPassantTarget.x)}${state.height - state.enPassantTarget.y}`
    : '-';
  return `${rows.join('/')} ${turn} ${castle} ${ep} ${state.halfMoveClock || 0} ${state.turnNumber || 1}`;
}

export function importMatchFEN(fenStr, baseConfig = {}) {
  const parts = String(fenStr || '').trim().split(/\s+/);
  if (parts.length < 4) throw new Error('Invalid FEN string.');
  const rankRows = parts[0].split('/');
  const turn = parts[1] === 'b' ? 1 : 0;
  const castle = parts[2] || '-';
  const epToken = parts[3] || '-';
  const halfMove = Number(parts[4] || 0);
  const fullMove = Math.max(1, Number(parts[5] || 1));

  const height = rankRows.length;
  const cfg = {
    presetId: 'classic',
    boardId: height === 10 ? 'grand_10x10' : 'classic_8x8',
    playerCount: 2,
    deployment: 'standard',
    ...baseConfig
  };
  const state = createMatchState(cfg);
  state.pieces = [];
  state.activeFactionIndex = turn;
  state.halfMoveClock = halfMove;
  state.turnNumber = fullMove;

  for (let y = 0; y < Math.min(height, state.height); y++) {
    const rowStr = rankRows[y];
    let x = 0;
    for (let i = 0; i < rowStr.length && x < state.width; i++) {
      const ch = rowStr[i];
      if (ch === '[') {
        const end = rowStr.indexOf(']', i);
        if (end > i) {
          const [ownStr, code] = rowStr.slice(i + 1, end).split(':');
          const owner = Number(ownStr) || 0;
          const def = Object.values(PIECE_DEFS).find((d) => d.shortCode === code || d.id === code);
          if (def) {
            state.pieces.push({
              uid: `p${state.nextPieceUid++}`,
              type: def.id,
              owner,
              x,
              y,
              hasMoved: true,
              entrenched: false,
              forcedMarch: false,
              promotedFrom: null,
              isRoyal: Boolean(def.royal)
            });
          }
          x++;
          i = end;
          continue;
        }
      }
      if (/\d/.test(ch)) {
        let num = ch;
        while (i + 1 < rowStr.length && /\d/.test(rowStr[i + 1])) num += rowStr[++i];
        x += Number(num);
      } else {
        const lower = ch.toLowerCase();
        const typeId = FEN_REV_MAP[lower];
        if (typeId) {
          const owner = ch === ch.toUpperCase() ? 0 : 1;
          const isBack = (owner === 0 && y === state.height - 1) || (owner === 1 && y === 0);
          const hasMoved = typeId === 'rook' || typeId === 'king' ? !isBack : (owner === 0 ? y !== state.height - 2 : y !== 1);
          state.pieces.push({
            uid: `p${state.nextPieceUid++}`,
            type: typeId,
            owner,
            x,
            y,
            hasMoved,
            entrenched: false,
            forcedMarch: false,
            promotedFrom: null,
            isRoyal: typeId === 'king'
          });
        }
        x++;
      }
    }
  }

  // Castling flags
  for (const side of [0, 1]) {
    const k = state.pieces.find((p) => p.owner === side && p.type === 'king');
    if (k) {
      const kSym = side === 0 ? 'K' : 'k';
      const qSym = side === 0 ? 'Q' : 'q';
      k.hasMoved = !castle.includes(kSym) && !castle.includes(qSym);
      for (const r of state.pieces.filter((p) => p.owner === side && p.type === 'rook')) {
        if (r.x > k.x) r.hasMoved = !castle.includes(kSym);
        if (r.x < k.x) r.hasMoved = !castle.includes(qSym);
      }
    }
  }

  if (epToken !== '-' && epToken.length >= 2) {
    const ex = epToken.charCodeAt(0) - 97;
    const ey = state.height - Number(epToken.slice(1));
    const victimY = turn === 0 ? ey + 1 : ey - 1;
    const victim = state.pieces.find((p) => p.x === ex && p.y === victimY);
    if (victim) state.enPassantTarget = { x: ex, y: ey, victimUid: victim.uid, pawnOwner: victim.owner };
  }

  state.positionCounts = { [computePositionKey(state)]: 1 };
  return state;
}

export function exportMatchJSON(state) {
  const serializable = {
    ...state,
    factions: state.factions.map((f) => ({
      ...f,
      promotionTiles: Array.from(f.promotionTiles || []),
      palaceTiles: Array.from(f.palaceTiles || [])
    }))
  };
  return JSON.stringify(serializable);
}

export function importMatchJSON(jsonStr) {
  const parsed = JSON.parse(jsonStr);
  if (!parsed || !Array.isArray(parsed.tiles) || !Array.isArray(parsed.factions) || !Array.isArray(parsed.pieces)) {
    throw new Error('Invalid OmniChess JSON save.');
  }
  parsed.factions = parsed.factions.map((f) => ({
    ...f,
    promotionTiles: new Set(f.promotionTiles || []),
    palaceTiles: new Set(f.palaceTiles || [])
  }));
  return parsed;
}

const SAN_PIECE_LETTER = {
  king: 'K',
  queen: 'Q',
  rook: 'R',
  bishop: 'B',
  knight: 'N',
  pawn: ''
};

function getSanLetter(typeId) {
  if (typeId in SAN_PIECE_LETTER) return SAN_PIECE_LETTER[typeId];
  if (typeId.startsWith('pawn')) return '';
  return (PIECE_DEFS[typeId]?.shortCode || 'X').toUpperCase();
}

function getPseudoAndLegalSameTypeAmbiguities(preState, move, piece) {
  const sameType = [];
  const grid = buildOccupancyGrid(preState.pieces, preState.width, preState.height);
  for (const other of preState.pieces) {
    if (other.owner !== move.owner || other.type !== piece.type || other.uid === piece.uid) continue;
    const pseudo = getPseudoMovesForPiece(preState, other, grid);
    const matchesTarget = pseudo.some(
      (m) => m.toX === move.toX && m.toY === move.toY && isActionLegalForChecks(preState, m)
    );
    if (matchesTarget) sameType.push(other);
  }
  return sameType;
}

/**
 * Formats a move into Standard Algebraic Notation (SAN), e.g., Nf3, exd5, O-O, e8=Q+, Qxf7#.
 */
export function formatMoveSAN(preState, move, events = null, postState = null, opts = {}) {
  if (!preState || !move) return '';
  if (preState.hasCustomGeometry || preState.width > 26) {
    return events?.notation || `${coordToAlgebraic(move.fromX, move.fromY, preState.height)}→${coordToAlgebraic(move.toX, move.toY, preState.height)}`;
  }

  const toSq = `${String.fromCharCode(97 + move.toX)}${preState.height - move.toY}`;
  let san = '';

  if (move.kind === 'drop') {
    const sym = getSanLetter(move.dropType) || 'P';
    san = `${sym}@${toSq}`;
  } else if (move.kind === 'castle') {
    san = move.toX > move.fromX ? 'O-O' : 'O-O-O';
  } else {
    const piece = preState.pieces.find((p) => p.uid === move.pieceUid);
    if (!piece) {
      return events?.notation || toSq;
    }
    const sym = getSanLetter(piece.type);
    const isCapture = Boolean(
      move.isCapture ||
      events?.captured?.length > 0 ||
      preState.pieces.some((p) => p.x === move.toX && p.y === move.toY && p.owner !== move.owner)
    );

    if (sym === '') {
      san = isCapture ? `${String.fromCharCode(97 + move.fromX)}x${toSq}` : toSq;
    } else {
      let disambig = '';
      const ambig = getPseudoAndLegalSameTypeAmbiguities(preState, move, piece);
      if (ambig.length > 0) {
        const sameFile = ambig.some((p) => p.x === piece.x);
        const sameRank = ambig.some((p) => p.y === piece.y);
        if (!sameFile) disambig = String.fromCharCode(97 + piece.x);
        else if (!sameRank) disambig = String(preState.height - piece.y);
        else disambig = `${String.fromCharCode(97 + piece.x)}${preState.height - piece.y}`;
      }
      san = `${sym}${disambig}${isCapture ? 'x' : ''}${toSq}`;
    }

    const promoType = move.promoteTo || events?.promotedTo;
    if (promoType && promoType !== piece.type) {
      san += `=${getSanLetter(promoType) || 'Q'}`;
    }
  }

  if (opts.skipCheckSuffix) return san;

  let sim = postState;
  let postEvents = events;
  if (!sim) {
    sim = cloneMatchState(preState);
    postEvents = applyActionCore(sim, move, { checkEndGame: true });
  }

  const nextOpp = sim.factions.find((f) => f.id !== move.owner && !f.eliminated);
  const inCheck = Boolean(
    postEvents?.checkTargets?.length > 0 ||
    (nextOpp && !sim.rules.antichess && isFactionInCheck(sim, nextOpp.id))
  );
  if (inCheck) {
    const oppMoves = nextOpp ? getLegalActionsForFaction(sim, nextOpp.id) : [];
    san += oppMoves.length === 0 ? '#' : '+';
  }

  return san;
}

const STANDARD_CHESS_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * Exports the active or completed game as a standard PGN string.
 */
export function exportMatchPGN(state) {
  if (!state) return '';
  const f0 = state.factions?.[0]?.name || 'White';
  const f1 = state.factions?.[1]?.name || 'Black';
  const d = new Date();
  const dateStr = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;
  let result = '*';
  if (state.phase === 'GAME_OVER') {
    if (state.winner?.factionId === 0) result = '1-0';
    else if (state.winner?.factionId === 1) result = '0-1';
    else result = '1/2-1/2';
  }

  const headers = [
    `[Event "OmniChess ${state.presetId || 'Classic'} Match"]`,
    `[Site "OmniChess: Grand Wargame"]`,
    `[Date "${dateStr}"]`,
    `[Round "1"]`,
    `[White "${f0.replace(/"/g, "'")}"]`,
    `[Black "${f1.replace(/"/g, "'")}"]`,
    `[Result "${result}"]`,
    `[Variant "${state.presetId || 'classic'}"]`
  ];
  if (state.initialFen && state.initialFen !== STANDARD_CHESS_FEN) {
    headers.push(`[SetUp "1"]`);
    headers.push(`[FEN "${state.initialFen}"]`);
  }

  const sans = state.sanMoves && state.sanMoves.length > 0
    ? state.sanMoves
    : (state.history || [])
        .filter((h) => h.san)
        .map((h) => h.san);

  const tokens = [];
  for (let i = 0; i < sans.length; i++) {
    if (i % 2 === 0) tokens.push(`${Math.floor(i / 2) + 1}. ${sans[i]}`);
    else tokens.push(sans[i]);
  }
  tokens.push(result);
  return `${headers.join('\n')}\n\n${tokens.join(' ')}`;
}

/**
 * Imports a standard PGN string (supporting [FEN] headers, comments, disambiguation, O-O/O-O-O, =Q).
 * Returns a ready MatchState with populated sanMoves, uciMoves, and `_pgnFrames` for instant review.
 */
export function importMatchPGN(pgnStr, baseConfig = {}) {
  const raw = String(pgnStr || '').trim();
  if (!raw) throw new Error('Empty PGN string.');

  const tags = {};
  const tagRegex = /\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]/g;
  let m;
  while ((m = tagRegex.exec(raw)) !== null) {
    tags[m[1]] = m[2].replace(/\\"/g, '"');
  }

  let movetext = raw.replace(/\[[^\]]*\]/g, ' ');
  movetext = movetext.replace(/\{[^}]*\}/g, ' ').replace(/;[^\r\n]*/g, ' ');
  while (/\([^()]*\)/.test(movetext)) {
    movetext = movetext.replace(/\([^()]*\)/g, ' ');
  }
  movetext = movetext.replace(/\$\d+/g, ' ');

  const tokens = movetext
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .filter((t) => !/^\d+\.+$/.test(t))
    .filter((t) => !['1-0', '0-1', '1/2-1/2', '*'].includes(t));

  const presetId = tags.Variant && VARIANT_PRESETS[tags.Variant] ? tags.Variant : (baseConfig.presetId || 'classic');
  const state = tags.FEN
    ? importMatchFEN(tags.FEN, { ...baseConfig, presetId })
    : createMatchState({
        presetId,
        boardId: baseConfig.boardId || 'classic_8x8',
        playerCount: 2,
        deployment: 'standard',
        ...baseConfig
      });

  if (tags.White && state.factions[0]) state.factions[0].name = tags.White;
  if (tags.Black && state.factions[1]) state.factions[1].name = tags.Black;
  state.initialFen = tags.FEN || state.initialFen || STANDARD_CHESS_FEN;
  state.sanMoves = [];

  const frames = [];
  frames.push({
    state: cloneMatchState(state),
    lastMove: null,
    lastMoveBadge: null,
    note: 'Initial'
  });

  for (const rawTok of tokens) {
    const cleanTok = rawTok
      .replace(/^(\d+\.+)/, '')
      .replace(/[+#!?]+$/g, '')
      .replace(/^0-0-0$/i, 'O-O-O')
      .replace(/^0-0$/i, 'O-O');
    if (!cleanTok || ['1-0', '0-1', '1/2-1/2', '*'].includes(cleanTok)) continue;

    const eqIdx = cleanTok.indexOf('=');
    const targetBase = eqIdx >= 0 ? cleanTok.slice(0, eqIdx) : cleanTok;
    const promoLetter = eqIdx >= 0 ? cleanTok.slice(eqIdx + 1).toUpperCase() : null;
    const letterToType = { Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', K: 'king' };
    const promoType = promoLetter
      ? (letterToType[promoLetter] || Object.values(PIECE_DEFS).find((d) => d.shortCode.toUpperCase() === promoLetter)?.id || 'queen')
      : null;

    const actorId = state.activeFactionIndex;
    const legal = getLegalActionsForFaction(state, actorId);
    let chosen = null;

    for (const cand of legal) {
      const candSan = formatMoveSAN(state, cand, null, null, { skipCheckSuffix: true });
      const candBase = candSan.includes('=') ? candSan.slice(0, candSan.indexOf('=')) : candSan;
      if (promoType) {
        if (candBase === targetBase && cand.promotes && (!cand.promoteChoices || cand.promoteChoices.includes(promoType))) {
          chosen = { ...cand, promoteTo: promoType };
          break;
        }
      } else if (candSan === cleanTok || (candBase === cleanTok && !cand.promotes)) {
        chosen = cand;
        break;
      }
    }

    if (!chosen) {
      throw new Error(`Illegal or unrecognized PGN move: "${rawTok}"`);
    }

    const pre = cloneMatchState(state);
    const events = applyActionCore(state, chosen, { checkEndGame: true });
    const fullSan = formatMoveSAN(pre, chosen, events, state);
    state.sanMoves.push(fullSan);
    state.history.push({
      turn: state.turnNumber,
      faction: state.factions[actorId].name,
      text: fullSan,
      san: fullSan,
      ply: state.sanMoves.length
    });

    frames.push({
      state: cloneMatchState(state),
      lastMove: { fromX: chosen.fromX, fromY: chosen.fromY, toX: chosen.toX, toY: chosen.toY },
      lastMoveBadge: null,
      note: fullSan
    });

    if (state.phase === 'PLAYING') {
      const prevIdx = state.activeFactionIndex;
      const aliveCount = state.factions.filter((f) => !f.eliminated).length;
      if (aliveCount > 0) {
        let next = (prevIdx + 1) % state.factions.length;
        for (let i = 0; i < state.factions.length; i++) {
          if (!state.factions[next].eliminated) break;
          next = (next + 1) % state.factions.length;
        }
        if (next <= prevIdx) state.turnNumber++;
        state.activeFactionIndex = next;
        const avail = checkTurnAvailability(state, next);
        if (avail.status === 'checkmate' || avail.status === 'stalemate') {
          break;
        }
      }
    }
  }

  state._pgnFrames = frames;
  return state;
}
