/**
 * OmniChess: Grand Wargame — Logistics, Supply Lines, Shop & Tactical Orders
 * Implements:
 *   - 4-connected BFS supply pathfinding from King / Baggage Train / Citadels
 *   - Enemy Zone of Control interdiction & encirclement (2× SP move cost)
 *   - SP economy, turn income, and zero-SP check-evasion safeguard
 *   - Reinforcement Shop & Draft deployment validation
 *   - Tactical Orders: Forced March, Entrench, Regroup, Forage
 */

import { PIECE_DEFS } from './pieces.js';
import {
  tileKey,
  coordToAlgebraic,
  getOrthoNeighbors,
  getAllNeighbors,
  getTilesWithinChebyshevRadius,
  getTileWorldDistance
} from './boards.js';
import { hasSupplyTransit } from './diplomacy.js';
import {
  buildOccupancyGrid,
  getAttackedSquareSet,
  isFactionInCheck,
  cloneMatchState
} from './rules.js';

export const TACTICAL_ORDER_COSTS = Object.freeze({
  forced_march: 3,
  entrench: 2,
  regroup: 3,
  plant_mine: 3,
  forage: 0
});

export function getOrderSpCost(state, factionId, orderType) {
  const faction = state.factions[factionId];
  if (orderType === 'entrench' && faction?.doctrine === 'siege') return 1;
  return TACTICAL_ORDER_COSTS[orderType] ?? 0;
}

export function getRecruitSpCost(state, factionId, pieceType) {
  const def = PIECE_DEFS[pieceType];
  if (!def) return 0;
  const faction = state.factions[factionId];
  if (faction?.doctrine === 'mercantile' && def.recruitCost > 0) {
    return Math.max(1, def.recruitCost - 1);
  }
  return def.recruitCost;
}

/**
 * Computes the supply network for `factionId` via 4-connected orthogonal BFS
 * starting from all friendly Royal pieces, Baggage Trains, and owned Citadels.
 */
export function computeSupplyNetwork(state, factionId) {
  const { width, height, tiles, pieces, factions } = state;
  const grid = buildOccupancyGrid(pieces, width, height);
  const enemyAttacks = getAttackedSquareSet(state, factionId, grid);

  const parentMap = new Map(); // tileKey -> parentTileKey | null
  const anchorMeta = new Map(); // tileKey -> anchorLabel
  const suppliedTiles = new Set();
  const queue = [];

  const enqueueSeed = (x, y, label) => {
    const k = tileKey(x, y);
    if (suppliedTiles.has(k)) return;
    suppliedTiles.add(k);
    parentMap.set(k, null);
    anchorMeta.set(k, label);
    queue.push({ x, y, dist: 0, anchorLabel: label });
  };

  // 1. Seed from friendly Supply Anchors (Royal King / Prince, Baggage Train)
  for (const p of pieces) {
    if (p.owner !== factionId) continue;
    const def = PIECE_DEFS[p.type];
    if (p.isRoyal || def?.supplyAnchor) {
      enqueueSeed(p.x, p.y, def?.name || 'Royal Anchor');
    }
  }

  // 2. Seed from owned or Supply-Transit allied Citadels (unless occupied by hostile unit)
  if (state.rules.citadels) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = tiles[y][x];
        const canUseCitadel =
          t.active &&
          t.type === 'citadel' &&
          t.citadelOwner !== null &&
          (t.citadelOwner === factionId || hasSupplyTransit(state, factionId, t.citadelOwner));
        if (canUseCitadel) {
          const occ = grid[y][x];
          if (!occ || occ.owner === factionId || hasSupplyTransit(state, factionId, occ.owner)) {
            enqueueSeed(x, y, t.citadelOwner === factionId ? 'Citadel Depot' : 'Allied Citadel');
          }
        }
      }
    }
  }

  // 3. 4-connected BFS outward through friendly/transit-held or unthreatened squares
  let head = 0;
  const distMap = new Map();
  for (const item of queue) distMap.set(tileKey(item.x, item.y), 0);

  while (head < queue.length) {
    const cur = queue[head++];
    const curKey = tileKey(cur.x, cur.y);

    for (const d of getOrthoNeighbors(state, cur.x, cur.y)) {
      const nx = d.x;
      const ny = d.y;
      const nTile = tiles[ny][nx];
      if (!nTile.active) continue;
      if (state.rules.terrain && (nTile.terrain === 'mountain' || nTile.terrain === 'river')) continue;

      const nk = tileKey(nx, ny);
      if (suppliedTiles.has(nk)) continue;

      const occ = grid[ny][nx];
      const friendlyCorridor = occ && (occ.owner === factionId || hasSupplyTransit(state, factionId, occ.owner));
      if (occ && !friendlyCorridor) continue; // Enemy body blocks supply

      // Empty square under enemy attack is interdicted; friendly/allied piece holds corridor open
      if (!occ && enemyAttacks.has(nk)) continue;

      suppliedTiles.add(nk);
      parentMap.set(nk, curKey);
      anchorMeta.set(nk, cur.anchorLabel);
      distMap.set(nk, cur.dist + 1);
      queue.push({ x: nx, y: ny, dist: cur.dist + 1, anchorLabel: cur.anchorLabel });
    }
  }

  // 4. Trace path for each friendly piece back to its nearest anchor
  const suppliedPieces = new Map();
  for (const p of pieces) {
    if (p.owner !== factionId) continue;
    const pk = tileKey(p.x, p.y);
    if (!suppliedTiles.has(pk)) {
      suppliedPieces.set(p.uid, {
        supplied: false,
        path: [],
        anchorLabel: null,
        distance: Infinity
      });
      continue;
    }

    const path = [];
    let cursor = pk;
    let safety = 0;
    while (cursor && safety++ < width * height) {
      const [cx, cy] = cursor.split(',').map(Number);
      path.push({ x: cx, y: cy });
      cursor = parentMap.get(cursor) || null;
    }
    suppliedPieces.set(p.uid, {
      supplied: true,
      path,
      anchorLabel: anchorMeta.get(pk) || 'Supply Anchor',
      distance: distMap.get(pk) ?? 0
    });
  }

  return {
    suppliedPieces,
    suppliedTiles,
    anchorCount: factions[factionId]?.eliminated ? 0 : queue.filter((q) => q.dist === 0).length
  };
}

