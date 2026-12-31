import test from 'node:test';
import assert from 'node:assert/strict';

import { PIECE_DEFS, PIECE_LIST, ALL_PIECE_LIST } from '../js/pieces.js';
import {
  ALLOWED_PLAYER_COUNTS,
  BOARD_CATALOG,
  FACTION_TEMPLATES,
  VARIANT_PRESETS,
  FACTION_DOCTRINES,
  defaultBoardForPlayerCount,
  createBoardSetup,
  generateChess960Rank
} from '../js/boards.js';
import {
  TIME_CONTROLS,
  createMatchState,
  getLegalMovesForPiece,
  getLegalActionsForFaction,
  applyActionCore,
  checkTurnAvailability,
  computeVisibilitySet,
  getLegalDuckSquares,
  applyDuckPlacement,
  getPremovePseudoMovesForPiece,
  queuePremove,
  clearPremoveQueue,
  popAndValidatePremove,
  tickFactionClock,
  applyClockIncrement,
  checkDrawConditions,
  hasInsufficientMaterial,
  detectOpening,
  exportMatchFEN,
  importMatchFEN,
  exportMatchPGN,
  importMatchPGN,
  formatMoveSAN,
  exportMatchJSON,
  importMatchJSON
} from '../js/rules.js';
import {
  computeSupplyNetwork,
  getActionSpCost,
  executeTacticalOrder,
  getRegroupTargets,
  getForcedMarchBonusSteps,
  executeReinforcementDeploy,
  getOrderSpCost,
  getRecruitSpCost,
  getMinePlacementTiles,
  applyTurnIncome
} from '../js/logistics.js';
import {
  proposeNAP,
  breakNAP,
  hasActiveNAP,
  proposeSupplyTransit,
  sendTribute,
  tickDiplomacyRound
} from '../js/diplomacy.js';
import { LANGS, setLanguage, t, getPieceText } from '../js/i18n.js';
import { OnlineRoomManager } from '../js/net.js';
import {
  AI_DIFFICULTY_PROFILES,
  BOT_LADDER,
  PUZZLE_CATALOG,
  createPuzzleMatch,
  chooseAIAction,
  chooseAIActionAsync,
  chooseDuckPlacement,
  computeAIDeliberationMs,
  executeAIDraft,
  evaluatePosition,
  computeMaterialSummary,
  classifyPlayedMove,
  computeAccuracyStats
} from '../js/ai.js';

function makeEmptyState(width = 8, height = 8, ruleOverrides = {}) {
  const state = createMatchState({
    boardId: width === 8 ? 'classic_8x8' : 'grand_10x10',
    playerCount: 2,
    deployment: 'draft',
    rules: {
      classicCheckmate: false,
      kingCapture: true,
      castling: false,
      enPassant: false,
      logistics: true,
      ...ruleOverrides
    }
  });
  state.pieces = [];
  state.factions.forEach((f) => { f.sp = 30; });
  return state;
}

function addUnit(state, type, owner, x, y, extra = {}) {
  const p = {
    uid: `t${state.nextPieceUid++}`,
    type,
    owner,
    x,
    y,
    hasMoved: false,
    entrenched: false,
    forcedMarch: false,
    promotedFrom: null,
    isRoyal: type === 'king',
    ...extra
  };
  state.pieces.push(p);
  return p;
}

test('Phase 1: Piece roster contains 31 declarative piece types with valid vectors', () => {
  assert.ok(PIECE_LIST.length >= 28, `Expected >= 28 pieces, got ${PIECE_LIST.length}`);
  assert.equal(PIECE_LIST.length, 31);
  for (const def of PIECE_LIST) {
    assert.ok(def.id && def.name && def.shortCode);
    assert.ok(def.vectors && Array.isArray(def.vectors.slides) && Array.isArray(def.vectors.leaps));
    assert.ok(Array.isArray(def.vectors.steps) && Array.isArray(def.vectors.ranged));
    assert.ok(Array.isArray(def.svgPaths) && def.svgPaths.length > 0);
  }
});

test('Phase 1: Picket enforces minDist 2 and stops at distance-1 blocker', () => {
  const s = makeEmptyState(8, 8);
  addUnit(s, 'king', 0, 0, 7);
  addUnit(s, 'king', 1, 7, 0);
  const pk = addUnit(s, 'picket', 0, 3, 4);
  // Place enemy blocker at (4,3) (distance 1 NE)
  addUnit(s, 'pawn', 1, 4, 3);

  const moves = getLegalMovesForPiece(s, pk.uid);
  // Must NOT be able to stop at any distance-1 diagonal
  for (const m of moves) {
    const dist = Math.abs(m.toX - pk.x);
    assert.ok(dist >= 2, `Picket moved to dist ${dist}`);
  }
  // NE ray beyond (4,3) must also be blocked (cannot jump to (5,2))
  assert.equal(moves.some((m) => m.toX === 5 && m.toY === 2), false);
  // NW ray unobstructed can land at (1,2) (dist 2)
  assert.equal(moves.some((m) => m.toX === 1 && m.toY === 2), true);
});

test('Phase 1: Leapers ignore blocking ring & Courier performs non-capturing ortho step', () => {
  const s = makeEmptyState(10, 10);
  addUnit(s, 'king', 0, 0, 9);
  addUnit(s, 'king', 1, 9, 0);

  const testCases = [
    ['camel', 5, 5, 8, 6],
    ['giraffe', 5, 5, 9, 6],
    ['zebra', 5, 5, 8, 7],
    ['antelope', 5, 5, 9, 8],
    ['alfil', 5, 5, 7, 7],
    ['dabbaba', 5, 5, 7, 5],
    ['trireme', 5, 5, 7, 7]
  ];

  for (const [type, sx, sy, tx, ty] of testCases) {
    s.pieces = s.pieces.filter((p) => p.type === 'king');
    const leaper = addUnit(s, type, 0, sx, sy);
    // Surround completely with 8 blocking pawns
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx !== 0 || dy !== 0) addUnit(s, 'pawn', 0, sx + dx, sy + dy);
      }
    }
    const moves = getLegalMovesForPiece(s, leaper.uid);
    assert.equal(
      moves.some((m) => m.toX === tx && m.toY === ty),
      true,
      `${type} failed to leap over blockers to (${tx},${ty})`
    );
  }

  // Courier ortho scout step cannot capture
  s.pieces = s.pieces.filter((p) => p.type === 'king');
  const cr = addUnit(s, 'courier', 0, 4, 4);
  addUnit(s, 'pawn', 1, 4, 3); // ortho enemy
  addUnit(s, 'pawn', 1, 5, 3); // diag enemy
  const cMoves = getLegalMovesForPiece(s, cr.uid);
  assert.equal(cMoves.some((m) => m.toX === 4 && m.toY === 3), false, 'Courier ortho step must not capture');
  assert.equal(cMoves.some((m) => m.toX === 4 && m.toY === 5), true, 'Courier ortho step to empty square works');
  assert.equal(cMoves.some((m) => m.toX === 5 && m.toY === 3 && m.isCapture), true, 'Courier diagonal slide captures');
});

test('Phase 1: Spearman, Catapult, Berserker, and Specialized Branch Pawns', () => {
  const s = makeEmptyState(8, 8);
  addUnit(s, 'king', 0, 0, 7);
  addUnit(s, 'king', 1, 7, 0);

  // Spearman: forward 1 (no capture), forward 2 ranged capture without moving
  const sp = addUnit(s, 'spearman', 0, 2, 5);
  addUnit(s, 'pawn', 1, 2, 3);
  const spMoves = getLegalMovesForPiece(s, sp.uid);
  const rangedKill = spMoves.find((m) => m.toX === 2 && m.toY === 3 && m.isRanged);
  assert.ok(rangedKill, 'Spearman must target 2 squares forward');
  applyActionCore(s, rangedKill);
  assert.equal(sp.x, 2);
  assert.equal(sp.y, 5, 'Spearman must NOT move on ranged capture');

  // Catapult: arcs 2-3 squares over intervening pawn (+2 SP)
  const cat = addUnit(s, 'catapult', 0, 4, 5);
  addUnit(s, 'pawn', 0, 4, 4); // friendly blocker at dist 1
  addUnit(s, 'rook', 1, 4, 2); // enemy target at dist 3
  const catMoves = getLegalMovesForPiece(s, cat.uid);
  const fire = catMoves.find((m) => m.toX === 4 && m.toY === 2 && m.isRanged);
  assert.ok(fire && fire.spExtra === 2, 'Catapult must arc over blocker to dist 3 with +2 SP');
  applyActionCore(s, fire);
  assert.equal(cat.y, 5, 'Catapult stays stationary when firing');

  // Berserker: straight or diagonal forward move & capture
  const bz = addUnit(s, 'berserker', 0, 6, 4);
  addUnit(s, 'pawn', 1, 6, 3);
  const bzMoves = getLegalMovesForPiece(s, bz.uid);
  assert.equal(bzMoves.some((m) => m.toX === 6 && m.toY === 3 && m.isCapture), true);
  assert.equal(bzMoves.some((m) => m.toX === 5 && m.toY === 3), true);

  // Specialized Pawn (pawn_knight) promotes strictly to knight
  const pn = addUnit(s, 'pawn_knight', 0, 1, 1);
  const pnMove = getLegalMovesForPiece(s, pn.uid).find((m) => m.toX === 1 && m.toY === 0);
  assert.ok(pnMove && pnMove.promotes);
  assert.deepEqual(pnMove.promoteChoices, ['knight']);
});