/**
 * Calculates the exact SP cost to execute an action under logistics rules.
 */
export function getActionSpCost(state, action, supplyNetwork = null) {
  if (!state.rules.logistics) return 0;

  if (action.kind === 'drop') {
    const dDef = PIECE_DEFS[action.dropType];
    return Math.max(1, Math.ceil((dDef?.recruitCost || 2) * 0.5));
  }

  const piece = state.pieces.find((p) => p.uid === action.pieceUid);
  if (!piece) return 0;
  const def = PIECE_DEFS[piece.type];
  const faction = state.factions[piece.owner];
  let baseCost = def?.spMoveCost ?? 1;

  // Nomadic Horde doctrine: all Leapers cost -1 SP (min 1)
  if (faction?.doctrine === 'nomad' && (def?.branch === 'leaper' || def?.id === 'knight')) {
    baseCost = Math.max(1, baseCost - 1);
  }

  let cost = baseCost + (action.spExtra || 0);

  // Encirclement penalty: double move cost if cut off (unless Forced March or Zealot infantry)
  const net = supplyNetwork || computeSupplyNetwork(state, piece.owner);
  const supInfo = net.suppliedPieces.get(piece.uid);
  const zealotExempt = faction?.doctrine === 'zealot' && def?.branch === 'infantry';
  if (supInfo && !supInfo.supplied && !piece.forcedMarch && !zealotExempt) {
    cost *= 2;
  }

  // Entrenched defender assault surcharge (+3 SP)
  if (action.capturedUid) {
    const victim = state.pieces.find((p) => p.uid === action.capturedUid);
    if (victim?.entrenched) {
      cost += 3;
    }
  }

  return cost;
}

/**
 * Checks whether a faction can afford `action`, including the emergency safeguard
 * preventing unwinnable check/zero-SP soft-locks.
 */
export function canAffordAction(state, factionId, action, supplyNetwork = null, allLegalMoves = null) {
  if (!state.rules.logistics) return true;
  const faction = state.factions[factionId];
  if (!faction) return false;

  const cost = getActionSpCost(state, action, supplyNetwork);
  if (faction.sp >= cost) return true;

  // Emergency safeguard: if faction has 0 strictly affordable moves, allow King/Pawn emergency evasion
  const piece = action.pieceUid ? state.pieces.find((p) => p.uid === action.pieceUid) : null;
  const inCheck = isFactionInCheck(state, factionId);
  const isEmergencyUnit = piece && (piece.isRoyal || piece.type === 'pawn' || piece.type === 'prince');

  if (inCheck || isEmergencyUnit) {
    if (!allLegalMoves) return isEmergencyUnit || inCheck;
    const anyAffordable = allLegalMoves.some(
      (m) => getActionSpCost(state, m, supplyNetwork) <= faction.sp
    );
    if (!anyAffordable && (inCheck || isEmergencyUnit)) return true;
  }

  return false;
}

/**
 * Grants start-of-turn Supply Points income for `factionId`.
 */
export function applyTurnIncome(state, factionId) {
  if (!state.rules.logistics) return { gained: 0, breakdown: [] };
  const faction = state.factions[factionId];
  if (!faction || faction.eliminated) return { gained: 0, breakdown: [] };

  let base = 4;
  const baggageCount = state.pieces.filter(
    (p) => p.owner === factionId && p.type === 'baggage_train'
  ).length;
  const baggageRate = faction.doctrine === 'mercantile' ? 4 : 2;
  let citadelCount = 0;
  if (state.rules.citadels) {
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const t = state.tiles[y][x];
        if (t.active && t.type === 'citadel' && t.citadelOwner === factionId) citadelCount++;
      }
    }
  }
  const vassalCount = state.factions.filter((f) => f.vassalOf === factionId).length;

  let moralePenalty = 0;
  const mp = state.diplomacy?.moralePenalties?.[factionId];
  if (mp && mp.turnsLeft > 0) {
    moralePenalty = mp.penalty;
    mp.turnsLeft--;
    if (mp.turnsLeft <= 0) delete state.diplomacy.moralePenalties[factionId];
  }

  const totalGain = Math.max(0, base + baggageCount * baggageRate + citadelCount * 2 + vassalCount * 2 - moralePenalty);
  const prevSp = faction.sp;
  faction.sp = Math.min(faction.maxSp, faction.sp + totalGain);

  return {
    gained: faction.sp - prevSp,
    base,
    baggageBonus: baggageCount * baggageRate,
    citadelBonus: citadelCount * 2,
    vassalBonus: vassalCount * 2,
    moralePenalty
  };
}

/**
 * Deducts SP for an executed move (clamping emergency debt gracefully to -3 SP max).
 */
export function spendActionSp(state, factionId, cost) {
  if (!state.rules.logistics) return 0;
  const faction = state.factions[factionId];
  if (!faction) return 0;
  faction.sp = Math.max(-3, faction.sp - cost);
  return cost;
}

/**
 * Computes valid empty tiles for spawning a purchased Reinforcement (or Draft unit).
 */
export function getReinforcementSpawnTiles(state, factionId, pieceType, { isDraft = false } = {}) {
  const faction = state.factions[factionId];
  if (!faction || faction.eliminated) return [];
  const def = PIECE_DEFS[pieceType];
  if (!def) return [];

  const grid = buildOccupancyGrid(state.pieces, state.width, state.height);
  const candidates = new Map();

  const isPassable = (tx, ty) => {
    const t = state.tiles[ty]?.[tx];
    return Boolean(t?.active && (!state.rules.terrain || (t.terrain !== 'mountain' && t.terrain !== 'river')));
  };

  // Home deployment zone tiles
  for (const slot of faction.homeTiles) {
    if (!isPassable(slot.x, slot.y)) continue;
    if (grid[slot.y][slot.x]) continue;
    if (def.canPromote && faction.promotionTiles.has(tileKey(slot.x, slot.y))) continue;
    candidates.set(tileKey(slot.x, slot.y), { x: slot.x, y: slot.y });
  }

  // In live match (non-draft), also allow spawning adjacent (distance <= 1) to living Supply Anchors / Citadels
  if (!isDraft) {
    const anchors = state.pieces.filter(
      (p) => p.owner === factionId && (p.isRoyal || PIECE_DEFS[p.type]?.supplyAnchor)
    );
    for (const a of anchors) {
      for (const nb of getAllNeighbors(state, a.x, a.y)) {
        if (!isPassable(nb.x, nb.y) || grid[nb.y][nb.x]) continue;
        if (def.canPromote && faction.promotionTiles.has(tileKey(nb.x, nb.y))) continue;
        candidates.set(tileKey(nb.x, nb.y), { x: nb.x, y: nb.y });
      }
    }
  }

  const out = [];
  for (const tile of candidates.values()) {
    if (!isDraft && state.rules.classicCheckmate && !state.rules.kingCapture && !state.rules.antichess) {
      const sim = cloneMatchState(state);
      sim.pieces.push({
        uid: 'sim_spawn',
        type: pieceType,
        owner: factionId,
        x: tile.x,
        y: tile.y,
        hasMoved: true,
        entrenched: false,
        forcedMarch: false,
        isRoyal: false
      });
      if (isFactionInCheck(sim, factionId)) continue;
    }
    out.push(tile);
  }
  return out;
}