test('Phase 2: All 8 board geometries, Chess960 invariants, Prince & Decoy King', () => {
  for (const b of BOARD_CATALOG) {
    const pc = b.supportedPlayers[b.supportedPlayers.length - 1];
    const setup = createBoardSetup({
      boardId: b.id,
      playerCount: pc,
      rules: { citadels: true, logistics: true, kingOfTheHill: true }
    });
    assert.equal(setup.factions.length, pc);
    const coords = new Set(setup.pieces.map((p) => `${p.x},${p.y}`));
    assert.equal(coords.size, setup.pieces.length, `Overlap detected on ${b.id}`);
  }

  // Chess960 invariants
  for (let i = 0; i < 20; i++) {
    const rank = generateChess960Rank();
    const bIdx = rank.map((v, idx) => (v === 'bishop' ? idx : -1)).filter((x) => x >= 0);
    assert.notEqual(bIdx[0] % 2, bIdx[1] % 2, 'Chess960 bishops must be on opposite colors');
    const rIdx = rank.map((v, idx) => (v === 'rook' ? idx : -1)).filter((x) => x >= 0);
    const kIdx = rank.indexOf('king');
    assert.ok(rIdx[0] < kIdx && kIdx < rIdx[1], 'Chess960 King must be between Rooks');
  }

  // Prince inherits royal crown when King falls; Decoy King does not lose game
  const s = makeEmptyState(8, 8);
  const k0 = addUnit(s, 'king', 0, 4, 7);
  const pr0 = addUnit(s, 'prince', 0, 3, 7);
  const dk0 = addUnit(s, 'decoy_king', 0, 2, 7);
  addUnit(s, 'king', 1, 4, 0);
  const r1 = addUnit(s, 'rook', 1, 2, 0);

  // Capture Decoy King first -> Faction 0 stays alive
  applyActionCore(s, {
    kind: 'slide', pieceUid: r1.uid, owner: 1, fromX: 2, fromY: 0, toX: 2, toY: 7,
    isCapture: true, capturedUid: dk0.uid
  });
  assert.equal(s.factions[0].eliminated, false, 'Losing Decoy King must NOT eliminate faction');

  // Capture true King -> Prince ascends to Royal Crown!
  applyActionCore(s, {
    kind: 'slide', pieceUid: r1.uid, owner: 1, fromX: 2, fromY: 7, toX: 4, toY: 7,
    isCapture: true, capturedUid: k0.uid
  });
  assert.equal(pr0.isRoyal, true, 'Prince must inherit Royal status when King is captured');
  assert.equal(s.factions[0].eliminated, false, 'Faction with surviving Prince stays alive');
});

test('Phase 2: Atomic, KotH, Three-Check, Antichess, Crazyhouse, and Vassalage', () => {
  // Atomic 3x3 blast spares pawns
  const atomic = makeEmptyState(8, 8, { atomic: true });
  addUnit(atomic, 'king', 0, 0, 7);
  addUnit(atomic, 'king', 1, 7, 0);
  const q0 = addUnit(atomic, 'queen', 0, 4, 6);
  addUnit(atomic, 'rook', 1, 4, 4); // impact target
  addUnit(atomic, 'knight', 1, 5, 4); // collateral non-pawn
  const colPawn = addUnit(atomic, 'pawn', 1, 3, 4); // collateral pawn survives!
  const capMove = getLegalMovesForPiece(atomic, q0.uid).find((m) => m.toX === 4 && m.toY === 4);
  applyActionCore(atomic, capMove);
  assert.equal(atomic.pieces.some((p) => p.uid === colPawn.uid), true, 'Atomic blast spares collateral pawns');
  assert.equal(atomic.pieces.some((p) => p.type === 'knight' || p.type === 'rook' || p.type === 'queen'), false);

  // King of the Hill
  const koth = makeEmptyState(8, 8, { kingOfTheHill: true });
  const kk0 = addUnit(koth, 'king', 0, 3, 5);
  addUnit(koth, 'king', 1, 7, 0);
  const hillMove = getLegalMovesForPiece(koth, kk0.uid).find((m) => m.toX === 3 && m.toY === 4);
  applyActionCore(koth, hillMove);
  assert.equal(koth.winner?.factionId, 0);

  // Antichess mandatory capture + win on 0 pieces
  const anti = makeEmptyState(8, 8, { antichess: true });
  const ap0 = addUnit(anti, 'rook', 0, 4, 4);
  addUnit(anti, 'pawn', 1, 4, 2);
  const antiMoves = getLegalActionsForFaction(anti, 0);
  assert.equal(antiMoves.length, 1, 'Antichess enforces mandatory capture');
  assert.equal(antiMoves[0].toX, 4);
  assert.equal(antiMoves[0].toY, 2);

  // Crazyhouse capture adds demoted unit to pocket and drops cleanly
  const ch = makeEmptyState(8, 8, { crazyhouse: true });
  addUnit(ch, 'king', 0, 0, 7);
  addUnit(ch, 'king', 1, 7, 0);
  const chQ = addUnit(ch, 'queen', 0, 3, 5);
  const chVictim = addUnit(ch, 'rook', 1, 3, 3, { promotedFrom: 'pawn' });
  const chCap = getLegalMovesForPiece(ch, chQ.uid).find((m) => m.toX === 3 && m.toY === 3);
  applyActionCore(ch, chCap);
  assert.deepEqual(ch.pockets[0], ['pawn'], 'Promoted piece reverts to pawn in Crazyhouse pocket');
  const drops = getLegalActionsForFaction(ch, 0).filter((m) => m.kind === 'drop');
  assert.ok(drops.length > 0, 'Crazyhouse drop moves generated');
  applyActionCore(ch, drops[0]);
  assert.equal(ch.pockets[0].length, 0, 'Pocket empties after drop');

  // Three-Check victory
  const tc = makeEmptyState(8, 8, { classicCheckmate: true, kingCapture: false, threeCheck: true });
  addUnit(tc, 'king', 0, 0, 7);
  addUnit(tc, 'king', 1, 4, 0);
  const tcRook = addUnit(tc, 'rook', 0, 3, 2);
  tc.factions[0].checksDelivered = 2;
  const checkMove = getLegalMovesForPiece(tc, tcRook.uid).find((m) => m.toX === 4 && m.toY === 2);
  applyActionCore(tc, checkMove);
  assert.equal(tc.winner?.factionId, 0, '3rd check triggers Three-Check victory');

  // Tamerlane Citadel Conquest
  const tam = createMatchState(VARIANT_PRESETS.tamerlane);
  // Clear opponent's pieces except King far left so Red King can step cleanly into (12,1)
  tam.pieces = tam.pieces.filter((p) => p.owner === 0 || p.isRoyal);
  const tamKing = tam.pieces.find((p) => p.owner === 0 && p.isRoyal);
  tamKing.x = 11;
  tamKing.y = 1;
  const citadelMove = getLegalMovesForPiece(tam, tamKing.uid).find((m) => m.toX === 12 && m.toY === 1);
  assert.ok(citadelMove, 'King can enter enemy Citadel at (12,1)');
  applyActionCore(tam, citadelMove);
  assert.equal(tam.winner?.factionId, 0, 'Entering enemy Citadel wins Tamerlane match');

  // Vassalage in 4-Player Cross
  const vState = createMatchState(VARIANT_PRESETS.four_player);
  const f1King = vState.pieces.find((p) => p.owner === 1 && p.isRoyal);
  const f0Queen = vState.pieces.find((p) => p.owner === 0 && p.type === 'queen');
  f0Queen.x = f1King.x + 1;
  f0Queen.y = f1King.y;
  const f1NonRoyalCount = vState.pieces.filter((p) => p.owner === 1 && !p.isRoyal).length;
  const f0BeforeCount = vState.pieces.filter((p) => p.owner === 0).length;
  const killMove = getLegalMovesForPiece(vState, f0Queen.uid).find((m) => m.toX === f1King.x && m.toY === f1King.y);
  applyActionCore(vState, killMove);
  assert.equal(vState.factions[1].vassalOf, 0, 'Eliminated faction becomes vassal of conqueror');
  assert.equal(
    vState.pieces.filter((p) => p.owner === 0).length,
    f0BeforeCount + f1NonRoyalCount,
    'Surviving vassal troops transfer to conqueror'
  );
});