/**
 * Purchases and places a Reinforcement or Draft unit onto (x, y).
 */
export function executeReinforcementDeploy(state, factionId, pieceType, x, y, { isDraft = false } = {}) {
  const faction = state.factions[factionId];
  const def = PIECE_DEFS[pieceType];
  if (!faction || !def) return { ok: false, error: 'Invalid piece or faction.' };
  const cost = isDraft ? def.recruitCost : getRecruitSpCost(state, factionId, pieceType);
  if (faction.sp < cost) return { ok: false, error: `Insufficient SP (need ${cost} SP).` };

  const valid = getReinforcementSpawnTiles(state, factionId, pieceType, { isDraft });
  if (!valid.some((t) => t.x === x && t.y === y)) {
    return { ok: false, error: 'Invalid spawn square.' };
  }

  faction.sp -= cost;
  const piece = {
    uid: `p${state.nextPieceUid++}`,
    type: pieceType,
    owner: factionId,
    x,
    y,
    hasMoved: !isDraft,
    entrenched: false,
    forcedMarch: false,
    promotedFrom: null,
    isRoyal: false
  };
  state.pieces.push(piece);

  return {
    ok: true,
    piece,
    cost,
    notation: `+${def.shortCode}@${coordToAlgebraic(x, y, state.height)} (-${cost} SP)`
  };
}

/**
 * Returns valid destination tiles for Tactical Order: Regroup
 * (safe 1-2 tile retreat closer to nearest Supply Anchor OR swap with adjacent friendly unit).
 */
export function getRegroupTargets(state, pieceUid) {
  const piece = state.pieces.find((p) => p.uid === pieceUid);
  if (!piece) return [];
  const factionId = piece.owner;
  const grid = buildOccupancyGrid(state.pieces, state.width, state.height);
  const anchors = state.pieces.filter(
    (p) => p.owner === factionId && (p.isRoyal || PIECE_DEFS[p.type]?.supplyAnchor) && p.uid !== piece.uid
  );
  if (state.rules.citadels) {
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const t = state.tiles[y][x];
        if (t.active && t.type === 'citadel' && t.citadelOwner === factionId) {
          anchors.push({ x, y });
        }
      }
    }
  }

  const distToNearestAnchor = (x, y) => {
    if (anchors.length === 0) return 999;
    let best = 999;
    for (const a of anchors) {
      const d = getTileWorldDistance(state, x, y, a.x, a.y);
      if (d < best) best = d;
    }
    return best;
  };

  const curDist = distToNearestAnchor(piece.x, piece.y);
  const targets = [];

  // 1. Adjacent friendly swaps
  for (const nb of getAllNeighbors(state, piece.x, piece.y)) {
    const occ = grid[nb.y][nb.x];
    if (occ && occ.owner === factionId) {
      targets.push({ x: nb.x, y: nb.y, mode: 'swap', partnerUid: occ.uid });
    }
  }

  // 2. Safe empty retreat squares within radius 2 strictly closer to a Supply Anchor
  for (const sq of getTilesWithinChebyshevRadius(state, piece.x, piece.y, 2)) {
    if (sq.dist === 0) continue;
    const t = state.tiles[sq.y][sq.x];
    if (!t.active || grid[sq.y][sq.x]) continue;
    if (state.rules.terrain && (t.terrain === 'mountain' || t.terrain === 'river')) continue;
    if (distToNearestAnchor(sq.x, sq.y) < curDist) {
      targets.push({ x: sq.x, y: sq.y, mode: 'retreat', partnerUid: null });
    }
  }

  // Filter moves that leave King in check in checkmate modes
  if (state.rules.classicCheckmate && !state.rules.kingCapture && !state.rules.antichess) {
    return targets.filter((t) => {
      const sim = cloneMatchState(state);
      const sp = sim.pieces.find((p) => p.uid === piece.uid);
      if (t.mode === 'swap') {
        const partner = sim.pieces.find((p) => p.uid === t.partnerUid);
        if (partner) {
          partner.x = sp.x;
          partner.y = sp.y;
        }
      }
      sp.x = t.x;
      sp.y = t.y;
      return !isFactionInCheck(sim, factionId);
    });
  }

  return targets;
}