test('Phase 3: BFS Supply Lines, Encirclement 2× SP Penalty, Entrench, Forced March & Regroup', () => {
  const s = makeEmptyState(8, 8, { logistics: true });
  addUnit(s, 'king', 0, 4, 7);
  addUnit(s, 'king', 1, 4, 0);
  const n0 = addUnit(s, 'knight', 0, 4, 4);

  // Initially supplied straight down file 4
  const net1 = computeSupplyNetwork(s, 0);
  assert.equal(net1.suppliedPieces.get(n0.uid).supplied, true);
  assert.equal(getActionSpCost(s, { pieceUid: n0.uid, spExtra: 0 }, net1), 2);

  // Completely encircle knight at (4,4) with 4 enemy pieces orthogonally -> cut off!
  addUnit(s, 'pawn', 1, 4, 3);
  addUnit(s, 'pawn', 1, 4, 5);
  addUnit(s, 'pawn', 1, 3, 4);
  addUnit(s, 'pawn', 1, 5, 4);
  const net2 = computeSupplyNetwork(s, 0);
  assert.equal(net2.suppliedPieces.get(n0.uid).supplied, false, 'Knight surrounded orthogonally must lose supply');
  assert.equal(getActionSpCost(s, { pieceUid: n0.uid, spExtra: 0 }, net2), 4, 'Cut-off unit pays 2x SP move cost');

  // Forced March waives 2x penalty & allows bonus step
  const fm = executeTacticalOrder(s, 0, 'forced_march', { pieceUid: n0.uid });
  assert.equal(fm.ok, true);
  assert.equal(getActionSpCost(s, { pieceUid: n0.uid, spExtra: 0 }, net2), 2, 'Forced March ignores cut-off penalty');
  assert.ok(getForcedMarchBonusSteps(s, n0.uid).length > 0);

  // Entrench grants ranged immunity & +3 SP assault surcharge
  const p0 = addUnit(s, 'pawn', 0, 1, 4);
  const sp1 = addUnit(s, 'spearman', 1, 1, 2); // aligned 2 squares north of p0!
  assert.equal(getLegalMovesForPiece(s, sp1.uid).some((m) => m.isRanged && m.toX === 1 && m.toY === 4), true);
  executeTacticalOrder(s, 0, 'entrench', { pieceUid: p0.uid });
  assert.equal(getLegalMovesForPiece(s, sp1.uid).some((m) => m.isRanged && m.toX === 1 && m.toY === 4), false, 'Entrench blocks ranged fire');
  assert.equal(
    getActionSpCost(s, { pieceUid: sp1.uid, capturedUid: p0.uid, spExtra: 0 }),
    4,
    'Entrenched target adds +3 SP assault surcharge (1 + 3 = 4)'
  );

  // Regroup targets + Reinforcement deploy
  const rTargets = getRegroupTargets(s, p0.uid);
  assert.ok(rTargets.length > 0, 'Regroup finds retreat squares toward King');
  const dep = executeReinforcementDeploy(s, 0, 'rook', 3, 7);
  assert.equal(dep.ok, true);
});

test('Phase 4: Smart AI plays 8-Player Octagon (20×20) & Army Draft without errors', () => {
  const s8 = createMatchState(VARIANT_PRESETS.wargame_8p);
  for (let ply = 0; ply < 24; ply++) {
    if (s8.phase === 'GAME_OVER') break;
    const f = s8.factions[s8.activeFactionIndex];
    if (!f.eliminated) {
      const avail = checkTurnAvailability(s8, f.id);
      if (avail.status === 'ok') {
        const act = chooseAIAction(s8, f.id);
        if (act.type === 'move') applyActionCore(s8, act.move);
        else if (act.type === 'reinforce') executeReinforcementDeploy(s8, f.id, act.pieceType, act.x, act.y);
        else if (act.type === 'order') executeTacticalOrder(s8, f.id, act.orderType, act.params);
      }
    }
    s8.activeFactionIndex = (s8.activeFactionIndex + 1) % s8.factions.length;
  }
  assert.ok(s8.pieces.length > 0);

  // Army Draft AI test
  const draftState = createMatchState({
    ...VARIANT_PRESETS.classic,
    deployment: 'draft',
    draftBudget: 40,
    rules: { ...VARIANT_PRESETS.classic.rules, logistics: true }
  });
  const logs = executeAIDraft(draftState, 1);
  assert.ok(logs.length >= 3, 'AI Drafted multiple units within SP budget');
  assert.equal(draftState.factions[1].draftReady, true);
});

test('Phase 5: EN/RU i18n completeness, Diplomacy NAP/Transit/Tribute & early break penalty', () => {
  // Check EN and RU dictionaries cover all 31 pieces, 7 presets, and 5 doctrines
  for (const lang of ['en', 'ru']) {
    setLanguage(lang);
    for (const p of PIECE_LIST) {
      const txt = getPieceText(p.id);
      assert.ok(txt.name && txt.desc, `Missing ${lang} translation for piece ${p.id}`);
    }
    for (const pid of Object.keys(VARIANT_PRESETS)) {
      assert.ok(t(`presets.${pid}.name`), `Missing ${lang} preset ${pid}`);
    }
    for (const did of Object.keys(FACTION_DOCTRINES)) {
      assert.ok(t(`doctrines.${did}.name`), `Missing ${lang} doctrine ${did}`);
    }
    assert.ok(LANGS[lang].btnDiplomacy && LANGS[lang].orderMine);
  }
  setLanguage('en');

  // Diplomacy: 5-turn NAP blocks capture; breaking early deducts 6 SP & applies -2 SP morale penalty
  const s4 = createMatchState({
    ...VARIANT_PRESETS.four_player,
    players: [
      { isAI: false }, { isAI: false }, { isAI: false }, { isAI: false }
    ]
  });
  const napRes = proposeNAP(s4, 0, 1);
  assert.equal(napRes.ok, true);
  assert.equal(hasActiveNAP(s4, 0, 1), true);

  // Move Red Queen adjacent to Blue Pawn and verify NAP blocks capture
  const f0Q = s4.pieces.find((p) => p.owner === 0 && p.type === 'queen');
  const f1P = s4.pieces.find((p) => p.owner === 1 && p.type === 'pawn');
  f0Q.x = f1P.x + 1;
  f0Q.y = f1P.y;
  assert.equal(
    getLegalMovesForPiece(s4, f0Q.uid).some((m) => m.toX === f1P.x && m.toY === f1P.y),
    false,
    'Active NAP must block capturing ally piece'
  );

  // Supply Transit Treaty allows BFS through ally
  const trRes = proposeSupplyTransit(s4, 0, 1);
  assert.equal(trRes.ok, true);
  const netWithTransit = computeSupplyNetwork(s4, 0);
  assert.equal(netWithTransit.suppliedPieces.size > 0, true);

  // SP Tribute transfers SP
  const spBefore0 = s4.factions[0].sp;
  const spBefore2 = s4.factions[2].sp;
  assert.equal(sendTribute(s4, 0, 2, 5).ok, true);
  assert.equal(s4.factions[0].sp, spBefore0 - 5);
  assert.equal(s4.factions[2].sp, spBefore2 + 5);

  // Breaking NAP early costs 6 SP and inflicts 2-turn -2 SP morale penalty
  const spBeforeBreak = s4.factions[0].sp;
  assert.equal(breakNAP(s4, 0, 1).ok, true);
  assert.equal(hasActiveNAP(s4, 0, 1), false);
  assert.equal(s4.factions[0].sp, Math.max(-3, spBeforeBreak - 6));
  const inc = applyTurnIncome(s4, 0);
  assert.equal(inc.moralePenalty, 2, 'Morale penalty must reduce income by 2 SP');

  // Tick NAP duration
  proposeNAP(s4, 1, 2);
  for (let i = 0; i < 5; i++) tickDiplomacyRound(s4);
  assert.equal(hasActiveNAP(s4, 1, 2), false, '5-turn NAP expires after 5 rounds');
});

test('Phase 5: Tactical Terrain, Sapper Mines, Fog of War & All 5 National Doctrines', () => {
  // Terrain: Forest stops slides, Mountain & River block moves/slides, Ford crosses, Leapers jump
  const s = makeEmptyState(10, 10, { terrain: true, fogOfWar: true });
  addUnit(s, 'king', 0, 0, 9);
  addUnit(s, 'king', 1, 9, 0);

  s.tiles[5][4].terrain = 'forest';
  s.tiles[6][4].terrain = 'none';
  s.tiles[4][4].terrain = 'none';
  s.tiles[5][6].terrain = 'mountain';
  s.tiles[5][7].terrain = 'river';
  s.tiles[5][8].terrain = 'ford';

  const rook = addUnit(s, 'rook', 0, 4, 8);
  const rMoves = getLegalMovesForPiece(s, rook.uid);
  assert.equal(rMoves.some((m) => m.toX === 4 && m.toY === 5), true, 'Rook enters Forest square');
  assert.equal(rMoves.some((m) => m.toX === 4 && m.toY === 4), false, 'Forest stops Rook sliding further');

  const rookH = addUnit(s, 'rook', 0, 5, 5);
  const rhMoves = getLegalMovesForPiece(s, rookH.uid);
  assert.equal(rhMoves.some((m) => m.toX === 6 && m.toY === 5), false, 'Mountain blocks land movement');
  assert.equal(rhMoves.some((m) => m.toX === 8 && m.toY === 5), false, 'Mountain blocks sliding across');

  const camel = addUnit(s, 'camel', 0, 5, 5); // (3,1) leap -> (8,4) or (8,6) or (2,4), leaps over mountain/river
  assert.equal(
    getLegalMovesForPiece(s, camel.uid).some((m) => m.toX === 8 && m.toY === 6),
    true,
    'Leaper jumps cleanly over Mountain/River'
  );

  // Sapper Mines: infantry plants mine; mountain (2,5) rejected; non-royal stepper destroyed; Royal stunned -4 SP
  const pawn0 = addUnit(s, 'pawn', 0, 2, 6);
  const mineTiles = getMinePlacementTiles(s, pawn0.uid);
  assert.equal(mineTiles.some((t) => t.x === 2 && t.y === 5), false, 'Mountain cannot accept Sapper Mine');
  assert.ok(mineTiles.some((t) => t.x === 3 && t.y === 5));
  const mRes = executeTacticalOrder(s, 0, 'plant_mine', { pieceUid: pawn0.uid, toX: 3, toY: 5 });
  assert.equal(mRes.ok, true);
  assert.equal(s.mines.length, 1);

  const enemyN = addUnit(s, 'knight', 1, 2, 3);
  const stepMine = getLegalMovesForPiece(s, enemyN.uid).find((m) => m.toX === 3 && m.toY === 5);
  const mineEv = applyActionCore(s, stepMine);
  assert.ok(mineEv.mineTriggered && !mineEv.mineTriggered.royalStun);
  assert.equal(s.pieces.some((p) => p.uid === enemyN.uid), false, 'Non-royal stepper destroyed by Sapper Mine');

  // Royal stun by Sapper Mine
  executeTacticalOrder(s, 0, 'plant_mine', { pieceUid: pawn0.uid, toX: 3, toY: 5 });
  const k1 = s.pieces.find((p) => p.owner === 1 && p.isRoyal);
  k1.x = 3; k1.y = 4;
  s.factions[1].sp = 10;
  const kStep = getLegalMovesForPiece(s, k1.uid).find((m) => m.toX === 3 && m.toY === 5);
  const kMineEv = applyActionCore(s, kStep);
  assert.equal(kMineEv.mineTriggered.royalStun, true);
  assert.equal(s.factions[1].sp, 6, 'Royal commander survives Sapper Mine with -4 SP shock stun');

  // Fog of War visibility excludes distant unexplored corner
  const vis = computeVisibilitySet(s, 0);
  assert.equal(vis.has('0,9'), true);
  assert.equal(vis.has('9,0'), false);

  // National Doctrines verification
  const docState = createMatchState({
    boardId: 'grand_10x10',
    playerCount: 2,
    deployment: 'draft',
    rules: { logistics: true, terrain: true },
    players: [
      { doctrine: 'nomad', isAI: false },
      { doctrine: 'siege', isAI: false }
    ]
  });
  docState.pieces = [];
  addUnit(docState, 'king', 0, 0, 9);
  addUnit(docState, 'king', 1, 9, 0);
  docState.factions[0].sp = 20;
  docState.factions[1].sp = 20;
  const kNomad = addUnit(docState, 'knight', 0, 2, 7);
  assert.equal(getActionSpCost(docState, { pieceUid: kNomad.uid }), 1, 'Nomadic Horde discounts Leaper move -1 SP');

  const catSiege = addUnit(docState, 'catapult', 1, 5, 0);
  addUnit(docState, 'pawn', 0, 5, 4); // Distance 4!
  assert.equal(
    getLegalMovesForPiece(docState, catSiege.uid).some((m) => m.toX === 5 && m.toY === 4 && m.isRanged),
    true,
    'Siege Engineering Corps extends Catapult max range to 4'
  );
  assert.equal(getOrderSpCost(docState, 1, 'entrench'), 1, 'Siege Entrench costs 1 SP');

  docState.factions[0].doctrine = 'mercantile';
  addUnit(docState, 'baggage_train', 0, 0, 9);
  assert.equal(applyTurnIncome(docState, 0).baggageBonus, 4, 'Mercantile Baggage yields +4 SP/turn');
  assert.equal(getRecruitSpCost(docState, 0, 'rook'), 5, 'Mercantile Shop discounts units by 1 SP');

  docState.factions[0].doctrine = 'zealot';
  const zPawn = addUnit(docState, 'pawn', 0, 5, 5);
  addUnit(docState, 'pawn', 1, 5, 4);
  addUnit(docState, 'pawn', 1, 5, 6);
  addUnit(docState, 'pawn', 1, 4, 5);
  addUnit(docState, 'pawn', 1, 6, 5);
  const zNet = computeSupplyNetwork(docState, 0);
  assert.equal(zNet.suppliedPieces.get(zPawn.uid).supplied, false);
  assert.equal(getActionSpCost(docState, { pieceUid: zPawn.uid }, zNet), 1, 'Zealot Infantry ignores 2x encirclement cost');
  const zForage = executeTacticalOrder(docState, 0, 'forage', { pieceUid: zPawn.uid });
  assert.ok(zForage.ok && zForage.zealotBonusUid === zPawn.uid, 'Zealot Forage grants +1 step readiness');
});

test('Phase 6: AI Difficulty profiles, Grandmaster 2-ply safety, Deliberation pacing & Mobile i18n', async () => {
  for (const lang of ['en', 'ru']) {
    setLanguage(lang);
    assert.ok(LANGS[lang].mobTabFactions && LANGS[lang].mobTabOrders && LANGS[lang].mobTabInspector);
    assert.ok(LANGS[lang].diffNovice && LANGS[lang].diffTactician && LANGS[lang].diffGrandmaster);
    assert.ok(LANGS[lang].aiThinkingStatus && LANGS[lang].aiThinkingBadge);
  }
  setLanguage('en');

  assert.equal(AI_DIFFICULTY_PROFILES.novice.depth, 0);
  assert.equal(AI_DIFFICULTY_PROFILES.tactician.depth, 1);
  assert.equal(AI_DIFFICULTY_PROFILES.grandmaster.depth, 2);

  // Simple 8x8 opening position deliberation stays in 600-1200ms band
  const simpleState = createMatchState(VARIANT_PRESETS.classic);
  const simpleMs = computeAIDeliberationMs(simpleState, 1, { difficulty: 'tactician' });
  assert.ok(simpleMs >= 600 && simpleMs <= 1200, `Expected simple delay 600-1200ms, got ${simpleMs}`);

  // Complex 20x20 8-player position deliberation scales into 1500-3200ms band
  const complexState = createMatchState(VARIANT_PRESETS.wargame_8p);
  const complexMs = computeAIDeliberationMs(complexState, 1, { difficulty: 'grandmaster' });
  assert.ok(complexMs >= 1500 && complexMs <= 3200, `Expected complex delay 1500-3200ms, got ${complexMs}`);

  // Grandmaster 2-ply avoids moving Queen onto a defended trap square where Pawn captures Queen
  const trapState = makeEmptyState(8, 8, { classicCheckmate: true, kingCapture: false, logistics: false });
  addUnit(trapState, 'king', 0, 0, 7);
  addUnit(trapState, 'pawn', 0, 4, 5); // Defends (3,4)
  addUnit(trapState, 'pawn', 0, 3, 4); // Bait pawn on (3,4) protected by (4,5)!
  addUnit(trapState, 'king', 1, 7, 0);
  const gmQueen = addUnit(trapState, 'queen', 1, 3, 1);

  const asyncRes = await chooseAIActionAsync(trapState, 1, { difficulty: 'grandmaster' });
  assert.equal(asyncRes.action.type, 'move');
  assert.notEqual(
    `${asyncRes.action.move.toX},${asyncRes.action.move.toY}`,
    '3,4',
    'Grandmaster 2-ply should not trade Queen for a defended Pawn'
  );
  assert.equal(gmQueen.type, 'queen');
});