export function getMinePlacementTiles(state, pieceUid) {
  if (!state.rules.terrain) return [];
  const piece = state.pieces.find((p) => p.uid === pieceUid);
  if (!piece) return [];
  const def = PIECE_DEFS[piece.type];
  if (!def || def.branch !== 'infantry') return [];

  const grid = buildOccupancyGrid(state.pieces, state.width, state.height);
  const out = [];
  for (const nb of getAllNeighbors(state, piece.x, piece.y)) {
    const t = state.tiles[nb.y]?.[nb.x];
    if (!t || !t.active || t.type === 'citadel') continue;
    if (t.terrain === 'mountain' || t.terrain === 'river') continue;
    if (grid[nb.y][nb.x]) continue;
    if ((state.mines || []).some((m) => m.x === nb.x && m.y === nb.y && m.owner === piece.owner)) continue;
    out.push({ x: nb.x, y: nb.y });
  }
  return out;
}

/**
 * Executes Tactical Orders: 'forced_march', 'entrench', 'regroup', 'plant_mine', or 'forage'.
 */
export function executeTacticalOrder(state, factionId, orderType, params = {}) {
  const faction = state.factions[factionId];
  if (!faction || faction.eliminated) return { ok: false, error: 'Invalid faction.' };
  const cost = getOrderSpCost(state, factionId, orderType);
  if (faction.sp < cost) return { ok: false, error: `Requires ${cost} SP.` };

  if (orderType === 'forage') {
    if (isFactionInCheck(state, factionId)) {
      return { ok: false, error: 'Cannot Forage while your King is in check!' };
    }
    const prev = faction.sp;
    faction.sp = Math.min(faction.maxSp, faction.sp + 4);
    let zealotBonusUid = null;
    if (faction.doctrine === 'zealot') {
      const inf = (params.pieceUid && state.pieces.find((p) => p.uid === params.pieceUid && p.owner === factionId && PIECE_DEFS[p.type]?.branch === 'infantry'))
        || state.pieces.find((p) => p.owner === factionId && PIECE_DEFS[p.type]?.branch === 'infantry');
      if (inf) {
        inf.bonusStepReady = true;
        zealotBonusUid = inf.uid;
      }
    }
    return {
      ok: true,
      endsTurn: !zealotBonusUid,
      zealotBonusUid,
      notation: `Forage Supply (+${faction.sp - prev} SP${zealotBonusUid ? ', Zealot +1 Step' : ''})`
    };
  }

  const piece = state.pieces.find((p) => p.uid === params.pieceUid && p.owner === factionId);
  if (!piece) return { ok: false, error: 'Select a friendly unit first.' };
  const def = PIECE_DEFS[piece.type];

  if (orderType === 'plant_mine') {
    if (!state.rules.terrain) return { ok: false, error: 'Terrain & Sapper Mines rule disabled.' };
    if (def.branch !== 'infantry') return { ok: false, error: 'Only infantry units can plant Sapper Mines.' };
    const valid = getMinePlacementTiles(state, piece.uid);
    if (!valid.some((t) => t.x === params.toX && t.y === params.toY)) {
      return { ok: false, error: 'Invalid mine placement tile.' };
    }
    faction.sp -= cost;
    if (!state.mines) state.mines = [];
    state.mines.push({
      uid: `m${state.nextMineUid++}`,
      x: params.toX,
      y: params.toY,
      owner: factionId
    });
    return {
      ok: true,
      endsTurn: false,
      notation: `Order: Sapper Mine planted at ${coordToAlgebraic(params.toX, params.toY, state.height)} (-${cost} SP)`
    };
  }

  if (orderType === 'forced_march') {
    if (piece.forcedMarch) return { ok: false, error: 'Unit already has Forced March active.' };
    faction.sp -= cost;
    piece.forcedMarch = true;
    piece.bonusStepReady = true;
    return {
      ok: true,
      endsTurn: false,
      notation: `Order: Forced March on ${def.name} (${coordToAlgebraic(piece.x, piece.y, state.height)}, -${cost} SP)`
    };
  }

  if (orderType === 'entrench') {
    if (piece.entrenched) return { ok: false, error: 'Unit is already entrenched.' };
    faction.sp -= cost;
    piece.entrenched = true;
    return {
      ok: true,
      endsTurn: false,
      notation: `Order: Entrench ${def.name} at ${coordToAlgebraic(piece.x, piece.y, state.height)} (-${cost} SP)`
    };
  }

  if (orderType === 'regroup') {
    const valid = getRegroupTargets(state, piece.uid);
    const chosen = valid.find((t) => t.x === params.toX && t.y === params.toY);
    if (!chosen) return { ok: false, error: 'Invalid Regroup destination.' };
    faction.sp -= cost;
    const fromStr = coordToAlgebraic(piece.x, piece.y, state.height);
    const toStr = coordToAlgebraic(chosen.x, chosen.y, state.height);

    if (chosen.mode === 'swap' && chosen.partnerUid) {
      const partner = state.pieces.find((p) => p.uid === chosen.partnerUid);
      if (partner) {
        partner.x = piece.x;
        partner.y = piece.y;
        partner.entrenched = false;
      }
    }
    piece.x = chosen.x;
    piece.y = chosen.y;
    piece.hasMoved = true;
    piece.entrenched = false;
    piece.forcedMarch = true; // Clears encirclement penalty for this turn
    return {
      ok: true,
      endsTurn: true,
      notation: `Order: Regroup ${def.shortCode} ${fromStr}⇄${toStr} (-${cost} SP)`
    };
  }

  return { ok: false, error: 'Unknown tactical order.' };
}