test('Phase 7A: Shogi 9×9 Generals, Lance, Knight, Last-3-Rank Promotion & Nifu Drops', () => {
  assert.equal(ALL_PIECE_LIST.length, 40);
  const s = createMatchState(VARIANT_PRESETS.shogi);
  assert.equal(s.width, 9);
  assert.equal(s.height, 9);

  // Clear interior for direct unit checks
  s.pieces = s.pieces.filter((p) => p.type === 'king');

  // Silver General promotes to Gold General in opponent last 3 ranks (y <= 2 for player 0)
  const sg = addUnit(s, 'silver_general', 0, 4, 3);
  const sgMove = getLegalMovesForPiece(s, sg.uid).find((m) => m.toX === 4 && m.toY === 2);
  assert.ok(sgMove && sgMove.promotes && sgMove.promoteChoices[0] === 'gold_general');
  applyActionCore(s, { ...sgMove, promoteTo: 'gold_general' });
  assert.equal(sg.type, 'gold_general');

  // Rook -> Dragon King, Bishop -> Dragon Horse
  const rk = addUnit(s, 'rook', 0, 1, 3);
  const rkMove = getLegalMovesForPiece(s, rk.uid).find((m) => m.toX === 1 && m.toY === 2);
  assert.ok(rkMove && rkMove.promotes && rkMove.promoteChoices[0] === 'dragon_king');
  applyActionCore(s, { ...rkMove, promoteTo: 'dragon_king' });
  assert.equal(rk.type, 'dragon_king');
  assert.equal(getLegalMovesForPiece(s, rk.uid).some((m) => m.toX === 2 && m.toY === 1), true, 'Dragon King steps diagonally');

  const bs = addUnit(s, 'bishop', 0, 6, 3);
  const bsMove = getLegalMovesForPiece(s, bs.uid).find((m) => m.toX === 7 && m.toY === 2);
  assert.ok(bsMove && bsMove.promotes && bsMove.promoteChoices[0] === 'dragon_horse');

  // Nifu rule: existing unpromoted pawn on file 3 forbids dropping another pawn on file 3
  addUnit(s, 'pawn', 0, 3, 5);
  s.pockets[0].push('pawn');
  const drops = getLegalActionsForFaction(s, 0).filter((m) => m.kind === 'drop' && m.dropType === 'pawn');
  assert.equal(drops.some((d) => d.toX === 3), false, 'Nifu forbids pawn drop on file with existing unpromoted pawn');
  assert.equal(drops.some((d) => d.toX === 2 && d.toY === 4), true, 'Pawn drop allowed on clean file');
  assert.equal(drops.some((d) => d.toY === 0), false, 'Pawn cannot drop onto dead-end rank 0');

  // Capturing promoted Gold General demotes into base piece inside pocket
  const enemyPromoPawn = addUnit(s, 'gold_general', 1, 2, 3, { promotedFrom: 'pawn' });
  const l0 = addUnit(s, 'lance', 0, 2, 5);
  const lCap = getLegalMovesForPiece(s, l0.uid).find((m) => m.capturedUid === enemyPromoPawn.uid);
  assert.ok(lCap, 'Lance slides straight forward to capture');
  const pLenBefore = s.pockets[0].length;
  applyActionCore(s, lCap);
  assert.equal(s.pockets[0][pLenBefore], 'pawn', 'Captured promoted piece reverts to pawn in Shogi pocket');

  // Shogi Knight leaps 2 forward, 1 lateral
  const sk = addUnit(s, 'shogi_knight', 0, 5, 6);
  const skMoves = getLegalMovesForPiece(s, sk.uid);
  assert.equal(skMoves.some((m) => m.toX === 4 && m.toY === 4), true);
  assert.equal(skMoves.some((m) => m.toX === 6 && m.toY === 4), true);
  assert.equal(skMoves.some((m) => m.toY === 8), false, 'Shogi Knight only leaps forward');
});

test('Phase 7B: Xiangqi & Janggi Cannon Screen-Jump, Elephant River/Eye, Advisor Palace & Flying General', () => {
  const xq = createMatchState(VARIANT_PRESETS.xiangqi);
  assert.equal(xq.width, 9);
  assert.equal(xq.height, 10);

  // Flying General check: clear file 4 between Red King (4,9) and Black King (4,0)
  xq.pieces = [];
  addUnit(xq, 'king', 0, 4, 9);
  addUnit(xq, 'king', 1, 4, 0);
  const blocker = addUnit(xq, 'rook', 0, 4, 5);
  const openFileMove = getLegalMovesForPiece(xq, blocker.uid).find((m) => m.toX === 5 && m.toY === 5);
  assert.equal(openFileMove, undefined, 'Moving only blocker off file 4 violates Flying General');

  // Move Black King to x=5 so file 4 isn't facing, verify Cannon screen-jump & Elephant & Advisor
  xq.pieces.find((p) => p.owner === 1 && p.isRoyal).x = 5;
  blocker.x = 2; blocker.y = 5;

  // Cannon at (1, 7): can slide empty (1,6), cannot capture directly on 0 screens, captures over 1 screen ONLY
  const cn = addUnit(xq, 'cannon', 0, 1, 7);
  const screen1 = addUnit(xq, 'pawn', 0, 1, 5);
  const target1 = addUnit(xq, 'rook', 1, 1, 2);
  addUnit(xq, 'pawn', 1, 1, 1); // behind target1 -> 2 screens!
  const cnMoves = getLegalMovesForPiece(xq, cn.uid);
  assert.equal(cnMoves.some((m) => m.toX === 1 && m.toY === 6 && !m.isCapture), true, 'Cannon slides on empty square');
  assert.equal(cnMoves.some((m) => m.capturedUid === target1.uid), true, 'Cannon captures over 1 screen');
  assert.equal(cnMoves.some((m) => m.toX === 1 && m.toY === 1), false, 'Cannon cannot jump 2 screens');

  // Removing screen1: cannon CANNOT capture target1 directly without screen
  xq.pieces = xq.pieces.filter((p) => p.uid !== screen1.uid);
  assert.equal(getLegalMovesForPiece(xq, cn.uid).some((m) => m.capturedUid === target1.uid), false);

  // Xiangqi Elephant: blocked by eye, cannot cross center river (y < 5 for Player 0)
  const el = addUnit(xq, 'xiangqi_elephant', 0, 2, 5);
  const elMoves1 = getLegalMovesForPiece(xq, el.uid);
  assert.equal(elMoves1.some((m) => m.toY === 3), false, 'Xiangqi Elephant cannot cross river');
  assert.equal(elMoves1.some((m) => m.toX === 0 && m.toY === 7), true, 'Elephant moves 2-diag on own side');
  addUnit(xq, 'pawn', 0, 1, 6); // Eye square!
  assert.equal(getLegalMovesForPiece(xq, el.uid).some((m) => m.toX === 0 && m.toY === 7), false, 'Elephant blocked by eye square');

  // Advisor confined to 3x3 Palace (x:3..5, y:7..9)
  const adv = addUnit(xq, 'advisor', 0, 3, 7);
  const advMoves = getLegalMovesForPiece(xq, adv.uid);
  for (const m of advMoves) {
    assert.ok(m.toX >= 3 && m.toX <= 5 && m.toY >= 7 && m.toY <= 9, 'Advisor stays inside 3x3 Palace');
  }
  assert.equal(advMoves.length, 1);
  assert.equal(advMoves[0].toX, 4);
  assert.equal(advMoves[0].toY, 8);
});

test('Phase 7C: Capablanca 10×8, Makruk, Chaturanga, Horde 36 Pawns, Racing Kings, Duck Chess & Fog Classic', () => {
  // Capablanca 10x8
  const cap = createMatchState(VARIANT_PRESETS.capablanca);
  assert.equal(cap.width, 10);
  assert.equal(cap.height, 8);
  assert.equal(cap.pieces.filter((p) => p.type === 'archbishop').length, 2);
  assert.equal(cap.pieces.filter((p) => p.type === 'chancellor').length, 2);

  // Makruk: pawns start rank 3 (y=5) & rank 6 (y=2), promote strictly to Vizier on rank 6 (y=2) / 3 (y=5)
  const mk = createMatchState(VARIANT_PRESETS.makruk);
  const wMakPawn = mk.pieces.find((p) => p.owner === 0 && p.type === 'pawn');
  assert.equal(wMakPawn.y, 5);
  wMakPawn.y = 3;
  const bBlock = mk.pieces.filter((p) => p.owner === 1 && p.x === wMakPawn.x);
  for (const bp of bBlock) bp.y = 0; // clear target
  const mkMove = getLegalMovesForPiece(mk, wMakPawn.uid).find((m) => m.toY === 2);
  assert.ok(mkMove && mkMove.promotes);
  assert.deepEqual(mkMove.promoteChoices, ['vizier']);

  // Horde: 36 White pawns, no White King
  const hd = createMatchState(VARIANT_PRESETS.horde);
  assert.equal(hd.pieces.filter((p) => p.owner === 0).length, 36);
  assert.equal(hd.pieces.some((p) => p.owner === 0 && p.isRoyal), false);

  // Racing Kings: starts on ranks 1-2, checks forbidden, reaching y=0 wins
  const rk = createMatchState(VARIANT_PRESETS.racing_kings);
  assert.ok(rk.pieces.every((p) => p.y >= 6));
  for (const m of getLegalActionsForFaction(rk, 0)) {
    const sim = importMatchFEN(exportMatchFEN(rk), VARIANT_PRESETS.racing_kings);
    const matched = getLegalActionsForFaction(sim, 0).find((x) => x.fromX === m.fromX && x.fromY === m.fromY && x.toX === m.toX && x.toY === m.toY);
    if (matched) applyActionCore(sim, matched);
    assert.equal(getLegalActionsForFaction(sim, 1).length > 0 || sim.phase === 'GAME_OVER', true);
  }
  const rkEmpty = makeEmptyState(8, 8, { classicCheckmate: true, kingCapture: false, racingKings: true, logistics: false });
  const rKing0 = addUnit(rkEmpty, 'king', 0, 4, 1);
  addUnit(rkEmpty, 'king', 1, 7, 7);
  const winStep = getLegalMovesForPiece(rkEmpty, rKing0.uid).find((m) => m.toY === 0);
  applyActionCore(rkEmpty, winStep);
  assert.equal(rkEmpty.winner?.factionId, 0, 'First King to rank 8 wins Racing Kings');

  // Duck Chess: step 2 blocker blocks Rook, Knight leaps over Duck
  const dc = createMatchState(VARIANT_PRESETS.duck_chess);
  dc.pieces = [];
  addUnit(dc, 'king', 0, 0, 7);
  addUnit(dc, 'king', 1, 7, 0);
  const dRook = addUnit(dc, 'rook', 0, 3, 7);
  const dKnight = addUnit(dc, 'knight', 0, 2, 7);
  const m1 = getLegalMovesForPiece(dc, dRook.uid).find((m) => m.toX === 3 && m.toY === 6);
  applyActionCore(dc, m1);
  assert.equal(dc.pendingDuckPlacement, 0, 'Duck Chess waits for Duck placement after move');
  assert.ok(getLegalDuckSquares(dc).length > 50);
  const duckPlace = applyDuckPlacement(dc, 0, 3, 4);
  assert.equal(duckPlace.ok, true);
  const rookAfterDuck = getLegalMovesForPiece(dc, dRook.uid);
  assert.equal(rookAfterDuck.some((m) => m.toX === 3 && m.toY === 4), false, 'Cannot move onto Duck');
  assert.equal(rookAfterDuck.some((m) => m.toX === 3 && m.toY === 2), false, 'Rook blocked by Duck');
  assert.equal(
    getLegalMovesForPiece(dc, dKnight.uid).some((m) => m.toX === 3 && m.toY === 5),
    true,
    'Knight jumps cleanly'
  );

  // Fog Classic: visibility strictly matches occupied + destination squares
  const fg = createMatchState(VARIANT_PRESETS.fog_classic);
  const vis = computeVisibilitySet(fg, 0);
  assert.equal(vis.has('4,4'), true, 'Double pawn push e4 visible');
  assert.equal(vis.has('4,0'), false, 'Far enemy e8 hidden in Fog Classic');
});

test('Phase 7D: Premoves, 3-Fold/50-Move/Insuff. Material Draws, Chess Clocks, Eval/Badges/FEN/Puzzles & 20x20 Yielding', async () => {
  // 1. Premoves: queue valid & invalidated moves
  const pmState = createMatchState(VARIANT_PRESETS.classic);
  const wN = pmState.pieces.find((p) => p.owner === 0 && p.type === 'knight' && p.x === 6);
  const pmCandidates = getPremovePseudoMovesForPiece(pmState, 0, [], wN.uid);
  assert.equal(pmCandidates.some((m) => m.toX === 5 && m.toY === 5), true);
  queuePremove(pmState, 0, { pieceUid: wN.uid, fromX: 6, fromY: 7, toX: 5, toY: 5 });
  const execPm = popAndValidatePremove(pmState, 0);
  assert.equal(execPm.ok, true);
  assert.equal(execPm.action.toX, 5);

  // Invalidated premove clears remaining queue
  queuePremove(pmState, 0, { pieceUid: wN.uid, fromX: 6, fromY: 7, toX: 6, toY: 4 }); // illegal jump (0, -3)!
  const badPm = popAndValidatePremove(pmState, 0);
  assert.equal(badPm.ok, false);
  assert.equal(badPm.invalidated, true);
  assert.equal(pmState.premoveQueues[0].length, 0);

  // 2. Draw rules: Insufficient Material, 50-Move Rule, Threefold Repetition
  const insuff = makeEmptyState(8, 8, { logistics: false, classicCheckmate: true, kingCapture: false });
  addUnit(insuff, 'king', 0, 0, 7);
  addUnit(insuff, 'bishop', 0, 2, 7);
  addUnit(insuff, 'king', 1, 7, 0);
  assert.equal(hasInsufficientMaterial(insuff), true, 'K+B vs K is Insufficient Material');
  assert.equal(checkDrawConditions(insuff), 'Draw by Insufficient Material');

  const fifty = makeEmptyState(8, 8, { logistics: false });
  addUnit(fifty, 'king', 0, 0, 7);
  addUnit(fifty, 'rook', 0, 1, 7);
  addUnit(fifty, 'king', 1, 7, 0);
  fifty.halfMoveClock = 100;
  assert.equal(checkDrawConditions(fifty), 'Draw by 50-Move Rule');

  const rep = makeEmptyState(8, 8, { logistics: false, classicCheckmate: true, kingCapture: false });
  const rK0 = addUnit(rep, 'king', 0, 0, 7);
  addUnit(rep, 'rook', 0, 4, 7);
  const rK1 = addUnit(rep, 'king', 1, 7, 0);
  rep.activeFactionIndex = 0;
  // Shuttle kings back and forth 3 times
  const k0Back = { kind: 'step', pieceUid: rK0.uid, owner: 0, fromX: 1, fromY: 7, toX: 0, toY: 7 };
  const k0Fwd = { kind: 'step', pieceUid: rK0.uid, owner: 0, fromX: 0, fromY: 7, toX: 1, toY: 7 };
  const k1Back = { kind: 'step', pieceUid: rK1.uid, owner: 1, fromX: 6, fromY: 0, toX: 7, toY: 0 };
  const k1Fwd = { kind: 'step', pieceUid: rK1.uid, owner: 1, fromX: 7, fromY: 0, toX: 6, toY: 0 };
  for (let i = 0; i < 3; i++) {
    rep.activeFactionIndex = 0; applyActionCore(rep, k0Fwd);
    rep.activeFactionIndex = 1; applyActionCore(rep, k1Fwd);
    rep.activeFactionIndex = 0; applyActionCore(rep, k0Back);
    rep.activeFactionIndex = 1; applyActionCore(rep, k1Back);
    if (rep.phase === 'GAME_OVER') break;
  }
  assert.equal(rep.phase, 'GAME_OVER');
  assert.equal(rep.winner?.reason, 'Draw by Threefold Repetition');

  // 3. Chess Clocks & Flag-Fall
  const clk = createMatchState({ ...VARIANT_PRESETS.classic, timeControlId: 'bullet_1_0' });
  assert.equal(clk.factions[0].clockMs, 60000);
  applyClockIncrement(clk, 0);
  const flagRes = tickFactionClock(clk, 1, 61000);
  assert.equal(flagRes.flagged, true);
  assert.equal(clk.phase, 'GAME_OVER');
  assert.equal(clk.winner?.factionId, 0);

  // 4. Openings, Eval Bar, Badges, FEN/JSON & Puzzles
  const openSt = createMatchState(VARIANT_PRESETS.classic);
  const e2 = openSt.pieces.find((p) => p.owner === 0 && p.x === 4 && p.y === 6);
  const mE4 = getLegalMovesForPiece(openSt, e2.uid).find((m) => m.toX === 4 && m.toY === 4);
  const badge = classifyPlayedMove(openSt, mE4);
  assert.ok(typeof badge.badge === 'string');
  applyActionCore(openSt, mE4);
  const c7 = openSt.pieces.find((p) => p.owner === 1 && p.x === 2 && p.y === 1);
  applyActionCore(openSt, getLegalMovesForPiece(openSt, c7.uid).find((m) => m.toX === 2 && m.toY === 3));
  assert.equal(detectOpening(openSt), 'Sicilian Defense');
  assert.equal(evaluatePosition(openSt, 0).score !== undefined, true);
  assert.equal(typeof computeMaterialSummary(openSt)[0].material, 'number');

  const fenOut = exportMatchFEN(openSt);
  const fenIn = importMatchFEN(fenOut);
  assert.equal(fenIn.pieces.length, openSt.pieces.length);
  const jsonIn = importMatchJSON(exportMatchJSON(openSt));
  assert.equal(jsonIn.pieces.length, openSt.pieces.length);
  assert.equal(BOT_LADDER.length, 5);

  // All puzzles must execute their exact target solution cleanly
  for (const puz of PUZZLE_CATALOG) {
    const pSt = createPuzzleMatch(puz.id);
    const mv = getLegalActionsForFaction(pSt, 0).find(
      (m) => m.fromX === puz.solutionFrom.x && m.fromY === puz.solutionFrom.y && m.toX === puz.solutionTo.x && m.toY === puz.solutionTo.y
    );
    assert.ok(mv, `Puzzle ${puz.id} missing legal solution move`);
    applyActionCore(pSt, mv);
    if (puz.requireMate && !puz.solutionLine) {
      assert.equal(checkTurnAvailability(pSt, 1).status, 'checkmate', `Puzzle ${puz.id} must checkmate`);
    }
  }

  // 5. Async 20x20 8P Grandmaster frame-budget yielding
  const grand8 = createMatchState(VARIANT_PRESETS.wargame_8p);
  const yieldRes = await chooseAIActionAsync(grand8, 1, { difficulty: 'grandmaster', skipPreOrders: true });
  assert.ok(yieldRes.yields >= 3, `Expected multiple event-loop yields on 2-ply 20x20 search, got ${yieldRes.yields}`);

  // 6. Tactical Pause & Quick Tools EN/RU localization keys
  const pauseKeys = [
    'btnPause', 'btnTools', 'pauseTitle', 'pauseSubtitleFrozen', 'pauseSubtitleOnline',
    'pauseResume', 'pauseRestart', 'pauseSaveLoad', 'pauseLobby', 'pauseResign',
    'statusPaused', 'tipPause', 'tipTools'
  ];
  for (const lang of ['en', 'ru']) {
    for (const key of pauseKeys) {
      assert.ok(typeof LANGS[lang][key] === 'string' && LANGS[lang][key].length > 0, `Missing i18n key ${lang}.${key}`);
    }
    setLanguage(lang);
    const pausedTxt = t('statusPaused', { name: 'Alpha' });
    assert.equal(pausedTxt.includes('{name}'), false, `Uninterpolated token in ${lang}.statusPaused`);
    assert.ok(pausedTxt.includes('Alpha'));
    assert.equal(LANGS[lang].factions.length, 12, `${lang} must translate all 12 factions`);
  }
  setLanguage('en');
});