/**
 * Returns legal bonus 1-square non-capturing step moves after a Forced March move.
 */
export function getForcedMarchBonusSteps(state, pieceUid) {
  const piece = state.pieces.find((p) => p.uid === pieceUid);
  if (!piece || !piece.bonusStepReady) return [];
  const grid = buildOccupancyGrid(state.pieces, state.width, state.height);
  const steps = [];

  for (const nb of getAllNeighbors(state, piece.x, piece.y)) {
    const nx = nb.x;
    const ny = nb.y;
    const t = state.tiles[ny][nx];
    if (!t.active || grid[ny][nx]) continue;
    if (state.rules.terrain && (t.terrain === 'mountain' || t.terrain === 'river')) continue;

    const m = {
      kind: 'forced_step',
      pieceUid: piece.uid,
      owner: piece.owner,
      fromX: piece.x,
      fromY: piece.y,
      toX: nx,
      toY: ny,
      isCapture: false,
      capturedUid: null,
      isLeap: false,
      isRanged: false,
      spExtra: 0,
      promotes: Boolean(
        PIECE_DEFS[piece.type]?.canPromote &&
        state.factions[piece.owner].promotionTiles.has(tileKey(nx, ny))
      ),
      promoteChoices: PIECE_DEFS[piece.type]?.promotesTo || null
    };

    if (state.rules.classicCheckmate && !state.rules.kingCapture && !state.rules.antichess) {
      const sim = cloneMatchState(state);
      const sp = sim.pieces.find((p) => p.uid === piece.uid);
      sp.x = nx;
      sp.y = ny;
      if (isFactionInCheck(sim, piece.owner)) continue;
    }
    steps.push(m);
  }
  return steps;
}