test('Phase 8: Canonical 2-12P Polygon & Circular Boards, Excludes 7/11, Ray-Bending & Circular Wrapping', () => {
  assert.deepEqual([...ALLOWED_PLAYER_COUNTS], [2, 3, 4, 5, 6, 8, 9, 10, 12]);
  assert.equal(FACTION_TEMPLATES.length, 12);
  for (const b of BOARD_CATALOG) {
    assert.equal(b.supportedPlayers.includes(7), false, `${b.id} must not allow 7 players`);
    assert.equal(b.supportedPlayers.includes(11), false, `${b.id} must not allow 11 players`);
  }

  const expected = [
    ['hex_3p', 3, 96, 48, 'star', true],
    ['cross_4p', 4, 160, 64, 'grid', false],
    ['pentagon_5p', 5, 160, 80, 'star', true],
    ['circular_6p', 6, 192, 96, 'circular', true],
    ['octagon_8p', 8, 256, 128, 'star', true],
    ['circular_8p', 8, 320, 128, 'circular', true],
    ['circular_9p', 9, 360, 144, 'circular', true],
    ['circular_10p', 10, 400, 160, 'circular', true],
    ['circular_12p', 12, 480, 192, 'circular', true]
  ];

  for (const [boardId, pc, activeCountTarget, pieceCountTarget, topo, customGeo] of expected) {
    assert.ok(BOARD_CATALOG.some((b) => b.id === boardId && b.supportedPlayers.includes(pc)));
    const st = createMatchState({
      boardId,
      playerCount: pc,
      rules: { classicCheckmate: false, kingCapture: true, logistics: true, citadels: true }
    });
    assert.equal(st.topology, topo, `${boardId} topology mismatch`);
    assert.equal(st.hasCustomGeometry, customGeo, `${boardId} hasCustomGeometry mismatch`);
    let activeTiles = 0;
    for (let y = 0; y < st.height; y++) {
      for (let x = 0; x < st.width; x++) {
        const t = st.tiles[y][x];
        if (t.active) {
          activeTiles++;
          if (customGeo) {
            assert.ok(Array.isArray(t.poly) && t.poly.length >= 4, `${boardId} tile (${x},${y}) missing poly`);
            assert.ok(Number.isFinite(t.cx) && Number.isFinite(t.cy), `${boardId} tile (${x},${y}) missing centroid`);
          }
        }
      }
    }
    assert.equal(activeTiles, activeCountTarget, `${boardId} active tile count mismatch`);
    assert.equal(st.factions.length, pc, `${boardId} faction count`);
    assert.equal(st.pieces.length, pieceCountTarget, `${boardId} initial pieces mismatch`);
    const coords = new Set(st.pieces.map((p) => `${p.x},${p.y}`));
    assert.equal(coords.size, st.pieces.length, `${boardId} overlap detected`);

    // Verify supply network & legal actions work for active faction
    const sup = computeSupplyNetwork(st, 0);
    assert.ok(sup.suppliedTiles.size > 0);
    const legal = getLegalActionsForFaction(st, 0);
    assert.ok(legal.length > 0, `${boardId} should produce legal opening moves`);
  }

  // Exact 4P Cross corners strictly cut out (no protruding corner tiles even with citadels on)
  const cross = createMatchState({ boardId: 'cross_4p', playerCount: 4, rules: { citadels: true } });
  assert.equal(cross.tiles[2][2].active, false);
  assert.equal(cross.tiles[11][11].active, false);

  // Star ray-bending across center seam on hex_3p (rook on Red wing crosses into adjacent sector)
  const hex = createMatchState({ boardId: 'hex_3p', playerCount: 3, rules: { logistics: false, classicCheckmate: false, kingCapture: true } });
  hex.pieces = hex.pieces.filter((p) => p.type === 'king');
  const hexRook = addUnit(hex, 'rook', 0, 2, 3);
  const rookMoves = getLegalMovesForPiece(hex, hexRook.uid);
  const crossSeamMove = rookMoves.find((m) => Math.floor(m.toX / 8) !== 0);
  assert.ok(crossSeamMove, 'Rook on hex_3p must slide seamlessly across center seam into adjacent sector');

  // Star Bishop center diagonal transition on pentagon_5p
  const pent = createMatchState({ boardId: 'pentagon_5p', playerCount: 5, rules: { logistics: false, classicCheckmate: false, kingCapture: true } });
  pent.pieces = pent.pieces.filter((p) => p.type === 'king');
  const pentBishop = addUnit(pent, 'bishop', 0, 3, 3);
  const bMoves = getLegalMovesForPiece(pent, pentBishop.uid);
  assert.ok(bMoves.some((m) => Math.floor(m.toX / 8) !== 0), 'Bishop on pentagon_5p crosses central 5-way vertex cleanly');

  // Circular polar wrapping across 0 <-> 95 boundary on 12P Super Circular
  const c12 = createMatchState({ boardId: 'circular_12p', playerCount: 12, rules: { logistics: false, classicCheckmate: false, kingCapture: true } });
  c12.pieces = c12.pieces.filter((p) => p.type === 'king');
  const circRook = addUnit(c12, 'rook', 0, 0, 2);
  const circMoves = getLegalMovesForPiece(c12, circRook.uid);
  assert.ok(circMoves.some((m) => m.toX === 95 && m.toY === 2), 'Rook on circular_12p wraps modularly from x=0 to x=95');
  assert.equal(defaultBoardForPlayerCount(9), 'circular_9p');
  assert.equal(defaultBoardForPlayerCount(10), 'circular_10p');
  assert.equal(defaultBoardForPlayerCount(12), 'circular_12p');
});

test('Phase 8: Standard SAN, PGN Export/Import Round-Trip, Disambiguation & Castling', () => {
  const scholarPgn = `[Event "Test Match"]
[White "Challenger"]
[Black "Defender"]
[Result "1-0"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 {threatening f7} Nf6?? 4. Qxf7# 1-0`;

  const imp = importMatchPGN(scholarPgn);
  assert.equal(imp.sanMoves.length, 7);
  assert.equal(imp.sanMoves[0], 'e4');
  assert.equal(imp.sanMoves[3], 'Nc6');
  assert.equal(imp.sanMoves[6], 'Qxf7#');
  assert.equal(imp._pgnFrames.length, 8);
  assert.equal(imp.winner?.factionId, 0, 'Scholar Mate PGN must record White checkmate');

  const outPgn = exportMatchPGN(imp);
  assert.ok(outPgn.includes('[White "Challenger"]'));
  assert.ok(outPgn.includes('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0'));

  const imp2 = importMatchPGN(outPgn);
  assert.equal(exportMatchFEN(imp2), exportMatchFEN(imp), 'PGN export -> import round-trip preserves exact board FEN');

  // Disambiguation + Castling SAN test
  const st = importMatchFEN('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1');
  const k = st.pieces.find((p) => p.owner === 0 && p.type === 'king');
  const castleShort = getLegalMovesForPiece(st, k.uid).find((m) => m.kind === 'castle' && m.toX === 6);
  const castleLong = getLegalMovesForPiece(st, k.uid).find((m) => m.kind === 'castle' && m.toX === 2);
  assert.equal(formatMoveSAN(st, castleShort), 'O-O');
  assert.equal(formatMoveSAN(st, castleLong), 'O-O-O');

  const stAmbig = importMatchFEN('4k3/8/8/8/8/8/6K1/R6R w - - 0 1');
  const rA = stAmbig.pieces.find((p) => p.owner === 0 && p.type === 'rook' && p.x === 0);
  const rd1 = getLegalMovesForPiece(stAmbig, rA.uid).find((m) => m.toX === 3 && m.toY === 7);
  assert.equal(formatMoveSAN(stAmbig, rd1), 'Rad1', 'File disambiguation between Ra1 and Rh1');
});

test('Phase 8: All 22+ Curated Puzzles (Mate in 1, Mate in 2, Tactics, Variants), Accuracy Stats & EN/RU Keys', () => {
  assert.ok(PUZZLE_CATALOG.length >= 22, `Expected >=22 curated puzzles, got ${PUZZLE_CATALOG.length}`);

  for (const puz of PUZZLE_CATALOG) {
    const st = createPuzzleMatch(puz.id);
    if (puz.solutionLine && puz.solutionLine.length >= 3) {
      const s0 = puz.solutionLine[0];
      const s1 = puz.solutionLine[1];
      const s2 = puz.solutionLine[2];
      const m0 = getLegalActionsForFaction(st, 0).find(
        (m) => m.fromX === s0.from.x && m.fromY === s0.from.y && m.toX === s0.to.x && m.toY === s0.to.y
      );
      assert.ok(m0, `Puzzle ${puz.id} ply-0 move must be legal`);
      applyActionCore(st, m0, { checkEndGame: true });

      const oppMoves = getLegalActionsForFaction(st, 1);
      const m1 = oppMoves.find(
        (m) => m.fromX === s1.replyFrom.x && m.fromY === s1.replyFrom.y && m.toX === s1.replyTo.x && m.toY === s1.replyTo.y
      );
      assert.ok(m1, `Puzzle ${puz.id} forced defender reply must be legal (found ${oppMoves.length} replies)`);
      assert.equal(oppMoves.length, 1, `Puzzle ${puz.id} defender reply should be strictly forced`);
      applyActionCore(st, m1, { checkEndGame: true });

      const m2 = getLegalActionsForFaction(st, 0).find(
        (m) => m.fromX === s2.from.x && m.fromY === s2.from.y && m.toX === s2.to.x && m.toY === s2.to.y
      );
      assert.ok(m2, `Puzzle ${puz.id} ply-2 finisher must be legal`);
      applyActionCore(st, m2, { checkEndGame: true });
      if (puz.requireMate) {
        const avail = checkTurnAvailability(st, 1);
        assert.equal(avail.status, 'checkmate', `Mate-in-2 puzzle ${puz.id} must end in checkmate`);
      }
    } else {
      const legal = getLegalActionsForFaction(st, 0);
      let m = legal.find(
        (c) => c.fromX === puz.solutionFrom.x && c.fromY === puz.solutionFrom.y && c.toX === puz.solutionTo.x && c.toY === puz.solutionTo.y
      );
      assert.ok(m, `Puzzle ${puz.id} solution move must be legal`);
      if (m.promotes && !m.promoteTo) m = { ...m, promoteTo: m.promoteChoices?.[0] || 'queen' };
      applyActionCore(st, m, { checkEndGame: true });
      if (puz.requireMate) {
        const avail = checkTurnAvailability(st, 1);
        assert.equal(avail.status, 'checkmate', `Mate-in-1 puzzle ${puz.id} must deliver checkmate`);
      }
    }
  }

  // Accuracy aggregation check
  const acc = computeAccuracyStats([
    { plyOwner: null, clsInfo: null },
    { plyOwner: 0, clsInfo: { cls: 'best', lossPawns: 0 } },
    { plyOwner: 1, clsInfo: { cls: 'blunder', lossPawns: 3.5 } }
  ]);
  assert.equal(acc[0].accuracy, 100);
  assert.ok(acc[1].accuracy < 60);

  // Localization keys EN & RU (incl. v1.0.0 Gold Master keys & 3-slide guide)
  for (const lang of ['en', 'ru']) {
    for (const k of [
      'btnFlip', 'btnEditor', 'copyPgnBtn', 'loadPgnBtn', 'playAsWhite', 'retryMistakeBtn', 'rushStartBtn', 'editorPlayBtn',
      'drawOfferBannerTitle', 'drawOfferBannerDesc', 'drawOfferSentMsg', 'drawCooldownMsg',
      'btnAcceptDraw', 'btnDeclineDraw', 'btnMusicOn', 'btnMusicOff', 'btnGuide',
      'btnResumeAutosave', 'autosaveResumedMsg', 'guideModalTitle', 'guideNext', 'guidePrev', 'guideDone'
    ]) {
      assert.ok(LANGS[lang][k], `Missing ${lang} translation for ${k}`);
    }
    assert.ok(Array.isArray(LANGS[lang].guideSlides) && LANGS[lang].guideSlides.length === 3, `Expected 3 guide slides for ${lang}`);
  }
});

test('Phase 9: v1.1 Polish — EN/RU New Keys, P2P Reconnect/Ping/Pong, Captured Material Summary & Premove Reset', () => {
  // 1. EN/RU parity for v1.1 navigation, P2P ping/rejoin, draw cancel & post-match summary keys
  for (const lang of ['en', 'ru']) {
    for (const k of [
      'btnGameHub', 'pauseHub', 'netRejoinBtn', 'netRejoinRoom',
      'netPingLive', 'netPingWaiting', 'netDrawCancelMsg',
      'victoryExportBtn', 'summaryTurns', 'summaryUnitsLeft',
      'summaryCaptured', 'summaryOrders', 'summaryPreset',
      'summaryBotResult', 'summaryEloWon', 'summaryEloLost'
    ]) {
      assert.equal(typeof LANGS[lang][k], 'string', `Expected ${lang}.${k} string`);
      assert.ok(LANGS[lang][k].length > 0, `Expected non-empty ${lang}.${k}`);
    }
  }

  // 2. OnlineRoomManager last-room persistence, rejoin guard & PING/PONG RTT computation
  const mem = new Map();
  const prevLS = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  try {
    const events = [];
    const net = new OnlineRoomManager({ onStatus: (info) => events.push(info) });
    assert.equal(net.getLastRoomInfo(), null);

    net._saveLastRoom('omni-7x7p', 'host');
    const saved = net.getLastRoomInfo();
    assert.equal(saved?.code, 'OMNI-7X7P');
    assert.equal(saved?.role, 'host');

    // Simulate PeerJS failure while joining/hosting -> must clear role so isOnline() becomes false and local deploy remains enabled
    net.role = 'guest';
    net.status = 'unavailable';
    assert.equal(net.isOnline(), false, 'unavailable status must never keep isOnline() stuck true');
    net.role = null;

    // Rejoin gracefully handles unavailable PeerJS without throwing and emits status
    const didRejoin = net.rejoinLastRoom(() => ({ boardId: 'classic_8x8' }));
    assert.equal(didRejoin, true);
    assert.equal(events.at(-1)?.status, 'unavailable');
    assert.equal(events.at(-1)?.lastRoom?.code, 'OMNI-7X7P');
    assert.equal(net.isOnline(), false);

    // Mock active guest connection receiving PING (replies PONG) and PONG (updates latencyMs)
    const sentToGuest = [];
    net.connections.set('peer-g1', { factionId: 1, conn: { open: true, send: (m) => sentToGuest.push(m) } });
    net._handleIncomingFromGuest('peer-g1', { type: 'PING', ts: Date.now() - 12 });
    assert.equal(sentToGuest.length, 1);
    assert.equal(sentToGuest[0].type, 'PONG');

    net._handleIncomingFromHost({ type: 'PONG', ts: Date.now() - 25 });
    assert.ok(Number.isFinite(net.latencyMs) && net.latencyMs >= 1, 'PONG must measure positive RTT latencyMs');
    assert.ok(Number.isFinite(events.at(-1)?.latencyMs), '_emitStatus must include latencyMs');

    net.clearLastRoom();
    assert.equal(net.getLastRoomInfo(), null);
  } finally {
    globalThis.localStorage = prevLS;
  }

  // 3. Captured material accumulation + premove queue reset check
  const st = makeEmptyState(8, 8, { classicCheckmate: false, kingCapture: true, logistics: false });
  addUnit(st, 'king', 0, 4, 7, { isRoyal: true });
  addUnit(st, 'rook', 0, 0, 7);
  addUnit(st, 'king', 1, 4, 0, { isRoyal: true });
  const eq = addUnit(st, 'queen', 1, 0, 2);
  applyActionCore(st, {
    owner: 0,
    pieceUid: st.pieces.find((p) => p.owner === 0 && p.type === 'rook').uid,
    fromX: 0,
    fromY: 7,
    toX: 0,
    toY: 2,
    isCapture: true,
    capturedUid: eq.uid,
    spCost: 0
  }, { checkEndGame: true });

  const sum = computeMaterialSummary(st);
  assert.deepEqual(sum[0].captured, ['queen']);
  assert.equal(PIECE_DEFS[sum[0].captured[0]].value, PIECE_DEFS.queen.value);

  queuePremove(st, 1, { owner: 1, pieceUid: st.pieces.find((p) => p.owner === 1).uid, fromX: 4, fromY: 0, toX: 3, toY: 0 });
  assert.equal(st.premoveQueues[1].length, 1);
  clearPremoveQueue(st, 1);
  assert.equal(st.premoveQueues[1].length, 0);
});
