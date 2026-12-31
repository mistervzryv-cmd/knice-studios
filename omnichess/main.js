/**
 * OmniChess: Grand Wargame — Main Controller, Turn State Machine, Audio, i18n & P2P Sync
 */

import { PIECE_DEFS, PIECE_LIST, ALL_PIECE_LIST, RECRUITABLE_PIECES } from './pieces.js';
import {
  FACTION_TEMPLATES,
  FACTION_DOCTRINES,
  VARIANT_PRESETS,
  BOARD_CATALOG,
  defaultBoardForPlayerCount,
  tileKey,
  coordToAlgebraic
} from './boards.js';
import {
  TIME_CONTROLS,
  createMatchState,
  cloneMatchState,
  getLegalMovesForPiece,
  getLegalActionsForFaction,
  getAttackedSquareSet,
  isFactionInCheck,
  applyActionCore,
  eliminateFaction,
  checkTurnAvailability,
  getCrazyhouseDropMoves,
  buildOccupancyGrid,
  computeVisibilitySet,
  getLegalDuckSquares,
  applyDuckPlacement,
  getPremovePseudoMovesForPiece,
  queuePremove,
  clearPremoveQueue,
  popAndValidatePremove,
  tickFactionClock,
  applyClockIncrement,
  detectOpening,
  exportMatchFEN,
  importMatchFEN,
  exportMatchPGN,
  importMatchPGN,
  formatMoveSAN,
  exportMatchJSON,
  importMatchJSON
} from './rules.js';
import {
  computeSupplyNetwork,
  getActionSpCost,
  canAffordAction,
  applyTurnIncome,
  spendActionSp,
  getReinforcementSpawnTiles,
  executeReinforcementDeploy,
  getRegroupTargets,
  executeTacticalOrder,
  getForcedMarchBonusSteps,
  getMinePlacementTiles,
  getOrderSpCost,
  getRecruitSpCost
} from './logistics.js';
import {
  hasActiveNAP,
  getNAPTurnsLeft,
  hasSupplyTransit,
  proposeNAP,
  breakNAP,
  proposeSupplyTransit,
  sendTribute,
  tickDiplomacyRound,
  runAIDiplomacyTurn
} from './diplomacy.js';
import {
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
  computeAccuracyStats,
  shouldAIAcceptDraw
} from './ai.js';
import { BoardRenderer } from './renderer.js';
import { OnlineRoomManager } from './net.js';
import { t, getLanguage, setLanguage, getPieceText } from './i18n.js';

const AUTOSAVE_KEY = 'omnichess_autosave_v1';
const GUIDE_SEEN_KEY = 'omnichess_seen_guide';
const MUSIC_KEY = 'omnichess_music';
const MILESTONES_KEY = 'omnichess_milestones';

// ======================== PROCEDURAL WEB AUDIO ========================
class SoundFX {
  constructor() {
    this.enabled = true;
    this.musicEnabled = false;
    try {
      this.musicEnabled = localStorage.getItem(MUSIC_KEY) === '1';
    } catch {}
    this.ctx = null;
    this._musicNodes = null;
    this._lastInCheck = false;
    this._lastPieceCount = 32;
    this._paused = false;
  }

  _ensureAudioContext() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioCtor) this.ctx = new AudioCtor();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _ensureCtx() {
    if (!this.enabled) return null;
    return this._ensureAudioContext();
  }

  play(type) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    if (this.musicEnabled && !this._musicNodes && !this._paused) {
      this.startMusic();
    }
    const now = ctx.currentTime;

    const tone = (freq, endFreq, dur, wave = 'triangle', gainVal = 0.14) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + dur);
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    };

    if (type === 'move') tone(240, 140, 0.08, 'triangle', 0.12);
    else if (type === 'capture') {
      tone(190, 75, 0.14, 'sawtooth', 0.16);
      tone(340, 120, 0.09, 'square', 0.08);
    } else if (type === 'ranged') {
      tone(520, 180, 0.18, 'sawtooth', 0.14);
    } else if (type === 'blast') {
      tone(110, 32, 0.42, 'sawtooth', 0.25);
    } else if (type === 'check') {
      tone(660, 880, 0.16, 'sine', 0.13);
    } else if (type === 'order') {
      tone(440, 580, 0.11, 'triangle', 0.11);
    } else if (type === 'tick') {
      tone(980, 720, 0.04, 'sine', 0.07);
    } else if (type === 'victory') {
      [523, 659, 784, 1046].forEach((f, i) => {
        setTimeout(() => tone(f, f * 1.01, 0.22, 'triangle', 0.14), i * 110);
      });
    }
  }

  startMusic() {
    this.musicEnabled = true;
    try { localStorage.setItem(MUSIC_KEY, '1'); } catch {}
    try {
      const ctx = this._ensureAudioContext();
      if (!ctx) return;
      if (!this._musicNodes) {
        const master = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 320;
        filter.Q.value = 1.2;

        const oscBass = ctx.createOscillator();
        const oscFifth = ctx.createOscillator();
        const oscColor = ctx.createOscillator();
        oscBass.type = 'sine';
        oscFifth.type = 'triangle';
        oscColor.type = 'sine';
        oscBass.frequency.value = 65.41; // C2
        oscFifth.frequency.value = 98.0; // G2
        oscColor.frequency.value = 155.56; // Eb3

        const gColor = ctx.createGain();
        gColor.gain.value = 0.28;

        oscBass.connect(filter);
        oscFifth.connect(filter);
        oscColor.connect(gColor);
        gColor.connect(filter);
        filter.connect(master);
        master.connect(ctx.destination);

        const now = ctx.currentTime;
        master.gain.setValueAtTime(0.0001, now);
        oscBass.start(now);
        oscFifth.start(now);
        oscColor.start(now);

        this._musicNodes = { master, filter, oscBass, oscFifth, oscColor };
      }
      this.updateMusicTension(this._lastInCheck, this._lastPieceCount, this._paused);
    } catch {
      // ignore if headless / blocked audio
    }
  }

  stopMusic({ persist = true } = {}) {
    if (persist) {
      this.musicEnabled = false;
      try { localStorage.setItem(MUSIC_KEY, '0'); } catch {}
    }
    if (!this._musicNodes || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const { master, oscBass, oscFifth, oscColor } = this._musicNodes;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(0.0001, now, 0.08);
      setTimeout(() => {
        try {
          oscBass.stop();
          oscFifth.stop();
          oscColor.stop();
          master.disconnect();
        } catch {}
      }, 260);
    } catch {}
    this._musicNodes = null;
  }

  updateMusicTension(inCheck = false, pieceCount = 32, paused = false) {
    this._lastInCheck = Boolean(inCheck);
    this._lastPieceCount = pieceCount;
    this._paused = Boolean(paused);
    if (!this._musicNodes || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const { master, filter, oscFifth, oscColor } = this._musicNodes;
      const targetGain = !this.musicEnabled || this._paused ? 0.0001 : (inCheck ? 0.042 : 0.028);
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(targetGain, now, 0.14);

      const isEndgame = pieceCount > 0 && pieceCount <= 12;
      const targetCutoff = inCheck ? 660 : (isEndgame ? 470 : 320);
      filter.frequency.setTargetAtTime(targetCutoff, now, 0.25);

      // Shift voicing slightly when a Royal piece is in check or in endgame
      oscFifth.frequency.setTargetAtTime(inCheck ? 103.83 : 98.0, now, 0.25); // Ab2 tension vs G2 fifth
      oscColor.frequency.setTargetAtTime(inCheck ? 185.0 : (isEndgame ? 146.83 : 155.56), now, 0.25);
    } catch {}
  }
}

const RULE_KEYS = [
  'classicCheckmate',
  'kingCapture',
  'shatranj',
  'kingOfTheHill',
  'threeCheck',
  'atomic',
  'antichess',
  'crazyhouse',
  'shogi',
  'xiangqi',
  'duckChess',
  'racingKings',
  'horde',
  'makruk',
  'drawRules',
  'vassalage',
  'citadels',
  'logistics',
  'terrain',
  'fogOfWar',
  'castling',
  'enPassant',
  'doublePawnStep'
];

const TERRAIN_BOARDS = new Set([
  'grand_12x12',
  'hex_3p',
  'cross_4p',
  'pentagon_5p',
  'circular_6p',
  'octagon_8p',
  'circular_8p',
  'circular_9p',
  'circular_10p',
  'circular_12p'
]);

class OmniChessApp {
  constructor() {
    this.sfx = new SoundFX();
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new BoardRenderer(this.canvas, {
      onTileClick: (x, y) => this.handleTileClick(x, y),
      onTileHover: (x, y) => this.handleTileHover(x, y),
      onRightClickEmpty: () => this._handleRightClickPremoveCancel(),
      canDragTile: (x, y) => this._canDragTile(x, y),
      onTileDrop: (fx, fy, tx, ty) => this.handleTileDrop(fx, fy, tx, ty)
    });
    this.renderer.start();

    this.state = null;
    this.lastConfig = null;
    this.aiTimer = null;
    this.clockTimer = null;
    this._lastClockTickAt = 0;
    this._lastLowTimeBeepSec = -1;
    this.isAIThinking = false;
    this.isPaused = false;
    this._aiDeadline = 0;
    this._aiRemainingMs = 0;
    this._aiPausedTask = null;
    this.matchEpoch = 0;
    this.activeMobileDrawer = null;
    this._isDropMove = false;
    this.pendingDrawFrom = null;
    this.drawOfferCooldownTurn = -1;
    this.awaitingRemoteDraw = false;
    this.guideSlide = 0;

    // Interactive state
    this.selectedUid = null;
    this.premoveSelectedUid = null;
    this.legalMovesForSelected = [];
    this.activeOrderMode = null; // null | 'regroup_target' | 'mine_target'
    this.selectedShopType = null;
    this.selectedPocketType = null;
    this.forcedBonusUid = null;
    this.inspectedPieceUid = null;
    this.hoveredCoords = null;
    this.supplyCache = new Map();
    this.undoStack = [];
    this.replayFrames = [];
    this.replayIdx = -1;
    this.pendingDrawFrom = null;
    this.drawOfferCooldownTurn = -1;
    this.awaitingRemoteDraw = false;
    this._renderDrawOfferBanner();
    this._syncAutosaveButtons();
    this.isReviewing = false;
    this.showThreats = false;

    // Puzzle Rush & Interactive Editor state
    this.puzzleRush = {
      active: false,
      score: 0,
      strikes: 0,
      remainingMs: 180000,
      queue: [],
      qIdx: 0,
      timer: null,
      lastTick: 0,
      bestScore: 0
    };
    try {
      this.puzzleRush.bestScore = Number(localStorage.getItem('omnichess_puzzle_rush_best') || 0) || 0;
    } catch {}
    this.editorBoard = null;
    this.editorSelectedTool = { type: 'queen', owner: 0 };

    // Bot Ladder & Milestones persistence
    this.ladderWins = new Set();
    try {
      const rawWins = JSON.parse(localStorage.getItem('omnichess_ladder_wins') || '[]');
      if (Array.isArray(rawWins)) this.ladderWins = new Set(rawWins);
    } catch {}
    this.milestones = new Set();
    try {
      const rawMs = JSON.parse(localStorage.getItem(MILESTONES_KEY) || '[]');
      if (Array.isArray(rawMs)) this.milestones = new Set(rawMs);
    } catch {}

    // Simultaneous Planning tracking
    this.planningQueue = [];
    this.planningIdx = 0;

    // Theme persistence
    this.theme = 'abyss';
    try {
      const savedTheme = localStorage.getItem('omnichess_theme');
      if (savedTheme === 'abyss' || savedTheme === 'chesscom' || savedTheme === 'parchment') {
        this.theme = savedTheme;
      }
    } catch {}

    // Online P2P Room Manager
    this.net = new OnlineRoomManager({
      onStatus: (info) => this._renderNetStatus(info),
      onLobbyUpdate: (cfg) => {
        if (cfg) {
          this.lobbyConfig = cfg;
          this._renderLobby();
        }
      },
      onStartMatch: (cfg) => {
        this._closeLobby();
        this.launchNewMatch(cfg, { fromNetwork: true });
      },
      onActionPacket: (pkt) => this._handleRemotePacket(pkt)
    });

    // AI difficulty persistence
    this.aiDifficulty = 'tactician';
    try {
      const savedDiff = localStorage.getItem('omnichess_ai_diff');
      if (savedDiff === 'novice' || savedDiff === 'tactician' || savedDiff === 'grandmaster') {
        this.aiDifficulty = savedDiff;
      }
    } catch {}

    // Initial lobby config
    this.lobbyConfig = this._clonePresetConfig('wargame_8p');
    this._applyPresetToLobby('classic');

    this._initUI();
    this.applyTheme(this.theme);
    this.applyLanguageUI();
    this._renderLobby();
    this.launchNewMatch(this.lobbyConfig);

    // Auto-join if URL contains #room=XXXX
    const hashRoom = OnlineRoomManager.getHashRoomCode();
    if (hashRoom) {
      document.getElementById('net-room-input').value = hashRoom;
      this.net.joinRoom(hashRoom);
    }

    this._syncAutosaveButtons();
    try {
      if (!localStorage.getItem(GUIDE_SEEN_KEY)) {
        setTimeout(() => this._openGuideModal(0), 120);
      }
    } catch {}
  }

  _clonePresetConfig(presetId) {
    const p = VARIANT_PRESETS[presetId] || VARIANT_PRESETS.classic;
    const players = Array.from({ length: 12 }, (_, idx) => ({
      name: t(`factions.${idx}`) || FACTION_TEMPLATES[idx].name,
      color: FACTION_TEMPLATES[idx].color,
      doctrine: 'balanced',
      isAI: idx > 0
    }));
    return {
      presetId: p.id,
      playerCount: p.playerCount,
      playAs: 'white',
      boardId: p.boardId,
      deployment: p.deployment,
      turnMode: p.turnMode,
      aiDifficulty: this.aiDifficulty || 'tactician',
      timeControlId: 'unlimited',
      draftBudget: 60,
      seed: Date.now() & 0x7fffffff,
      rules: { terrain: false, fogOfWar: false, ...p.rules },
      players
    };
  }

  _initUI() {
    // Camera & Top Bar
    document.getElementById('btn-zoom-in').addEventListener('click', () => {
      this.renderer.zoomAt(this.renderer.viewWidth / 2, this.renderer.viewHeight / 2, 1.18);
    });
    document.getElementById('btn-zoom-out').addEventListener('click', () => {
      this.renderer.zoomAt(this.renderer.viewWidth / 2, this.renderer.viewHeight / 2, 0.85);
    });
    document.getElementById('btn-fit').addEventListener('click', () => this.renderer.fitBoard());
    document.getElementById('btn-flip')?.addEventListener('click', () => this.toggleFlip());

    document.getElementById('top-theme-select').addEventListener('change', (e) => {
      this.applyTheme(e.target.value);
    });
    document.getElementById('cfg-theme').addEventListener('change', (e) => {
      this.applyTheme(e.target.value);
    });

    document.getElementById('btn-lang').addEventListener('click', () => {
      const next = getLanguage() === 'en' ? 'ru' : 'en';
      setLanguage(next);
      this.applyLanguageUI();
      this._renderLobby();
      this._refreshAllUI();
    });

    document.getElementById('btn-pause').addEventListener('click', () => this.togglePause());
    document.getElementById('btn-close-pause').addEventListener('click', () => this.resumeGame());
    document.getElementById('btn-pause-resume').addEventListener('click', () => this.resumeGame());
    document.getElementById('btn-pause-restart').addEventListener('click', () => {
      this._resetPauseState();
      this._haltMatchTimersAndPremoves();
      if (this.lastConfig) {
        this.lastConfig.seed = Date.now() & 0x7fffffff;
        if (this.net.isOnline() && !this.net.isHost()) return;
        if (this.net.isHost()) this.net.broadcastStartMatch(this.lastConfig);
        this.launchNewMatch(this.lastConfig);
      }
    });
    document.getElementById('btn-pause-saveload').addEventListener('click', () => {
      this.resumeGame();
      this._openSaveLoadModal();
    });
    document.getElementById('btn-pause-lobby').addEventListener('click', () => {
      this.resumeGame();
      this._openLobby();
    });
    document.getElementById('btn-pause-resign').addEventListener('click', () => {
      this._resetPauseState();
      this._handleResign({ force: true });
    });
    document.getElementById('pause-modal').addEventListener('click', (e) => {
      if (e.target === document.getElementById('pause-modal')) this.resumeGame();
    });

    const toolsWrap = document.getElementById('tools-menu-wrap');
    const toolsBtn = document.getElementById('btn-tools');
    const toolsMenu = document.getElementById('quick-tools-menu');
    toolsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = toolsMenu.classList.contains('hidden');
      if (willOpen) {
        const rect = toolsBtn.getBoundingClientRect();
        const menuW = Math.min(280, window.innerWidth - 16);
        const top = Math.max(48, Math.round(rect.bottom + 6));
        const right = Math.max(8, Math.min(window.innerWidth - menuW - 8, Math.round(window.innerWidth - rect.right)));
        toolsMenu.style.top = `${top}px`;
        toolsMenu.style.right = `${right}px`;
      }
      toolsMenu.classList.toggle('hidden', !willOpen);
      toolsBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
      if (!toolsMenu.classList.contains('hidden') && !toolsWrap.contains(e.target) && !toolsMenu.contains(e.target)) {
        this._closeQuickToolsMenu();
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        this.handleEscapeKey();
      } else if (
        (e.key === 'f' || e.key === 'F') &&
        !e.ctrlKey && !e.metaKey && !e.altKey &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
      ) {
        this.toggleFlip();
      }
    });

    document.getElementById('btn-undo').addEventListener('click', () => this.handleUndo());
    document.getElementById('btn-hint').addEventListener('click', () => this._handleHint());
    document.getElementById('btn-draw').addEventListener('click', () => this._handleOfferDraw());
    document.getElementById('btn-resign').addEventListener('click', () => this._handleResign());
    document.getElementById('btn-puzzles').addEventListener('click', () => {
      this._closeQuickToolsMenu();
      this._openPuzzlesModal();
    });
    document.getElementById('btn-close-puzzles').addEventListener('click', () => {
      document.getElementById('puzzles-modal').classList.add('hidden');
    });
    document.getElementById('btn-start-rush')?.addEventListener('click', () => {
      document.getElementById('puzzles-modal').classList.add('hidden');
      this._startPuzzleRush();
    });
    document.getElementById('btn-rush-quit')?.addEventListener('click', () => {
      this._endPuzzleRush('quit');
    });
    document.getElementById('btn-editor')?.addEventListener('click', () => {
      this._closeQuickToolsMenu();
      this._openEditorModal();
    });
    document.getElementById('btn-close-editor')?.addEventListener('click', () => {
      document.getElementById('editor-modal').classList.add('hidden');
    });
    document.getElementById('btn-editor-cancel')?.addEventListener('click', () => {
      document.getElementById('editor-modal').classList.add('hidden');
    });
    document.getElementById('btn-ed-eraser')?.addEventListener('click', () => {
      this.editorSelectedTool = 'eraser';
      this._renderEditorPalettes();
    });
    document.getElementById('btn-ed-clear')?.addEventListener('click', () => {
      this._setEditorBoardFromFEN('8/8/8/8/8/8/8/8 w - - 0 1');
    });
    document.getElementById('btn-ed-standard')?.addEventListener('click', () => {
      this._setEditorBoardFromFEN('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    });
    ['editor-turn', 'ed-castle-K', 'ed-castle-Q', 'ed-castle-k', 'ed-castle-q'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => this._updateEditorFenPreview());
    });
    document.getElementById('btn-editor-play')?.addEventListener('click', () => this._playFromEditor());
    document.getElementById('btn-ladder').addEventListener('click', () => {
      this._closeQuickToolsMenu();
      this._openLadderModal();
    });
    document.getElementById('btn-close-ladder').addEventListener('click', () => {
      document.getElementById('ladder-modal').classList.add('hidden');
    });
    document.getElementById('btn-saveload').addEventListener('click', () => {
      this._closeQuickToolsMenu();
      this._openSaveLoadModal();
    });
    document.getElementById('btn-close-saveload').addEventListener('click', () => {
      document.getElementById('saveload-modal').classList.add('hidden');
    });
    document.getElementById('btn-copy-pgn')?.addEventListener('click', () => {
      const pgn = document.getElementById('saveload-pgn-input').value;
      navigator.clipboard?.writeText(pgn).catch(() => {});
    });
    document.getElementById('btn-load-pgn')?.addEventListener('click', () => {
      try {
        const pgn = document.getElementById('saveload-pgn-input').value;
        const imported = importMatchPGN(pgn, this.lobbyConfig);
        const pgnFrames = imported._pgnFrames || null;
        delete imported._pgnFrames;
        document.getElementById('saveload-modal').classList.add('hidden');
        this._loadImportedState(imported, 'PGN Match Loaded.', pgnFrames);
      } catch (err) {
        alert(err.message);
      }
    });
    document.getElementById('btn-copy-fen').addEventListener('click', () => {
      const fen = document.getElementById('saveload-fen-input').value;
      navigator.clipboard?.writeText(fen).catch(() => {});
    });
    document.getElementById('btn-load-fen').addEventListener('click', () => {
      try {
        const fen = document.getElementById('saveload-fen-input').value;
        const imported = importMatchFEN(fen, this.lobbyConfig);
        document.getElementById('saveload-modal').classList.add('hidden');
        this._loadImportedState(imported, 'FEN Position Loaded.');
      } catch (err) {
        alert(err.message);
      }
    });
    document.getElementById('btn-download-json').addEventListener('click', () => {
      if (!this.state) return;
      const json = exportMatchJSON(this.state);
      document.getElementById('saveload-json-input').value = json;
      const blob = new Blob([json], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `omnichess-turn${this.state.turnNumber}.json`;
      a.click();
    });
    document.getElementById('btn-load-json').addEventListener('click', () => {
      try {
        const imported = importMatchJSON(document.getElementById('saveload-json-input').value);
        document.getElementById('saveload-modal').classList.add('hidden');
        this._loadImportedState(imported, 'Full JSON Match Loaded.');
      } catch (err) {
        alert(err.message);
      }
    });

    document.getElementById('btn-threats').addEventListener('click', () => {
      this.showThreats = !this.showThreats;
      this.renderer.showThreats = this.showThreats;
      this._refreshAllUI();
    });

    document.getElementById('btn-diplomacy').addEventListener('click', () => this._openDiplomacyModal());
    document.getElementById('btn-close-diplomacy').addEventListener('click', () => {
      document.getElementById('diplomacy-modal').classList.add('hidden');
    });

    document.getElementById('btn-audio').addEventListener('click', () => {
      this.sfx.enabled = !this.sfx.enabled;
      this.applyLanguageUI();
    });
    document.getElementById('btn-music')?.addEventListener('click', () => {
      if (this.sfx.musicEnabled) {
        this.sfx.stopMusic({ persist: true });
      } else {
        this.sfx.startMusic();
      }
      this.applyLanguageUI();
    });
    document.getElementById('btn-guide')?.addEventListener('click', () => {
      this._closeQuickToolsMenu();
      this._openGuideModal(0);
    });
    document.getElementById('btn-close-guide')?.addEventListener('click', () => this._closeGuideModal());
    document.getElementById('btn-guide-done')?.addEventListener('click', () => this._closeGuideModal());
    document.getElementById('btn-guide-prev')?.addEventListener('click', () => {
      this.guideSlide = Math.max(0, this.guideSlide - 1);
      this._renderGuideSlide();
    });
    document.getElementById('btn-guide-next')?.addEventListener('click', () => {
      const slides = t('guideSlides') || [];
      this.guideSlide = Math.min(slides.length - 1, this.guideSlide + 1);
      this._renderGuideSlide();
    });
    document.getElementById('guide-modal')?.addEventListener('click', (e) => {
      if (e.target === document.getElementById('guide-modal')) this._closeGuideModal();
    });
    document.getElementById('btn-accept-draw')?.addEventListener('click', () => this._respondToDrawOffer(true));
    document.getElementById('btn-decline-draw')?.addEventListener('click', () => this._respondToDrawOffer(false));
    document.getElementById('btn-lobby-resume-autosave')?.addEventListener('click', () => {
      this._closeLobby();
      this._resumeAutosavedMatch();
    });
    document.getElementById('btn-pause-resume-autosave')?.addEventListener('click', () => {
      this.resumeGame();
      this._resumeAutosavedMatch();
    });
    document.getElementById('btn-lobby').addEventListener('click', () => this._openLobby());
    document.getElementById('btn-close-lobby').addEventListener('click', () => this._closeLobby());
    document.getElementById('btn-start-match').addEventListener('click', () => {
      this.lobbyConfig.seed = Date.now() & 0x7fffffff;
      if (this.net.isOnline() && !this.net.isHost()) return;
      this._closeLobby();
      if (this.net.isHost()) this.net.broadcastStartMatch(this.lobbyConfig);
      this.launchNewMatch(this.lobbyConfig);
    });

    // Online Room buttons
    document.getElementById('btn-net-host').addEventListener('click', () => {
      this.net.hostRoom(() => this.lobbyConfig);
    });
    document.getElementById('btn-net-join').addEventListener('click', () => {
      const code = document.getElementById('net-room-input').value;
      this.net.joinRoom(code);
    });
    document.getElementById('btn-net-rejoin')?.addEventListener('click', () => {
      this.net.rejoinLastRoom(() => this.lobbyConfig);
    });
    document.getElementById('btn-net-copy').addEventListener('click', () => {
      const url = this.net.getInviteUrl();
      if (url) navigator.clipboard?.writeText(url).catch(() => {});
    });
    document.getElementById('btn-net-leave').addEventListener('click', () => {
      this.net.disconnect();
      this._renderLobby();
    });

    // Codex Modal
    document.getElementById('btn-codex').addEventListener('click', () => {
      this._closeQuickToolsMenu();
      this._openCodex();
    });
    document.getElementById('btn-close-codex').addEventListener('click', () => {
      document.getElementById('codex-modal').classList.add('hidden');
    });

    // Victory & Review Scrubber
    document.getElementById('btn-victory-review').addEventListener('click', () => {
      document.getElementById('victory-modal').classList.add('hidden');
      this._enterReviewMode();
    });
    document.getElementById('btn-victory-export')?.addEventListener('click', () => {
      this._openSaveLoadModal();
    });
    document.getElementById('btn-exit-review').addEventListener('click', () => this._exitReviewMode());
    document.getElementById('btn-rp-first').addEventListener('click', () => this._stepReplay(0));
    document.getElementById('btn-rp-prev').addEventListener('click', () => this._stepReplay(this.replayIdx - 1));
    document.getElementById('btn-rp-next').addEventListener('click', () => this._stepReplay(this.replayIdx + 1));
    document.getElementById('btn-rp-last').addEventListener('click', () => this._stepReplay(this.replayFrames.length - 1));
    document.getElementById('btn-retry-mistake')?.addEventListener('click', () => this._retryMistakeAtPly());
    this._bindEvalCanvas('victory-eval-canvas', true);
    this._bindEvalCanvas('replay-eval-canvas', false);

    document.querySelectorAll('#cfg-play-as .play-as-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const side = btn.dataset.side || 'white';
        this.lobbyConfig.playAs = side;
        if (this.lobbyConfig.playerCount === 2 && this.lobbyConfig.players?.length >= 2) {
          if (side === 'white') {
            this.lobbyConfig.players[0].isAI = false;
            this.lobbyConfig.players[1].isAI = true;
          } else if (side === 'black') {
            this.lobbyConfig.players[0].isAI = true;
            this.lobbyConfig.players[1].isAI = false;
          }
        }
        if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
        this._renderLobby();
      });
    });

    document.getElementById('btn-clear-premoves').addEventListener('click', () => {
      const pmFid = this._getPremoveHumanFactionId();
      if (pmFid !== null && this.state) {
        clearPremoveQueue(this.state, pmFid);
        this.premoveSelectedUid = null;
        this.renderer.premoveCandidateMoves = [];
        this.renderer.premoveHighlights = [];
        this._refreshAllUI();
      }
    });

    document.getElementById('btn-next-puzzle').addEventListener('click', () => {
      const curId = this.state?.puzzleMeta?.id;
      const curIdx = PUZZLE_CATALOG.findIndex((p) => p.id === curId);
      const nextPuz = PUZZLE_CATALOG[(curIdx + 1) % PUZZLE_CATALOG.length];
      this._startPuzzle(nextPuz.id);
    });

    document.getElementById('btn-mini-close').addEventListener('click', () => {
      document.getElementById('mobile-mini-inspector').classList.add('hidden');
    });
    document.getElementById('btn-mini-full').addEventListener('click', () => {
      document.getElementById('mobile-mini-inspector').classList.add('hidden');
      this._setMobileDrawer('inspector');
    });

    document.getElementById('btn-victory-lobby').addEventListener('click', () => {
      document.getElementById('victory-modal').classList.add('hidden');
      this._openLobby();
    });
    document.getElementById('btn-victory-rematch').addEventListener('click', () => {
      document.getElementById('victory-modal').classList.add('hidden');
      this._haltMatchTimersAndPremoves();
      if (this.lastConfig) {
        this.lastConfig.seed = Date.now() & 0x7fffffff;
        if (this.net.isHost()) this.net.broadcastStartMatch(this.lastConfig);
        this.launchNewMatch(this.lastConfig);
      }
    });

    // Tactical Orders
    document.querySelectorAll('.order-btn').forEach((btn) => {
      btn.addEventListener('click', () => this._handleOrderButton(btn.dataset.order));
    });

    document.getElementById('btn-finish-draft').addEventListener('click', () => this._finishCurrentHumanDraft());
    document.getElementById('btn-skip-bonus').addEventListener('click', () => this._finishForcedMarchBonus());

    // Simultaneous Planning buttons
    document.getElementById('btn-clear-plan').addEventListener('click', () => {
      const fId = this.planningQueue[this.planningIdx];
      if (fId !== undefined) {
        this.state.plannedOrders[fId] = null;
        this.renderer.plannedArrow = null;
        this._updatePlanningBanner();
      }
    });
    document.getElementById('btn-commit-plan').addEventListener('click', () => this._commitHumanPlan());

    document.getElementById('btn-export-log').addEventListener('click', () => {
      const lines = (this.state?.history || []).map((h) => `[T${h.turn} ${h.faction}] ${h.text}`);
      navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    });

    // Lobby selectors
    document.getElementById('cfg-player-count').addEventListener('change', (e) => {
      this.lobbyConfig.playerCount = Number(e.target.value);
      const compatible = BOARD_CATALOG.filter((b) =>
        b.supportedPlayers.includes(this.lobbyConfig.playerCount)
      );
      if (!compatible.some((b) => b.id === this.lobbyConfig.boardId)) {
        this.lobbyConfig.boardId = defaultBoardForPlayerCount(this.lobbyConfig.playerCount);
      }
      if (this.lobbyConfig.playerCount > 2) {
        this.lobbyConfig.rules.classicCheckmate = false;
        this.lobbyConfig.rules.kingCapture = true;
        this.lobbyConfig.rules.vassalage = true;
      }
      this.lobbyConfig.rules.terrain = TERRAIN_BOARDS.has(this.lobbyConfig.boardId);
      if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
      this._renderLobby();
    });

    document.getElementById('cfg-board').addEventListener('change', (e) => {
      this.lobbyConfig.boardId = e.target.value;
      this.lobbyConfig.rules.terrain = TERRAIN_BOARDS.has(this.lobbyConfig.boardId);
      if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
      this._renderLobby();
    });

    document.getElementById('cfg-deployment').addEventListener('change', (e) => {
      this.lobbyConfig.deployment = e.target.value;
      document.getElementById('draft-budget-row').classList.toggle('hidden', e.target.value !== 'draft');
      if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
    });

    document.getElementById('cfg-draft-budget').addEventListener('change', (e) => {
      this.lobbyConfig.draftBudget = Math.max(20, Math.min(150, Number(e.target.value) || 60));
      if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
    });

    document.getElementById('cfg-turn-mode').addEventListener('change', (e) => {
      this.lobbyConfig.turnMode = e.target.value;
      if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
    });

    document.getElementById('cfg-ai-difficulty').addEventListener('change', (e) => {
      const diff = e.target.value;
      this.aiDifficulty = diff;
      this.lobbyConfig.aiDifficulty = diff;
      try { localStorage.setItem('omnichess_ai_diff', diff); } catch {}
      if (this.state) this.state.aiDifficulty = diff;
      if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
    });

    document.getElementById('cfg-time-control').addEventListener('change', (e) => {
      this.lobbyConfig.timeControlId = e.target.value;
      if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
    });

    // Mobile bottom dock collapsible drawers
    document.querySelectorAll('#mobile-dock .mobile-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.drawer;
        this._setMobileDrawer(this.activeMobileDrawer === target ? null : target);
      });
    });
    document.querySelectorAll('.mobile-drawer-close').forEach((btn) => {
      btn.addEventListener('click', () => this._setMobileDrawer(null));
    });
  }

  _setMobileDrawer(mode) {
    this.activeMobileDrawer = mode;
    const left = document.getElementById('left-panel');
    const right = document.getElementById('right-panel');

    left.classList.remove('mobile-drawer-open', 'drawer-mode-factions', 'drawer-mode-orders');
    right.classList.remove('mobile-drawer-open');

    if (mode === 'factions') {
      left.classList.add('mobile-drawer-open', 'drawer-mode-factions');
    } else if (mode === 'orders') {
      left.classList.add('mobile-drawer-open', 'drawer-mode-orders');
    } else if (mode === 'inspector') {
      right.classList.add('mobile-drawer-open');
    }

    document.querySelectorAll('#mobile-dock .mobile-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.drawer === mode);
    });
  }

  applyTheme(themeId) {
    if (themeId !== 'abyss' && themeId !== 'chesscom' && themeId !== 'parchment') return;
    this.theme = themeId;
    try {
      localStorage.setItem('omnichess_theme', themeId);
    } catch {}
    document.body.classList.remove('theme-abyss', 'theme-chesscom', 'theme-parchment');
    document.body.classList.add(`theme-${themeId}`);
    document.getElementById('top-theme-select').value = themeId;
    document.getElementById('cfg-theme').value = themeId;
    this.renderer.setTheme(themeId);
  }

  applyLanguageUI() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      const txt = t(key);
      if (typeof txt === 'string') el.textContent = txt;
    });

    document.getElementById('btn-lang').textContent = getLanguage().toUpperCase();
    document.getElementById('btn-audio').textContent = this.sfx.enabled ? t('btnAudioOn') : t('btnAudioOff');
    const musicBtn = document.getElementById('btn-music');
    if (musicBtn) {
      musicBtn.textContent = this.sfx.musicEnabled ? t('btnMusicOn') : t('btnMusicOff');
      musicBtn.classList.toggle('active', Boolean(this.sfx.musicEnabled));
    }
    if (!document.getElementById('guide-modal')?.classList.contains('hidden')) {
      this._renderGuideSlide();
    }
    document.getElementById('net-room-input').placeholder = t('netRoomPlaceholder');
    document.getElementById('btn-pause').title = t('tipPause');
    document.getElementById('btn-tools').title = t('tipTools');
    const pauseSub = document.getElementById('pause-subtitle');
    if (pauseSub) {
      pauseSub.textContent = this.net.isOnline() ? t('pauseSubtitleOnline') : t('pauseSubtitleFrozen');
    }

    // Theme options
    for (const selId of ['top-theme-select', 'cfg-theme']) {
      const sel = document.getElementById(selId);
      sel.options[0].textContent = t('themeAbyss');
      sel.options[1].textContent = t('themeChesscom');
      sel.options[2].textContent = t('themeParchment');
    }

    // Deployment & Turn mode options
    const dep = document.getElementById('cfg-deployment');
    dep.options[0].textContent = t('deployStandard');
    dep.options[1].textContent = t('deploy960');
    dep.options[2].textContent = t('deployDraft');

    const tm = document.getElementById('cfg-turn-mode');
    tm.options[0].textContent = t('turnRoundRobin');
    tm.options[1].textContent = t('turnSimultaneous');

    const diffSel = document.getElementById('cfg-ai-difficulty');
    diffSel.options[0].textContent = t('diffNovice');
    diffSel.options[1].textContent = t('diffTactician');
    diffSel.options[2].textContent = t('diffGrandmaster');

    const tcSel = document.getElementById('cfg-time-control');
    if (tcSel) {
      tcSel.options[0].textContent = t('tcUnlimited');
      tcSel.options[1].textContent = t('tcBullet');
      tcSel.options[2].textContent = t('tcBlitz');
      tcSel.options[3].textContent = t('tcRapid');
      tcSel.options[4].textContent = t('tcWar');
    }

    this._renderNetStatus({
      status: this.net.status,
      roomCode: this.net.roomCode,
      localFactionId: this.net.localFactionId,
      connectedCount: this.net.getConnectedCount(),
      latencyMs: this.net.latencyMs ?? null,
      lastRoom: this.net.getLastRoomInfo?.() || null
    });
  }

  _renderNetStatus(info) {
    const el = document.getElementById('net-status-text');
    const copyBtn = document.getElementById('btn-net-copy');
    const leaveBtn = document.getElementById('btn-net-leave');
    const rejoinBtn = document.getElementById('btn-net-rejoin');
    const pingPill = document.getElementById('net-ping-pill');
    const startBtn = document.getElementById('btn-start-match');
    const lastRoom = info.lastRoom ?? this.net.getLastRoomInfo?.() ?? null;
    const msVal = Number.isFinite(info.latencyMs) ? Math.max(1, Math.round(info.latencyMs)) : null;

    if (info.status === 'hosting') {
      const base = t('netHosting', { code: info.roomCode, count: info.connectedCount });
      el.textContent = msVal !== null ? `${base} • ${msVal}ms` : base;
      copyBtn.classList.remove('hidden');
      leaveBtn.classList.remove('hidden');
      if (rejoinBtn) rejoinBtn.classList.add('hidden');
      if (pingPill) {
        pingPill.classList.remove('hidden');
        pingPill.classList.toggle('connecting', msVal === null);
        pingPill.textContent = msVal !== null
          ? t('netPingLive', { code: info.roomCode, ms: msVal })
          : t('netPingWaiting', { code: info.roomCode });
      }
      startBtn.disabled = false;
    } else if (info.status === 'joined') {
      const base = t('netJoined', { code: info.roomCode, slot: (info.localFactionId ?? 0) + 1 });
      el.textContent = msVal !== null ? `${base} • ${msVal}ms` : base;
      copyBtn.classList.remove('hidden');
      leaveBtn.classList.remove('hidden');
      if (rejoinBtn) rejoinBtn.classList.add('hidden');
      if (pingPill) {
        pingPill.classList.remove('hidden');
        pingPill.classList.toggle('connecting', msVal === null);
        pingPill.textContent = msVal !== null
          ? t('netPingLive', { code: info.roomCode, ms: msVal })
          : t('netPingWaiting', { code: info.roomCode });
      }
      startBtn.disabled = true; // Host launches match
    } else if (info.status === 'connecting') {
      el.textContent = t('netConnecting');
      copyBtn.classList.add('hidden');
      leaveBtn.classList.remove('hidden');
      if (rejoinBtn) rejoinBtn.classList.add('hidden');
      if (pingPill) {
        pingPill.classList.remove('hidden');
        pingPill.classList.add('connecting');
        pingPill.textContent = t('netPingWaiting', { code: info.roomCode || '...' });
      }
    } else if (info.status === 'unavailable') {
      el.textContent = t('netUnavailable');
      copyBtn.classList.add('hidden');
      leaveBtn.classList.add('hidden');
      if (rejoinBtn) {
        if (lastRoom?.code) {
          rejoinBtn.textContent = t('netRejoinRoom', { code: lastRoom.code });
          rejoinBtn.classList.remove('hidden');
        } else {
          rejoinBtn.classList.add('hidden');
        }
      }
      if (pingPill) pingPill.classList.add('hidden');
      startBtn.disabled = false;
    } else {
      el.textContent = t('netOfflineStatus');
      copyBtn.classList.add('hidden');
      leaveBtn.classList.add('hidden');
      if (rejoinBtn) {
        if (lastRoom?.code) {
          rejoinBtn.textContent = t('netRejoinRoom', { code: lastRoom.code });
          rejoinBtn.classList.remove('hidden');
        } else {
          rejoinBtn.classList.add('hidden');
        }
      }
      if (pingPill) pingPill.classList.add('hidden');
      startBtn.disabled = false;
    }

    const pauseSub = document.getElementById('pause-subtitle');
    if (pauseSub) {
      pauseSub.textContent = this.net.isOnline() ? t('pauseSubtitleOnline') : t('pauseSubtitleFrozen');
    }
  }

  _applyPresetToLobby(presetId) {
    const p = VARIANT_PRESETS[presetId];
    if (!p) return;
    this.lobbyConfig.presetId = p.id;
    this.lobbyConfig.playerCount = p.playerCount;
    this.lobbyConfig.boardId = p.boardId;
    this.lobbyConfig.deployment = p.deployment;
    this.lobbyConfig.turnMode = p.turnMode;
    this.lobbyConfig.rules = { terrain: false, fogOfWar: false, ...p.rules };
  }

  _openLobby() {
    this._renderLobby();
    document.getElementById('lobby-modal').classList.remove('hidden');
  }

  _closeLobby() {
    document.getElementById('lobby-modal').classList.add('hidden');
  }

  _renderLobby() {
    // 1. Presets
    const presetContainer = document.getElementById('preset-buttons');
    presetContainer.innerHTML = '';
    for (const preset of Object.values(VARIANT_PRESETS)) {
      const btn = document.createElement('button');
      btn.className = `preset-btn ${this.lobbyConfig.presetId === preset.id ? 'active' : ''}`;
      btn.innerHTML = `<strong>${t(`presets.${preset.id}.name`)}</strong><span>${t(`presets.${preset.id}.desc`)}</span>`;
      btn.addEventListener('click', () => {
        this._applyPresetToLobby(preset.id);
        if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
        this._renderLobby();
      });
      presetContainer.appendChild(btn);
    }

    // Board select
    document.getElementById('cfg-player-count').value = String(this.lobbyConfig.playerCount);
    const playAsRow = document.getElementById('play-as-row');
    if (playAsRow) {
      playAsRow.classList.toggle('hidden', this.lobbyConfig.playerCount !== 2);
      const curSide = this.lobbyConfig.playAs || 'white';
      playAsRow.querySelectorAll('.play-as-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.side === curSide);
      });
    }
    const boardSelect = document.getElementById('cfg-board');
    boardSelect.innerHTML = '';
    for (const b of BOARD_CATALOG) {
      if (!b.supportedPlayers.includes(this.lobbyConfig.playerCount)) continue;
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = t(`boards.${b.id}`);
      if (b.id === this.lobbyConfig.boardId) opt.selected = true;
      boardSelect.appendChild(opt);
    }
    document.getElementById('cfg-deployment').value = this.lobbyConfig.deployment;
    document.getElementById('cfg-draft-budget').value = String(this.lobbyConfig.draftBudget);
    document.getElementById('draft-budget-row').classList.toggle('hidden', this.lobbyConfig.deployment !== 'draft');
    document.getElementById('cfg-turn-mode').value = this.lobbyConfig.turnMode;
    document.getElementById('cfg-ai-difficulty').value = this.lobbyConfig.aiDifficulty || this.aiDifficulty || 'tactician';
    document.getElementById('cfg-time-control').value = this.lobbyConfig.timeControlId || 'unlimited';

    // 3. Player slots (with National Doctrines)
    const playersDiv = document.getElementById('lobby-players');
    playersDiv.innerHTML = '';
    const doctrineList = Object.values(FACTION_DOCTRINES);
    for (let i = 0; i < this.lobbyConfig.playerCount; i++) {
      const tpl = FACTION_TEMPLATES[i % FACTION_TEMPLATES.length];
      const slot = this.lobbyConfig.players[i] || (this.lobbyConfig.players[i] = {
        name: t(`factions.${i}`) || tpl.name,
        color: tpl.color,
        doctrine: 'balanced',
        isAI: i > 0
      });
      const row = document.createElement('div');
      row.className = 'player-slot-row';
      const docOptions = doctrineList
        .map((d) => `<option value="${d.id}" ${slot.doctrine === d.id ? 'selected' : ''}>${t(`doctrines.${d.id}.name`)}</option>`)
        .join('');
      row.innerHTML = `
        <span class="faction-swatch" style="background:${slot.color}"></span>
        <input type="text" value="${slot.name}" maxlength="22" />
        <select class="doc-select" title="${t(`doctrines.${slot.doctrine || 'balanced'}.desc`)}">${docOptions}</select>
        <select class="ai-select">
          <option value="human" ${!slot.isAI ? 'selected' : ''}>${t('slotHuman')}</option>
          <option value="ai" ${slot.isAI ? 'selected' : ''}>${t('slotAI')}</option>
        </select>
      `;
      row.querySelector('input').addEventListener('input', (e) => {
        slot.name = e.target.value || FACTION_TEMPLATES[i].name;
      });
      row.querySelector('.doc-select').addEventListener('change', (e) => {
        slot.doctrine = e.target.value;
        e.target.title = t(`doctrines.${slot.doctrine}.desc`);
        if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
      });
      row.querySelector('.ai-select').addEventListener('change', (e) => {
        slot.isAI = e.target.value === 'ai';
        if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
      });
      playersDiv.appendChild(row);
    }

    // 4. Rule toggles
    const rulesDiv = document.getElementById('rule-toggles');
    rulesDiv.innerHTML = '';
    for (const key of RULE_KEYS) {
      const pair = t(`rules.${key}`);
      const label = document.createElement('label');
      label.className = 'rule-check';
      label.innerHTML = `
        <input type="checkbox" ${this.lobbyConfig.rules[key] ? 'checked' : ''} />
        <div>
          <strong>${pair[0]}</strong>
          <span>${pair[1]}</span>
        </div>
      `;
      const cb = label.querySelector('input');
      cb.addEventListener('change', () => {
        this.lobbyConfig.rules[key] = cb.checked;
        if (key === 'kingCapture' && cb.checked) this.lobbyConfig.rules.classicCheckmate = false;
        if (key === 'classicCheckmate' && cb.checked) this.lobbyConfig.rules.kingCapture = false;
        if (key === 'antichess' && cb.checked) {
          this.lobbyConfig.rules.classicCheckmate = false;
          this.lobbyConfig.rules.kingCapture = true;
        }
        if (key === 'shogi') {
          this.lobbyConfig.rules.crazyhouse = cb.checked;
          this.lobbyConfig.rules.nifu = cb.checked;
        }
        if (key === 'xiangqi') {
          this.lobbyConfig.rules.palace = cb.checked;
          this.lobbyConfig.rules.flyingGeneral = cb.checked;
          this.lobbyConfig.rules.riverBarrier = cb.checked;
        }
        if (key === 'duckChess' && cb.checked) {
          this.lobbyConfig.rules.classicCheckmate = false;
          this.lobbyConfig.rules.kingCapture = true;
        }
        if (this.net.isHost()) this.net.broadcastLobby(this.lobbyConfig);
        this._renderLobby();
      });
      rulesDiv.appendChild(label);
    }
  }

  _openCodex() {
    const list = document.getElementById('codex-list');
    list.innerHTML = '';
    for (const p of ALL_PIECE_LIST) {
      const text = getPieceText(p.id);
      const card = document.createElement('div');
      card.className = 'codex-card';
      card.innerHTML = `
        <div class="codex-head">
          <strong>${text.name}</strong>
          <span class="badge">${p.shortCode} · ${p.branch.toUpperCase()}</span>
        </div>
        <div class="vector-tags">
          <span class="vector-tag">Val ${p.value}</span>
          <span class="vector-tag">${p.spMoveCost} SP</span>
          ${p.recruitCost > 0 ? `<span class="vector-tag">+${p.recruitCost} SP</span>` : '<span class="vector-tag">CMD</span>'}
        </div>
        <p class="inspector-desc">${text.desc}</p>
      `;
      list.appendChild(card);
    }
    document.getElementById('codex-modal').classList.remove('hidden');
  }

  // ======================== MATCH LIFECYCLE ========================
  _closeQuickToolsMenu() {
    document.getElementById('quick-tools-menu')?.classList.add('hidden');
    document.getElementById('btn-tools')?.setAttribute('aria-expanded', 'false');
  }

  _resetPauseState() {
    this.isPaused = false;
    this._aiDeadline = 0;
    this._aiRemainingMs = 0;
    this._aiPausedTask = null;
    document.getElementById('pause-modal')?.classList.add('hidden');
    document.getElementById('btn-pause')?.classList.remove('active');
  }

  _schedulePausableTimer(delayMs, epoch, callback) {
    const safeDelay = Math.max(0, delayMs || 0);
    if (this.aiTimer) clearTimeout(this.aiTimer);
    this.aiTimer = null;
    this._aiPausedTask = { epoch, callback };
    this._aiRemainingMs = safeDelay;
    if (this.isPaused) {
      this._aiDeadline = 0;
      return;
    }
    this._aiDeadline = performance.now() + safeDelay;
    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
      this._aiDeadline = 0;
      this._aiRemainingMs = 0;
      this._aiPausedTask = null;
      if (epoch !== this.matchEpoch || !this.state) return;
      callback();
    }, safeDelay);
  }

  async _waitWhilePaused(epoch) {
    while (this.isPaused && epoch === this.matchEpoch && this.state) {
      await new Promise((r) => setTimeout(r, 80));
    }
  }

  handleEscapeKey() {
    const toolsMenu = document.getElementById('quick-tools-menu');
    if (toolsMenu && !toolsMenu.classList.contains('hidden')) {
      this._closeQuickToolsMenu();
      return;
    }
    const secondaryModals = [
      'guide-modal',
      'lobby-modal',
      'codex-modal',
      'diplomacy-modal',
      'saveload-modal',
      'ladder-modal',
      'puzzles-modal',
      'editor-modal',
      'victory-modal'
    ];
    for (const id of secondaryModals) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) {
        if (id === 'guide-modal') this._closeGuideModal();
        else if (id === 'lobby-modal') this._closeLobby();
        else el.classList.add('hidden');
        return;
      }
    }
    const promo = document.getElementById('promo-modal');
    if (promo && !promo.classList.contains('hidden')) return;
    this.togglePause();
  }

  togglePause() {
    const modal = document.getElementById('pause-modal');
    if (!modal) return;
    if (modal.classList.contains('hidden')) {
      this.pauseGame();
    } else {
      this.resumeGame();
    }
  }

  pauseGame() {
    this._closeQuickToolsMenu();
    const online = this.net.isOnline();
    if (!online) {
      this.isPaused = true;
      if (this.aiTimer && this._aiPausedTask) {
        clearTimeout(this.aiTimer);
        this.aiTimer = null;
        this._aiRemainingMs = Math.max(40, this._aiDeadline - performance.now());
        this._aiDeadline = 0;
      }
    }
    const sub = document.getElementById('pause-subtitle');
    if (sub) {
      sub.textContent = online ? t('pauseSubtitleOnline') : t('pauseSubtitleFrozen');
    }
    document.getElementById('pause-modal')?.classList.remove('hidden');
    document.getElementById('btn-pause')?.classList.add('active');
    this._syncAutosaveButtons();
    this.sfx.updateMusicTension(this.renderer.inCheckSquares?.size > 0, this.state?.pieces?.length || 32, true);
    this._refreshAllUI();
  }

  resumeGame() {
    const wasPaused = this.isPaused;
    this.isPaused = false;
    this._lastClockTickAt = performance.now();
    document.getElementById('pause-modal')?.classList.add('hidden');
    document.getElementById('btn-pause')?.classList.remove('active');
    this.sfx.updateMusicTension(this.renderer.inCheckSquares?.size > 0, this.state?.pieces?.length || 32, false);

    if (wasPaused && this._aiPausedTask && !this.aiTimer) {
      const task = this._aiPausedTask;
      if (task.epoch === this.matchEpoch && this.state && (this.state.phase === 'PLAYING' || this.state.phase === 'RESOLVING')) {
        this._schedulePausableTimer(this._aiRemainingMs, task.epoch, task.callback);
      } else {
        this._aiPausedTask = null;
      }
    }
    this._refreshAllUI();
  }

  toggleFlip() {
    if (!this.renderer) return;
    this.renderer.setFlipped(!this.renderer.flipped);
    document.getElementById('btn-flip')?.classList.toggle('active', this.renderer.flipped);
  }

  _haltMatchTimersAndPremoves() {
    if (this.aiTimer) clearTimeout(this.aiTimer);
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.aiTimer = null;
    this.clockTimer = null;
    this._aiPausedTask = null;
    this.isAIThinking = false;
    this.forcedBonusUid = null;
    this.pendingDrawFrom = null;
    this.awaitingRemoteDraw = false;
    this.premoveSelectedUid = null;
    this._lastClockTickAt = 0;
    this.matchEpoch++;
    if (this.renderer) {
      this.renderer.premoveCandidateMoves = [];
      this.renderer.premoveHighlights = [];
      this.renderer.hintMove = null;
      this.renderer.orderTargetHighlight = [];
    }
    if (this.state?.premoveQueues) {
      for (const f of this.state.factions) {
        clearPremoveQueue(this.state, f.id);
      }
    }
    this._renderDrawOfferBanner();
  }

  launchNewMatch(config) {
    this._haltMatchTimersAndPremoves();
    this._stopPuzzleRush();
    this.isReviewing = false;
    this._resetPauseState();
    this._setMobileDrawer(null);
    document.getElementById('mobile-mini-inspector')?.classList.add('hidden');
    document.getElementById('replay-bar')?.classList.add('hidden');
    this.lastConfig = JSON.parse(JSON.stringify(config));

    let flipForBlack = false;
    if (this.lastConfig.playerCount === 2 && this.lastConfig.players?.length >= 2) {
      const p0 = this.lastConfig.players[0];
      const p1 = this.lastConfig.players[1];
      if (this.lastConfig.playAs === 'random') {
        const chosen = Math.random() < 0.5 ? 0 : 1;
        this.lastConfig.players[chosen].isAI = false;
        this.lastConfig.players[1 - chosen].isAI = true;
        flipForBlack = chosen === 1;
      } else if (this.lastConfig.playAs === 'black') {
        p0.isAI = true;
        p1.isAI = false;
        flipForBlack = true;
      } else if (p0.isAI && !p1.isAI) {
        flipForBlack = true;
      }
    }

    const st = createMatchState(this.lastConfig);
    if (this.lastConfig.ladderBotId) st.ladderBotId = this.lastConfig.ladderBotId;
    this.renderer.setFlipped(flipForBlack);
    document.getElementById('btn-flip')?.classList.toggle('active', this.renderer.flipped);
    this._setupLoadedState(st, true);
  }

  _loadImportedState(importedState, msg, importedFrames = null) {
    this._haltMatchTimersAndPremoves();
    this.isReviewing = false;
    this._resetPauseState();
    document.getElementById('replay-bar')?.classList.add('hidden');
    this.renderer.setFlipped(false);
    document.getElementById('btn-flip')?.classList.toggle('active', false);
    this._setupLoadedState(importedState, true, msg, importedFrames);
  }

  _setupLoadedState(st, refit = true, customStartLog = null, importedFrames = null) {
    this.state = st;
    this.selectedUid = null;
    this.premoveSelectedUid = null;
    this.legalMovesForSelected = [];
    this.activeOrderMode = null;
    this.selectedShopType = null;
    this.selectedPocketType = null;
    this.forcedBonusUid = null;
    this.inspectedPieceUid = null;
    this.undoStack = [];
    this.replayFrames = [];
    this.replayIdx = -1;
    this.pendingDrawFrom = null;
    this.drawOfferCooldownTurn = -1;
    this.awaitingRemoteDraw = false;
    this._renderDrawOfferBanner();
    this._syncAutosaveButtons();

    this.renderer.lastMove = null;
    this.renderer.lastMoveBadge = null;
    this.renderer.hintMove = null;
    this.renderer.plannedArrow = null;
    this.renderer.premoveHighlights = [];
    this.renderer.premoveCandidateMoves = [];
    this.renderer.clearAnnotations();
    this.renderer.orderTargetHighlight = [];
    this.renderer.setState(this.state, { refit });
    if (refit) {
      requestAnimationFrame(() => this.renderer.fitBoard());
    }
    document.getElementById('match-log').innerHTML = '';

    const presetName = t(`presets.${this.state.presetId}.name`) || this.state.presetId;
    if (Array.isArray(importedFrames) && importedFrames.length > 0) {
      const savedHistory = [...(this.state.history || [])];
      this.state.history = [];
      this._addLog(0, 'SYSTEM', customStartLog || `${presetName} (PGN).`);
      for (let idx = 0; idx < importedFrames.length; idx++) {
        const f = importedFrames[idx];
        const snap = cloneMatchState(f.state);
        snap.tiles = (f.state.tiles || this.state.tiles).map((row) => row.map((cell) => ({ ...cell })));
        let clsInfo = f.clsInfo || null;
        let preSnap = null;
        if (idx > 0 && f.lastMove && importedFrames[idx - 1]) {
          preSnap = cloneMatchState(importedFrames[idx - 1].state);
          preSnap.tiles = (importedFrames[idx - 1].state.tiles || this.state.tiles).map((row) => row.map((cell) => ({ ...cell })));
          if (!clsInfo) {
            const fakeMove = {
              owner: (idx - 1) % this.state.factions.length,
              fromX: f.lastMove.fromX,
              fromY: f.lastMove.fromY,
              toX: f.lastMove.toX,
              toY: f.lastMove.toY,
              pieceUid: preSnap.pieces.find((p) => p.x === f.lastMove.fromX && p.y === f.lastMove.fromY)?.uid
            };
            clsInfo = classifyPlayedMove(preSnap, fakeMove);
          }
        }
        this.replayFrames.push({
          state: snap,
          preSnap,
          lastMove: f.lastMove ? { ...f.lastMove } : null,
          lastMoveBadge: clsInfo?.badge && f.lastMove ? { x: f.lastMove.toX, y: f.lastMove.toY, ...clsInfo } : null,
          plyOwner: idx > 0 ? ((idx - 1) % this.state.factions.length) : null,
          clsInfo,
          evalScore: evaluatePosition(snap, 0),
          note: f.note || ''
        });
        if (idx > 0) {
          const histItem = savedHistory[idx - 1];
          this._addLog(
            histItem?.turn || Math.ceil(idx / 2),
            histItem?.faction || this.state.factions[(idx - 1) % 2]?.name || 'P',
            histItem?.text || f.note || '',
            clsInfo,
            idx
          );
        }
      }
      if (this.replayFrames.length > 0) {
        const lastFrame = this.replayFrames[this.replayFrames.length - 1];
        this.renderer.lastMove = lastFrame.lastMove;
        this.renderer.lastMoveBadge = lastFrame.lastMoveBadge;
      }
    } else {
      this._addLog(0, 'SYSTEM', customStartLog || `${presetName} (${this.state.width}×${this.state.height}, ${this.state.factions.length}P).`);
      this._recordReplayFrame('Initial');
    }
    this._startClockTicker();

    if (this.state.phase === 'DRAFT') {
      this._beginDraftPhase();
    } else if (this.state.turnMode === 'simultaneous') {
      this._beginSimultaneousPlanning();
    } else {
      this._prepareActiveTurn();
    }
  }

  _recordReplayFrame(note = '', meta = {}) {
    if (!this.state) return;
    const snap = cloneMatchState(this.state);
    snap.tiles = this.state.tiles.map((row) => row.map((cell) => ({ ...cell })));
    let preSnap = null;
    if (meta.preSnap) {
      preSnap = cloneMatchState(meta.preSnap);
      preSnap.tiles = (meta.preSnap.tiles || this.state.tiles).map((row) => row.map((cell) => ({ ...cell })));
    }
    this.replayFrames.push({
      state: snap,
      preSnap,
      lastMove: this.renderer.lastMove ? { ...this.renderer.lastMove } : null,
      lastMoveBadge: this.renderer.lastMoveBadge ? { ...this.renderer.lastMoveBadge } : null,
      plyOwner: meta.plyOwner ?? null,
      clsInfo: meta.clsInfo || null,
      evalScore: evaluatePosition(snap, 0),
      note
    });
    if (this.replayFrames.length > 500) this.replayFrames.shift();
  }

  _startClockTicker() {
    if (this.clockTimer) clearInterval(this.clockTimer);
    if (!this.state || !this.state.timeControl || this.state.timeControl.id === 'unlimited') return;
    this._lastClockTickAt = performance.now();
    this._lastLowTimeBeepSec = -1;
    this.clockTimer = setInterval(() => {
      if (!this.state || this.state.phase !== 'PLAYING' || this.isReviewing || this.isPaused) {
        this._lastClockTickAt = performance.now();
        return;
      }
      const now = performance.now();
      const dt = now - this._lastClockTickAt;
      this._lastClockTickAt = now;
      const active = this.getActiveFaction();
      if (!active || active.eliminated) return;

      const res = tickFactionClock(this.state, active.id, dt);
      if (!active.isAI && active.clockMs > 0 && active.clockMs < 10000) {
        const secLeft = Math.ceil(active.clockMs / 1000);
        if (secLeft !== this._lastLowTimeBeepSec) {
          this._lastLowTimeBeepSec = secLeft;
          this.sfx.play('tick');
        }
      }

      this._updateClockNodes();
      if (res.flagged) {
        if (this.aiTimer) clearTimeout(this.aiTimer);
        this.aiTimer = null;
        this._aiPausedTask = null;
        this.isAIThinking = false;
        this.matchEpoch++;
        if (this.state.phase === 'GAME_OVER') {
          this._haltMatchTimersAndPremoves();
          this._addLog(this.state.turnNumber, active.name, '⏰ Time Flag-Fall!');
          this._refreshAllUI();
          this._showVictoryModal();
        } else {
          this._addLog(this.state.turnNumber, active.name, '⏰ Flagged!');
          this._advanceTurnPointer();
        }
      }
    }, 250);
  }

  _formatClock(ms) {
    const safe = Math.max(0, ms || 0);
    if (safe < 10000) return `${(safe / 1000).toFixed(1)}s`;
    const totalSec = Math.floor(safe / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  _updateClockNodes() {
    if (!this.state || this.state.timeControl?.id === 'unlimited') return;
    const active = this.getActiveFaction();
    document.querySelectorAll('[data-clock-fid]').forEach((el) => {
      const fid = Number(el.dataset.clockFid);
      const f = this.state.factions[fid];
      if (!f) return;
      el.textContent = this._formatClock(f.clockMs);
      el.classList.toggle('clock-active', active?.id === fid && !f.eliminated);
      el.classList.toggle('clock-low', !f.eliminated && f.clockMs > 0 && f.clockMs < 10000);
    });
  }

  _getPremoveHumanFactionId() {
    if (!this.state || this.state.turnMode === 'simultaneous') return null;
    if (this.net.isOnline()) return this.net.localFactionId;
    const humans = this.state.factions.filter((f) => !f.eliminated && !f.isAI);
    return humans.length === 1 ? humans[0].id : null;
  }

  _handleRightClickPremoveCancel() {
    const pmFid = this._getPremoveHumanFactionId();
    if (pmFid !== null && this.state?.premoveQueues?.[pmFid]?.length > 0) {
      clearPremoveQueue(this.state, pmFid);
      this.premoveSelectedUid = null;
      this.renderer.premoveCandidateMoves = [];
      this.renderer.premoveHighlights = [];
      this._refreshAllUI();
      return true;
    }
    return false;
  }

  _canLocalControlFaction(faction) {
    if (this.isPaused || this.isAIThinking) return false;
    if (!faction || faction.eliminated || faction.isAI) return false;
    if (this.net.isOnline()) {
      return faction.id === this.net.localFactionId;
    }
    return true;
  }

  _pushUndoSnapshot() {
    if (!this.state || this.net.isOnline()) return;
    const snap = cloneMatchState(this.state);
    snap.tiles = this.state.tiles.map((row) => row.map((cell) => ({ ...cell })));
    this.undoStack.push({
      state: snap,
      logCount: this.state.history.length
    });
    if (this.undoStack.length > 30) this.undoStack.shift();
  }

  handleUndo() {
    if (this.net.isOnline() || this.undoStack.length === 0 || this.isAIThinking || this.isPaused) return;
    if (this.aiTimer) clearTimeout(this.aiTimer);
    this.aiTimer = null;
    this._resetPauseState();
    this.isAIThinking = false;
    this.matchEpoch++;
    const snap = this.undoStack.pop();
    this.state = snap.state;
    this.state.history = this.state.history.slice(0, snap.logCount);

    const logEl = document.getElementById('match-log');
    while (logEl.children.length > snap.logCount) {
      logEl.removeChild(logEl.lastChild);
    }

    this._clearSelection();
    this.forcedBonusUid = null;
    this.renderer.lastMove = null;
    this.renderer.setState(this.state, { refit: false });
    this._refreshAllUI();
  }

  _beginDraftPhase() {
    if (!this.net.isOnline() || this.net.isHost()) {
      for (const f of this.state.factions) {
        if (f.isAI) {
          const notes = executeAIDraft(this.state, f.id);
          this._addLog(0, f.name, `AI drafted ${notes.length} units.`);
        }
      }
    }
    const firstHuman = this.state.factions.find((f) => !f.draftReady);
    if (!firstHuman) {
      this._finalizeAllDrafts();
      return;
    }
    this.state.activeFactionIndex = firstHuman.id;
    this._refreshAllUI();
  }

  _finishCurrentHumanDraft({ fromNetwork = false } = {}) {
    const f = this.getActiveFaction();
    if (!f || this.state.phase !== 'DRAFT') return;
    if (!fromNetwork && !this._canLocalControlFaction(f)) return;
    if (!fromNetwork && this.net.isOnline()) {
      this.net.sendActionPacket({ kind: 'draft_ready', factionId: f.id });
    }

    f.draftReady = true;
    this.selectedShopType = null;
    this.renderer.orderTargetHighlight = [];
    this._addLog(0, f.name, 'Deployment locked.');

    const nextHuman = this.state.factions.find((fac) => !fac.draftReady);
    if (nextHuman) {
      this.state.activeFactionIndex = nextHuman.id;
      this._refreshAllUI();
    } else {
      this._finalizeAllDrafts();
    }
  }

  _finalizeAllDrafts() {
    for (const f of this.state.factions) {
      f.sp = this.state.rules.logistics ? (16 + (f.doctrine === 'balanced' ? 1 : 0)) : 0;
    }
    this.state.activeFactionIndex = 0;
    if (this.state.turnMode === 'simultaneous') {
      this.state.phase = 'PLANNING';
      this._beginSimultaneousPlanning();
    } else {
      this.state.phase = 'PLAYING';
      this._prepareActiveTurn();
    }
  }

  getActiveFaction() {
    if (!this.state) return null;
    if (this.state.phase === 'PLANNING') {
      const fId = this.planningQueue[this.planningIdx];
      return this.state.factions[fId] || null;
    }
    return this.state.factions[this.state.activeFactionIndex] || null;
  }

  _getViewerFactionId() {
    if (!this.state) return null;
    if (this.net.isOnline() && this.net.localFactionId !== null) return this.net.localFactionId;
    const active = this.getActiveFaction();
    if (active && !active.isAI) return active.id;
    const humans = this.state.factions.filter((f) => !f.eliminated && !f.isAI);
    if (humans.length === 1) return humans[0].id;
    if (humans.length > 1) return active?.id ?? humans[0].id;
    return null; // All-AI observer sees whole board
  }

  _recomputeSupplyCaches() {
    this.supplyCache.clear();
    if (!this.state?.rules.logistics) {
      this.renderer.supplyMap = null;
      return;
    }
    const combined = new Map();
    for (const f of this.state.factions) {
      if (f.eliminated) continue;
      const net = computeSupplyNetwork(this.state, f.id);
      this.supplyCache.set(f.id, net);
      for (const [uid, info] of net.suppliedPieces.entries()) {
        combined.set(uid, info);
      }
    }
    this.renderer.supplyMap = combined;
  }

  _prepareActiveTurn() {
    if (this.state.phase === 'GAME_OVER') {
      this._showVictoryModal();
      return;
    }

    const faction = this.getActiveFaction();
    if (!faction || faction.eliminated) {
      this._advanceTurnPointer();
      return;
    }

    for (const p of this.state.pieces) {
      if (p.owner === faction.id) {
        p.forcedMarch = false;
        p.bonusStepReady = false;
      }
    }

    if (this.state.turnNumber > 1 || faction.id > 0) {
      applyTurnIncome(this.state, faction.id);
    }

    this._recomputeSupplyCaches();

    const avail = checkTurnAvailability(this.state, faction.id);
    if (avail.status !== 'ok') {
      if (avail.events?.vassalized?.length) {
        for (const v of avail.events.vassalized) {
          this._addLog(
            this.state.turnNumber,
            this.state.factions[v.conquerorId].name,
            `${this.state.factions[v.victimId].name} → Vassal (+${v.unitsTransferred}u)!`
          );
        }
      }
      if (this.state.phase === 'GAME_OVER') {
        this._refreshAllUI();
        this._showVictoryModal();
        return;
      }
      this._advanceTurnPointer();
      return;
    }

    // Scripted forced defender reply in multi-move puzzles (Mate in 2)
    if (
      this.state.puzzleMeta &&
      !this.state.puzzleMeta.solved &&
      faction.id === 1 &&
      this.state.puzzleMeta.solutionLine?.[this.state.puzzleMeta.stepIdx]?.replyFrom
    ) {
      const puz = this.state.puzzleMeta;
      const rep = puz.solutionLine[puz.stepIdx];
      const oppLegal = getLegalActionsForFaction(this.state, 1);
      const repMove = oppLegal.find(
        (m) => m.fromX === rep.replyFrom.x && m.fromY === rep.replyFrom.y && m.toX === rep.replyTo.x && m.toY === rep.replyTo.y
      ) || oppLegal[0];
      if (repMove) {
        const epoch = this.matchEpoch;
        this._refreshAllUI();
        this._schedulePausableTimer(260, epoch, () => {
          if (epoch !== this.matchEpoch || !this.state || this.state.phase !== 'PLAYING') return;
          puz.stepIdx++;
          this._executeMoveAndLog(repMove);
        });
        return;
      }
    }

    if (faction.isAI && (!this.net.isOnline() || this.net.isHost())) {
      this.isAIThinking = true;
      this._refreshAllUI();
      this._runAITurn(faction.id, this.matchEpoch);
      return;
    }

    // Check and auto-execute queued Premoves on turn start!
    this.premoveSelectedUid = null;
    this.renderer.premoveCandidateMoves = [];
    if (this._canLocalControlFaction(faction) && this.state.premoveQueues?.[faction.id]?.length > 0) {
      const supNet = this.supplyCache.get(faction.id);
      const pmRes = popAndValidatePremove(
        this.state,
        faction.id,
        this.state.rules.logistics ? (m) => canAffordAction(this.state, faction.id, m, supNet) : null
      );
      this.renderer.premoveHighlights = this.state.premoveQueues[faction.id] || [];
      if (pmRes.ok) {
        this._refreshAllUI();
        const epoch = this.matchEpoch;
        this._schedulePausableTimer(25, epoch, () => {
          if (epoch === this.matchEpoch && this.state && this.state.phase === 'PLAYING') {
            this._finalizeHumanMove(pmRes.action, faction);
          }
        });
        return;
      }
      this._addLog(this.state.turnNumber, faction.name, 'Queued premove invalidated & cleared.');
    }

    this._refreshAllUI();
  }

  _advanceTurnPointer() {
    if (this.state.phase === 'GAME_OVER') {
      this._refreshAllUI();
      this._showVictoryModal();
      return;
    }
    this.selectedUid = null;
    this.legalMovesForSelected = [];
    this.activeOrderMode = null;
    this.selectedShopType = null;
    this.selectedPocketType = null;
    this.forcedBonusUid = null;
    this.renderer.orderTargetHighlight = [];

    const total = this.state.factions.length;
    let wrappedRound = false;
    for (let step = 1; step <= total; step++) {
      const nextIdx = (this.state.activeFactionIndex + step) % total;
      if (nextIdx <= this.state.activeFactionIndex) {
        this.state.turnNumber++;
        wrappedRound = true;
      }
      if (!this.state.factions[nextIdx].eliminated) {
        this.state.activeFactionIndex = nextIdx;
        break;
      }
    }
    if (wrappedRound) {
      const expired = tickDiplomacyRound(this.state);
      for (const ex of expired) {
        this._addLog(this.state.turnNumber, 'DIPLOMACY', `${this.state.factions[ex.a].name} ↔ ${this.state.factions[ex.b].name} NAP expired.`);
      }
    }
    this._saveMatchAutosave();
    this._prepareActiveTurn();
  }

  // ======================== SIMULTANEOUS PLANNING (WEGO) ========================
  _beginSimultaneousPlanning() {
    this.state.phase = 'PLANNING';
    this.state.plannedOrders = {};
    this.planningQueue = this.state.factions
      .filter((f) => !f.eliminated && !f.isAI && (!this.net.isOnline() || f.id === this.net.localFactionId))
      .map((f) => f.id);
    this.planningIdx = 0;

    for (const f of this.state.factions) {
      if (!f.eliminated && this.state.turnNumber > 1) applyTurnIncome(this.state, f.id);
    }
    this._recomputeSupplyCaches();

    if (this.planningQueue.length === 0 && (!this.net.isOnline() || this.net.isHost())) {
      this._resolveSimultaneousTurn();
      return;
    }
    this._refreshAllUI();
  }

  _commitHumanPlan() {
    const fId = this.planningQueue[this.planningIdx];
    if (!this.state.plannedOrders[fId]) {
      this.state.plannedOrders[fId] = { type: 'pass' };
    }
    if (this.net.isOnline()) {
      this.net.sendActionPacket({ kind: 'wego_commit', factionId: fId, plan: this.state.plannedOrders[fId] });
    }
    this.selectedUid = null;
    this.legalMovesForSelected = [];
    this.renderer.plannedArrow = null;
    this.planningIdx++;
    if (this.planningIdx >= this.planningQueue.length && !this.net.isOnline()) {
      this._resolveSimultaneousTurn();
    } else if (this.net.isHost() && this._allOnlineWegoCommitted()) {
      this._resolveSimultaneousTurn();
    } else {
      this._refreshAllUI();
    }
  }

  _allOnlineWegoCommitted() {
    return this.state.factions
      .filter((f) => !f.eliminated && !f.isAI)
      .every((f) => Boolean(this.state.plannedOrders[f.id]));
  }

  async _resolveSimultaneousTurn() {
    this.state.phase = 'RESOLVING';
    const epoch = this.matchEpoch;
    const aiFactions = this.state.factions.filter((f) => !f.eliminated && f.isAI);
    if (aiFactions.length > 0) {
      this.isAIThinking = true;
      this._refreshAllUI();
      const delayMs = computeAIDeliberationMs(this.state, aiFactions[0].id);
      for (const f of aiFactions) {
        await this._waitWhilePaused(epoch);
        if (epoch !== this.matchEpoch || !this.state) return;
        const { action } = await chooseAIActionAsync(this.state, f.id);
        this.state.plannedOrders[f.id] = action;
      }
      await this._waitWhilePaused(epoch);
      if (epoch !== this.matchEpoch || !this.state) return;
      await new Promise((res) => this._schedulePausableTimer(Math.min(1800, delayMs), epoch, res));
      await this._waitWhilePaused(epoch);
      if (epoch !== this.matchEpoch || !this.state) return;
      this.isAIThinking = false;
    }

    const actions = Object.entries(this.state.plannedOrders)
      .map(([fid, act]) => ({ fid: Number(fid), act }))
      .filter((item) => item.act && item.act.type !== 'pass');

    const prio = (item) => {
      if (item.act.type === 'order') return 1;
      if (item.act.type === 'move' && item.act.move.isRanged) return 2;
      if (item.act.type === 'reinforce') return 3;
      return 4;
    };
    actions.sort((a, b) => prio(a) - prio(b));

    for (const item of actions) {
      if (this.state.phase === 'GAME_OVER') break;
      const faction = this.state.factions[item.fid];
      if (!faction || faction.eliminated) continue;
      const act = item.act;

      if (act.type === 'order') {
        const res = executeTacticalOrder(this.state, item.fid, act.orderType, act.params);
        if (res.ok) {
          this.state.ordersUsed = (this.state.ordersUsed || 0) + 1;
          this._addLog(this.state.turnNumber, faction.name, res.notation);
        }
      } else if (act.type === 'reinforce') {
        const res = executeReinforcementDeploy(this.state, item.fid, act.pieceType, act.x, act.y);
        if (res.ok) this._addLog(this.state.turnNumber, faction.name, res.notation);
      } else if (act.type === 'move') {
        const m = act.move;
        const grid = buildOccupancyGrid(this.state.pieces, this.state.width, this.state.height);
        if (m.kind === 'drop') {
          if (grid[m.toY][m.toX]) {
            this._addLog(this.state.turnNumber, faction.name, `Drop contested at ${coordToAlgebraic(m.toX, m.toY, this.state.height)}.`);
            continue;
          }
        } else {
          const piece = this.state.pieces.find((p) => p.uid === m.pieceUid && p.owner === item.fid);
          if (!piece) continue;
          const occ = grid[m.toY][m.toX];
          if (occ && (occ.owner === item.fid || hasActiveNAP(this.state, item.fid, occ.owner))) continue;
          if (occ && !m.isCapture) {
            this._addLog(this.state.turnNumber, faction.name, `${PIECE_DEFS[piece.type].shortCode} clashed at ${coordToAlgebraic(m.toX, m.toY, this.state.height)}.`);
            continue;
          }
          if (occ && m.capturedUid !== occ.uid) m.capturedUid = occ.uid;
        }
        this._executeMoveAndLog(m, { skipAdvance: true });
      }
    }

    this.state.turnNumber++;
    tickDiplomacyRound(this.state);
    if (this.state.phase === 'GAME_OVER') {
      this._refreshAllUI();
      this._showVictoryModal();
    } else {
      this._schedulePausableTimer(320, epoch, () => this._beginSimultaneousPlanning());
    }
  }

  // ======================== AI EXECUTION (NON-BLOCKING DELIBERATION) ========================
  async _runAITurn(factionId, epoch) {
    if (!this.state || this.state.phase !== 'PLAYING' || epoch !== this.matchEpoch) {
      this.isAIThinking = false;
      return;
    }
    if (this.getActiveFaction()?.id !== factionId) {
      this.isAIThinking = false;
      return;
    }

    await this._waitWhilePaused(epoch);
    if (epoch !== this.matchEpoch || !this.state || this.state.phase !== 'PLAYING') return;

    const { action, remainingMs } = await chooseAIActionAsync(this.state, factionId);
    if (epoch !== this.matchEpoch || !this.state || this.state.phase !== 'PLAYING') {
      return;
    }

    await this._waitWhilePaused(epoch);
    if (epoch !== this.matchEpoch || !this.state || this.state.phase !== 'PLAYING') return;

    this._schedulePausableTimer(remainingMs, epoch, () => {
      if (epoch !== this.matchEpoch || !this.state || this.state.phase !== 'PLAYING') return;
      this.isAIThinking = false;

      const faction = this.state.factions[factionId];
      if (!faction || faction.eliminated || this.getActiveFaction()?.id !== factionId) {
        this._refreshAllUI();
        return;
      }

      const dipMsg = runAIDiplomacyTurn(this.state, factionId);
      if (dipMsg) this._addLog(this.state.turnNumber, 'DIPLOMACY', dipMsg);

      if (action.type === 'order') {
        const res = executeTacticalOrder(this.state, factionId, action.orderType, action.params);
        if (res.ok) {
          this.state.ordersUsed = (this.state.ordersUsed || 0) + 1;
          this.sfx.play('order');
          this._addLog(this.state.turnNumber, faction.name, res.notation);
          if (this.net.isHost()) {
            this.net.sendActionPacket({ kind: 'order', factionId, orderType: action.orderType, params: action.params });
          }
          if (res.endsTurn) {
            this._advanceTurnPointer();
            return;
          }
        }
        const followUp = chooseAIAction(this.state, factionId);
        if (followUp.type === 'move') {
          if (this.net.isHost()) this.net.sendActionPacket({ kind: 'move', move: followUp.move });
          this._executeMoveAndLog(followUp.move);
        } else {
          this._advanceTurnPointer();
        }
        return;
      }

      if (action.type === 'reinforce') {
        const res = executeReinforcementDeploy(this.state, factionId, action.pieceType, action.x, action.y);
        if (res.ok) {
          this.sfx.play('order');
          this._addLog(this.state.turnNumber, faction.name, res.notation);
          if (this.net.isHost()) {
            this.net.sendActionPacket({ kind: 'reinforce', factionId, pieceType: action.pieceType, x: action.x, y: action.y });
          }
        }
        this._advanceTurnPointer();
        return;
      }

      if (action.type === 'move') {
        applyClockIncrement(this.state, factionId);
        if (this.net.isHost()) this.net.sendActionPacket({ kind: 'move', move: action.move });
        this._executeMoveAndLog(action.move);
        return;
      }

      applyClockIncrement(this.state, factionId);
      this._addLog(this.state.turnNumber, faction.name, 'Holds position.');
      this._advanceTurnPointer();
    });
  }

  // ======================== REMOTE P2P HANDLER ========================
  _handleRemotePacket(pkt) {
    if (!this.state || !pkt) return;
    if (pkt.kind === 'move') {
      this._executeMoveAndLog(pkt.move, { fromNetwork: true, isForcedBonus: pkt.isForcedBonus });
    } else if (pkt.kind === 'duck_place') {
      const res = applyDuckPlacement(this.state, pkt.factionId, pkt.x, pkt.y);
      if (res.ok) {
        this.sfx.play('move');
        this._addLog(this.state.turnNumber, this.state.factions[pkt.factionId].name, res.notation);
        this.renderer.orderTargetHighlight = [];
        if (this.state.phase === 'GAME_OVER') {
          this._refreshAllUI();
          this._showVictoryModal();
        } else {
          this._advanceTurnPointer();
        }
      }
    } else if (pkt.kind === 'resign') {
      this._applyResign(pkt.factionId, { fromNetwork: true });
    } else if (pkt.kind === 'draw_offer') {
      if (pkt.fromId === this.net.localFactionId) return;
      this.pendingDrawFrom = pkt.fromId;
      this._renderDrawOfferBanner();
      this._refreshAllUI();
    } else if (pkt.kind === 'draw_cancel') {
      this.pendingDrawFrom = null;
      this.awaitingRemoteDraw = false;
      this._renderDrawOfferBanner();
      const oppName = this.state.factions[pkt.fromId]?.name || 'Opponent';
      this._addLog(this.state.turnNumber, oppName, t('netDrawCancelMsg', { name: oppName }));
      this._refreshAllUI();
    } else if (pkt.kind === 'draw_response') {
      this.pendingDrawFrom = null;
      this.awaitingRemoteDraw = false;
      this._renderDrawOfferBanner();
      if (pkt.accepted) {
        this._haltMatchTimersAndPremoves();
        this.state.winner = { factionId: null, reason: t('drawAcceptedMsg') };
        this.state.phase = 'GAME_OVER';
        this._refreshAllUI();
        this._showVictoryModal();
      } else {
        const oppName = this.state.factions[pkt.fromId]?.name || 'Opponent';
        this._addLog(this.state.turnNumber, oppName, t('drawDeclinedMsg', { name: oppName }));
        this._refreshAllUI();
      }
    } else if (pkt.kind === 'draw_agree') {
      this._haltMatchTimersAndPremoves();
      this.state.winner = { factionId: null, reason: t('drawAcceptedMsg') };
      this.state.phase = 'GAME_OVER';
      this._refreshAllUI();
      this._showVictoryModal();
    } else if (pkt.kind === 'order') {
      const res = executeTacticalOrder(this.state, pkt.factionId, pkt.orderType, pkt.params);
      if (res.ok) {
        this.state.ordersUsed = (this.state.ordersUsed || 0) + 1;
        this.sfx.play('order');
        this._addLog(this.state.turnNumber, this.state.factions[pkt.factionId].name, res.notation);
        if (res.endsTurn) this._advanceTurnPointer();
        else this._refreshAllUI();
      }
    } else if (pkt.kind === 'reinforce') {
      const res = executeReinforcementDeploy(this.state, pkt.factionId, pkt.pieceType, pkt.x, pkt.y, { isDraft: pkt.isDraft });
      if (res.ok) {
        this.sfx.play('order');
        this._addLog(this.state.turnNumber, this.state.factions[pkt.factionId].name, res.notation);
        if (!pkt.isDraft) this._advanceTurnPointer();
        else this._refreshAllUI();
      }
    } else if (pkt.kind === 'draft_ready') {
      this._finishCurrentHumanDraft({ fromNetwork: true });
    } else if (pkt.kind === 'skip_bonus') {
      this._finishForcedMarchBonus({ fromNetwork: true });
    } else if (pkt.kind === 'wego_commit') {
      this.state.plannedOrders[pkt.factionId] = pkt.plan;
      if (this.net.isHost() && this._allOnlineWegoCommitted()) {
        this._resolveSimultaneousTurn();
      }
    } else if (pkt.kind === 'diplomacy') {
      this._applyDiplomacyAction(pkt.action, pkt.fromId, pkt.toId, pkt.amount, { fromNetwork: true });
    }
  }

  // ======================== INTERACTION HANDLERS ========================
  _canDragTile(x, y) {
    if (
      !this.state ||
      this.state.phase !== 'PLAYING' ||
      this.isReviewing ||
      this.isPaused ||
      this.state.pendingDuckPlacement !== null ||
      this.activeOrderMode ||
      this.selectedShopType ||
      this.selectedPocketType ||
      this.forcedBonusUid
    ) {
      return null;
    }
    const piece = this.state.pieces.find((p) => p.x === x && p.y === y);
    if (!piece) return null;
    const active = this.getActiveFaction();
    if (this._canLocalControlFaction(active)) {
      return piece.owner === active.id ? { uid: piece.uid, owner: piece.owner, type: piece.type } : null;
    }
    const pmFid = this._getPremoveHumanFactionId();
    if (pmFid !== null && piece.owner === pmFid) {
      return { uid: piece.uid, owner: piece.owner, type: piece.type };
    }
    return null;
  }

  handleTileDrop(fromX, fromY, toX, toY) {
    if (!this.state || this.isPaused || this.isReviewing) return;
    this._isDropMove = true;
    try {
      this.handleTileClick(toX, toY);
    } finally {
      this._isDropMove = false;
    }
  }

  handleTileHover(x, y) {
    if (x === null || y === null || !this.state) {
      this.hoveredCoords = null;
      if (!this.selectedUid) this.renderer.selectedSupplyInfo = null;
      this._updateInspector();
      return;
    }
    this.hoveredCoords = { x, y };
    if (!this.selectedUid && this.state.rules.logistics) {
      const hoveredPiece = this.state.pieces.find((p) => p.x === x && p.y === y);
      if (hoveredPiece && (!this.state.rules.fogOfWar || this.renderer.alliedViewerIds.has(hoveredPiece.owner))) {
        this.renderer.selectedSupplyInfo = this.supplyCache.get(hoveredPiece.owner)?.suppliedPieces.get(hoveredPiece.uid) || null;
      } else {
        this.renderer.selectedSupplyInfo = null;
      }
    }
    this._updateInspector();
  }

  handleTileClick(x, y) {
    if (!this.state || this.state.phase === 'GAME_OVER' || this.state.phase === 'RESOLVING' || this.isReviewing || this.isPaused) return;
    this.renderer.hintMove = null;
    const faction = this.getActiveFaction();

    // Out-of-turn Premove & Multi-Premove handling + Mobile Mini-Inspector on non-active turns
    if (!this._canLocalControlFaction(faction)) {
      const pmFid = this._getPremoveHumanFactionId();
      if (pmFid !== null && this.state.phase === 'PLAYING' && !this.state.pendingDuckPlacement) {
        if (x === null || y === null) {
          this.premoveSelectedUid = null;
          this.renderer.premoveCandidateMoves = [];
          this._refreshAllUI();
          return;
        }
        if (this.premoveSelectedUid) {
          const pmMove = (this.renderer.premoveCandidateMoves || []).find((m) => m.toX === x && m.toY === y);
          if (pmMove) {
            queuePremove(this.state, pmFid, {
              pieceUid: pmMove.pieceUid,
              fromX: pmMove.fromX,
              fromY: pmMove.fromY,
              toX: pmMove.toX,
              toY: pmMove.toY,
              promoteTo: pmMove.promotes ? (pmMove.promoteChoices?.[0] || 'queen') : null
            });
            this.sfx.play('order');
            this.premoveSelectedUid = null;
            this.renderer.premoveCandidateMoves = [];
            this.renderer.premoveHighlights = this.state.premoveQueues[pmFid] || [];
            this._refreshAllUI();
            return;
          }
        }
        const clickedOwn = this.state.pieces.find((p) => p.x === x && p.y === y && p.owner === pmFid);
        if (clickedOwn) {
          this.premoveSelectedUid = clickedOwn.uid;
          this.renderer.selectedUid = clickedOwn.uid;
          this.renderer.premoveCandidateMoves = getPremovePseudoMovesForPiece(
            this.state, pmFid, this.state.premoveQueues[pmFid] || [], clickedOwn.uid
          );
          this._refreshAllUI();
          return;
        }
        this.premoveSelectedUid = null;
        this.renderer.premoveCandidateMoves = [];
      }
      if (x !== null && y !== null && window.innerWidth <= 768) {
        this._maybeShowMobileMiniInspector(x, y, pmFid ?? 0);
      }
      return;
    }

    if (x === null || y === null) {
      this._clearSelection();
      document.getElementById('mobile-mini-inspector')?.classList.add('hidden');
      this._refreshAllUI();
      return;
    }

    // 0. Duck Chess mandatory Step-2 Neutral Blocker Placement
    if (this.state.rules.duckChess && this.state.pendingDuckPlacement === faction.id) {
      const res = applyDuckPlacement(this.state, faction.id, x, y);
      if (res.ok) {
        this.sfx.play('move');
        applyClockIncrement(this.state, faction.id);
        this._addLog(this.state.turnNumber, faction.name, res.notation);
        this.renderer.orderTargetHighlight = [];
        if (this.net.isOnline()) {
          this.net.sendActionPacket({ kind: 'duck_place', factionId: faction.id, x, y });
        }
        if (this.state.phase === 'GAME_OVER') {
          this._refreshAllUI();
          this._showVictoryModal();
        } else {
          this._advanceTurnPointer();
        }
      }
      return;
    }

    // 1. Draft placement
    if (this.state.phase === 'DRAFT') {
      if (this.selectedShopType) {
        this._pushUndoSnapshot();
        const res = executeReinforcementDeploy(this.state, faction.id, this.selectedShopType, x, y, { isDraft: true });
        if (res.ok) {
          this.sfx.play('order');
          this._addLog(0, faction.name, res.notation);
          if (this.net.isOnline()) {
            this.net.sendActionPacket({ kind: 'reinforce', factionId: faction.id, pieceType: this.selectedShopType, x, y, isDraft: true });
          }
          this._updateDraftHighlights();
          this._refreshAllUI();
        }
      }
      return;
    }

    // 2. Active Regroup target selection
    if (this.activeOrderMode === 'regroup_target' && this.selectedUid) {
      this._pushUndoSnapshot();
      const params = { pieceUid: this.selectedUid, toX: x, toY: y };
      const res = executeTacticalOrder(this.state, faction.id, 'regroup', params);
      if (res.ok) {
        this.state.ordersUsed = (this.state.ordersUsed || 0) + 1;
        this.sfx.play('order');
        this._addLog(this.state.turnNumber, faction.name, res.notation);
        if (this.net.isOnline()) {
          this.net.sendActionPacket({ kind: 'order', factionId: faction.id, orderType: 'regroup', params });
        }
        this.activeOrderMode = null;
        this.renderer.orderTargetHighlight = [];
        if (this.state.phase === 'PLANNING') {
          this.state.plannedOrders[faction.id] = { type: 'pass' };
          this._commitHumanPlan();
        } else {
          this._advanceTurnPointer();
        }
      }
      return;
    }

    // 3. Active Plant Mine target selection
    if (this.activeOrderMode === 'mine_target' && this.selectedUid) {
      this._pushUndoSnapshot();
      const params = { pieceUid: this.selectedUid, toX: x, toY: y };
      const res = executeTacticalOrder(this.state, faction.id, 'plant_mine', params);
      if (res.ok) {
        this.state.ordersUsed = (this.state.ordersUsed || 0) + 1;
        this.sfx.play('order');
        this._addLog(this.state.turnNumber, faction.name, res.notation);
        if (this.net.isOnline()) {
          this.net.sendActionPacket({ kind: 'order', factionId: faction.id, orderType: 'plant_mine', params });
        }
        this.activeOrderMode = null;
        this.renderer.orderTargetHighlight = [];
        const sel = this.state.pieces.find((p) => p.uid === this.selectedUid);
        if (sel) this._selectFriendlyPiece(sel, faction.id);
        this._refreshAllUI();
      }
      return;
    }

    // 4. Forced March / Zealot Bonus 1-step phase
    if (this.forcedBonusUid) {
      const bonusMove = this.legalMovesForSelected.find((m) => m.toX === x && m.toY === y);
      if (bonusMove) {
        this._pushUndoSnapshot();
        if (this.net.isOnline()) {
          this.net.sendActionPacket({ kind: 'move', move: bonusMove, isForcedBonus: true });
        }
        this._executeMoveAndLog(bonusMove, { isForcedBonus: true });
      }
      return;
    }

    // 5. Reinforcement Shop deployment click
    if (this.selectedShopType) {
      const spawns = getReinforcementSpawnTiles(this.state, faction.id, this.selectedShopType);
      if (spawns.some((t) => t.x === x && t.y === y)) {
        if (this.state.phase === 'PLANNING') {
          this.state.plannedOrders[faction.id] = {
            type: 'reinforce',
            pieceType: this.selectedShopType,
            x,
            y
          };
          this.renderer.plannedArrow = { fromX: x, fromY: y, toX: x, toY: y, color: faction.rim };
          this.selectedShopType = null;
          this.renderer.orderTargetHighlight = [];
          this._refreshAllUI();
          return;
        }
        this._pushUndoSnapshot();
        const res = executeReinforcementDeploy(this.state, faction.id, this.selectedShopType, x, y);
        if (res.ok) {
          this.sfx.play('order');
          this._addLog(this.state.turnNumber, faction.name, res.notation);
          if (this.net.isOnline()) {
            this.net.sendActionPacket({ kind: 'reinforce', factionId: faction.id, pieceType: this.selectedShopType, x, y, isDraft: false });
          }
          this.selectedShopType = null;
          this.renderer.orderTargetHighlight = [];
          this._advanceTurnPointer();
        }
        return;
      }
    }

    // 6. Crazyhouse Pocket drop click
    if (this.selectedPocketType) {
      const grid = buildOccupancyGrid(this.state.pieces, this.state.width, this.state.height);
      const drops = getCrazyhouseDropMoves(this.state, faction.id, grid).filter(
        (d) => d.dropType === this.selectedPocketType
      );
      const dropMove = drops.find((d) => d.toX === x && d.toY === y);
      if (dropMove) {
        this.selectedPocketType = null;
        this.renderer.orderTargetHighlight = [];
        this._handleHumanChosenMove(dropMove, faction);
        return;
      }
    }

    // 7. Execute Legal Move for currently selected piece
    if (this.selectedUid) {
      const chosen = this.legalMovesForSelected.find((m) => m.toX === x && m.toY === y);
      if (chosen) {
        this._handleHumanChosenMove(chosen, faction);
        return;
      }
    }

    // 8. Select friendly piece on tile
    const clickedPiece = this.state.pieces.find((p) => p.x === x && p.y === y);
    if (clickedPiece && clickedPiece.owner === faction.id) {
      document.getElementById('mobile-mini-inspector')?.classList.add('hidden');
      this._selectFriendlyPiece(clickedPiece, faction.id);
    } else {
      this._clearSelection();
      if (window.innerWidth <= 768) {
        this._maybeShowMobileMiniInspector(x, y, faction.id);
      }
    }
    this._refreshAllUI();
  }

  _maybeShowMobileMiniInspector(x, y, viewerId) {
    if (!this.state) return;
    const card = document.getElementById('mobile-mini-inspector');
    if (!card) return;
    const tile = this.state.tiles[y]?.[x];
    let piece = this.state.pieces.find((p) => p.x === x && p.y === y);
    if (
      piece &&
      this.state.rules.fogOfWar &&
      this.renderer.visibleSet &&
      !this.renderer.alliedViewerIds.has(piece.owner) &&
      !this.renderer.visibleSet.has(tileKey(piece.x, piece.y))
    ) {
      piece = null;
    }
    const isDuck = Boolean(this.state.rules.duckChess && this.state.duck && this.state.duck.x === x && this.state.duck.y === y);
    const hasSpecialTile = tile && ((this.state.rules.terrain && tile.terrain !== 'none') || tile.type === 'citadel' || tile.type === 'hill');

    if (piece && piece.owner !== viewerId) {
      const disguised = this.state.rules.fogOfWar && piece.type === 'decoy_king';
      const displayType = disguised ? 'king' : piece.type;
      const pText = getPieceText(displayType);
      const def = PIECE_DEFS[displayType];
      const fac = this.state.factions[piece.owner];
      document.getElementById('mini-title').innerHTML = `<span style="color:${fac.color}">${def.glyph} ${pText.name}</span>`;
      document.getElementById('mini-body').textContent = `${fac.name} · ${coordToAlgebraic(x, y, this.state.height)} — ${pText.desc}`;
      card.classList.remove('hidden');
      return;
    }
    if (isDuck) {
      document.getElementById('mini-title').textContent = '🦆 Neutral Duck Blocker';
      document.getElementById('mini-body').textContent = `${coordToAlgebraic(x, y, this.state.height)} — Impassable neutral blocker (leapers can jump over).`;
      card.classList.remove('hidden');
      return;
    }
    if (hasSpecialTile) {
      const label = tile.type === 'citadel'
        ? `Citadel (${this.state.factions[tile.citadelOwner]?.name || 'Depot'})`
        : tile.type === 'hill'
          ? 'Hill Summit (King of the Hill objective)'
          : t(`terrain${tile.terrain[0].toUpperCase()}${tile.terrain.slice(1)}`);
      document.getElementById('mini-title').textContent = `${coordToAlgebraic(x, y, this.state.height)} · Terrain`;
      document.getElementById('mini-body').textContent = label;
      card.classList.remove('hidden');
      return;
    }
    card.classList.add('hidden');
  }

  _selectFriendlyPiece(piece, factionId) {
    this.selectedShopType = null;
    this.selectedPocketType = null;
    this.activeOrderMode = null;
    this.renderer.orderTargetHighlight = [];

    this.selectedUid = piece.uid;
    this.inspectedPieceUid = piece.uid;

    const allLegal = getLegalActionsForFaction(this.state, factionId);
    const supNet = this.supplyCache.get(factionId);
    let pieceMoves = getLegalMovesForPiece(this.state, piece.uid);

    if (this.state.rules.logistics) {
      pieceMoves = pieceMoves.filter((m) =>
        canAffordAction(this.state, factionId, m, supNet, allLegal)
      );
    }

    this.legalMovesForSelected = pieceMoves;
    this.renderer.selectedUid = piece.uid;
    this.renderer.legalMovesForSelected = pieceMoves;
    this.renderer.selectedSupplyInfo = supNet?.suppliedPieces.get(piece.uid) || null;
  }

  _clearSelection() {
    this.selectedUid = null;
    this.legalMovesForSelected = [];
    this.activeOrderMode = null;
    this.selectedShopType = null;
    this.selectedPocketType = null;
    this.renderer.selectedUid = null;
    this.renderer.legalMovesForSelected = [];
    this.renderer.selectedSupplyInfo = null;
    this.renderer.orderTargetHighlight = [];
  }

  _handleHumanChosenMove(move, faction) {
    if (move.promotes && move.promoteChoices && move.promoteChoices.length > 1) {
      this._openPromotionModal(move.promoteChoices, (chosenOfficer) => {
        move.promoteTo = chosenOfficer;
        this._finalizeHumanMove(move, faction);
      });
      return;
    }
    if (move.promotes && move.promoteChoices?.length === 1) {
      move.promoteTo = move.promoteChoices[0];
    }
    this._finalizeHumanMove(move, faction);
  }

  _finalizeHumanMove(move, faction) {
    if (this.state.phase === 'PLANNING') {
      this.state.plannedOrders[faction.id] = { type: 'move', move };
      this.renderer.plannedArrow = {
        fromX: move.fromX,
        fromY: move.fromY,
        toX: move.toX,
        toY: move.toY,
        color: faction.rim
      };
      this._clearSelection();
      this._refreshAllUI();
      return;
    }

    this._pushUndoSnapshot();
    if (this.net.isOnline()) {
      this.net.sendActionPacket({ kind: 'move', move });
    }
    this._executeMoveAndLog(move);
  }

  _executeMoveAndLog(move, opts = {}) {
    const preSnap = cloneMatchState(this.state);
    const clsInfo = classifyPlayedMove(preSnap, move);
    const faction = this.state.factions[move.owner];
    const supNet = this.supplyCache.get(move.owner);
    const spCost = opts.isForcedBonus ? 0 : getActionSpCost(this.state, move, supNet);
    if (spCost > 0) spendActionSp(this.state, move.owner, spCost);

    if (!move.isRanged && move.pieceUid && !this._isDropMove) {
      this.renderer.animatePieceMove(move.pieceUid, move.fromX, move.fromY, move.toX, move.toY, move.isLeap);
    }

    const events = applyActionCore(this.state, move, { checkEndGame: true });
    const sanStr = formatMoveSAN(preSnap, move, events, this.state);
    if (!this.state.sanMoves) this.state.sanMoves = [];
    this.state.sanMoves.push(sanStr);

    // Playing a normal move cancels/declines any active draw offer from the opponent
    // or withdraws our own pending remote draw offer when we play another move
    if (this.pendingDrawFrom !== null && move.owner !== this.pendingDrawFrom) {
      this.pendingDrawFrom = null;
      this.awaitingRemoteDraw = false;
      this._renderDrawOfferBanner();
      if (this.net.isOnline() && !opts.fromNetwork) {
        this.net.sendActionPacket({ kind: 'draw_response', accepted: false, fromId: move.owner });
      }
    } else if (this.awaitingRemoteDraw && !opts.fromNetwork) {
      this.awaitingRemoteDraw = false;
      if (this.net.isOnline()) {
        this.net.sendActionPacket({ kind: 'draw_cancel', fromId: move.owner });
      }
    }

    this.renderer.lastMove = { fromX: move.fromX, fromY: move.fromY, toX: move.toX, toY: move.toY };
    this.renderer.lastMoveBadge = clsInfo.badge ? { x: move.toX, y: move.toY, ...clsInfo } : null;

    if (events.atomicBlastCenter) {
      this.renderer.triggerBlast(events.atomicBlastCenter.x, events.atomicBlastCenter.y);
      this.sfx.play('blast');
    } else if (events.mineTriggered) {
      this.renderer.triggerBlast(events.mineTriggered.x, events.mineTriggered.y);
      this.sfx.play('blast');
    } else if (move.isRanged) {
      this.sfx.play('ranged');
    } else if (events.captured.length > 0) {
      this.sfx.play('capture');
    } else {
      this.sfx.play('move');
    }

    if (events.checkTargets.length > 0) this.sfx.play('check');

    const spTag = spCost > 0 ? ` (-${spCost} SP)` : '';
    const displayNote = this.state.hasCustomGeometry ? events.notation : sanStr;
    this._recordReplayFrame(displayNote, { preSnap, plyOwner: move.owner, clsInfo });
    const plyIdx = this.replayFrames.length - 1;
    this._addLog(this.state.turnNumber, faction.name, `${displayNote}${spTag}`, clsInfo, plyIdx);

    if (events.mineTriggered) {
      const mt = events.mineTriggered;
      const mPos = coordToAlgebraic(mt.x, mt.y, this.state.height);
      const outcome = mt.royalStun ? 'Royal Stun (-4 SP)!' : 'Unit Destroyed!';
      this._addLog(this.state.turnNumber, 'MINE', `💣 Sapper Mine at ${mPos} — ${outcome}`);
    }

    for (const asc of events.princeAscended) {
      this._addLog(this.state.turnNumber, this.state.factions[asc.factionId].name, '👑 Prince inherited the Royal Crown!');
    }
    for (const vas of events.vassalized) {
      this._addLog(
        this.state.turnNumber,
        this.state.factions[vas.conquerorId].name,
        `⚔ ${this.state.factions[vas.victimId].name} → Vassal (+${vas.unitsTransferred}u, +${vas.tribute} SP)!`
      );
    }
    if (events.eliminatedFactions?.some((e) => e.reason === 'Citadel Captured')) {
      const el = events.eliminatedFactions.find((e) => e.reason === 'Citadel Captured');
      const conq = el ? this.state.factions[el.by] : null;
      if (conq && !conq.isAI) this._unlockMilestone('tamerlane_citadel_conquest');
    }

    // Tactical Puzzle completion & Multi-Move / Puzzle Rush check
    if (this.state.puzzleMeta && !this.state.puzzleMeta.solved && move.owner === 0) {
      const puz = this.state.puzzleMeta;
      const stepIdx = puz.stepIdx || 0;
      const curTarget = puz.solutionLine
        ? puz.solutionLine[stepIdx]
        : { from: puz.solutionFrom, to: puz.solutionTo };
      const matchedCoords = Boolean(
        curTarget?.from &&
        move.fromX === curTarget.from.x &&
        move.fromY === curTarget.from.y &&
        move.toX === curTarget.to.x &&
        move.toY === curTarget.to.y
      );
      const availOpp = checkTurnAvailability(this.state, 1);
      const deliveredMate = availOpp.status === 'checkmate' || this.state.winner?.factionId === 0;
      const hasMoreSteps = Boolean(puz.solutionLine && stepIdx + 1 < puz.solutionLine.length);

      if (deliveredMate || (!hasMoreSteps && (!puz.requireMate && matchedCoords))) {
        puz.solved = true;
        this.sfx.play('victory');
        this._addLog(this.state.turnNumber, 'PUZZLE', t('puzzleSolvedMsg'));
        if (this.puzzleRush.active) {
          this._onPuzzleRushResult(true);
          return;
        }
      } else if (hasMoreSteps && matchedCoords) {
        puz.stepIdx = stepIdx + 1;
        this.sfx.play('order');
      } else {
        this._addLog(this.state.turnNumber, 'PUZZLE', t('puzzleWrongMsg'));
        if (this.puzzleRush.active) {
          this._onPuzzleRushResult(false);
          return;
        }
      }
    }

    if (this.state.phase === 'GAME_OVER') {
      this._clearMatchAutosave();
      this._clearSelection();
      this._refreshAllUI();
      this._showVictoryModal();
      return;
    }

    // Duck Chess: handle AI automatic Duck placement OR prompt human Step 2
    if (this.state.pendingDuckPlacement === move.owner && !opts.fromNetwork) {
      if (faction.isAI) {
        const duckSq = chooseDuckPlacement(this.state, move.owner);
        if (duckSq) {
          const dRes = applyDuckPlacement(this.state, move.owner, duckSq.x, duckSq.y);
          if (dRes.ok) {
            this._addLog(this.state.turnNumber, faction.name, dRes.notation);
            if (this.net.isHost()) {
              this.net.sendActionPacket({ kind: 'duck_place', factionId: move.owner, x: duckSq.x, y: duckSq.y });
            }
          }
        }
      } else {
        this._clearSelection();
        this.renderer.orderTargetHighlight = getLegalDuckSquares(this.state);
        this._refreshAllUI();
        return;
      }
    }

    if (!opts.isForcedBonus && !opts.skipAdvance && !opts.fromNetwork && move.pieceUid) {
      const movedPiece = this.state.pieces.find((p) => p.uid === move.pieceUid);
      if (movedPiece && movedPiece.bonusStepReady) {
        const bonusSteps = getForcedMarchBonusSteps(this.state, movedPiece.uid);
        if (bonusSteps.length > 0) {
          movedPiece.bonusStepReady = false;
          this.forcedBonusUid = movedPiece.uid;
          this.selectedUid = movedPiece.uid;
          this.legalMovesForSelected = bonusSteps;
          this.renderer.selectedUid = movedPiece.uid;
          this.renderer.legalMovesForSelected = bonusSteps;
          this._refreshAllUI();
          return;
        }
      }
    }

    applyClockIncrement(this.state, move.owner);
    this.forcedBonusUid = null;
    if (!opts.skipAdvance) {
      this._advanceTurnPointer();
    } else {
      this._saveMatchAutosave();
    }
  }

  _finishForcedMarchBonus({ fromNetwork = false } = {}) {
    if (!fromNetwork && this.net.isOnline()) {
      this.net.sendActionPacket({ kind: 'skip_bonus' });
    }
    this.forcedBonusUid = null;
    this._clearSelection();
    this._advanceTurnPointer();
  }

  _handleOrderButton(orderType) {
    const faction = this.getActiveFaction();
    if (!this._canLocalControlFaction(faction) || !this.state.rules.logistics) return;

    if (orderType === 'forage') {
      if (this.state.phase === 'PLANNING') {
        this.state.plannedOrders[faction.id] = { type: 'order', orderType: 'forage', params: {} };
        this._refreshAllUI();
        return;
      }
      this._pushUndoSnapshot();
      const params = { pieceUid: this.selectedUid };
      const res = executeTacticalOrder(this.state, faction.id, 'forage', params);
      if (res.ok) {
        this.state.ordersUsed = (this.state.ordersUsed || 0) + 1;
        this.sfx.play('order');
        this._addLog(this.state.turnNumber, faction.name, res.notation);
        if (this.net.isOnline()) {
          this.net.sendActionPacket({ kind: 'order', factionId: faction.id, orderType: 'forage', params });
        }
        if (res.zealotBonusUid) {
          const bonusSteps = getForcedMarchBonusSteps(this.state, res.zealotBonusUid);
          const zPiece = this.state.pieces.find((p) => p.uid === res.zealotBonusUid);
          if (zPiece) zPiece.bonusStepReady = false;
          if (bonusSteps.length > 0) {
            this.forcedBonusUid = res.zealotBonusUid;
            this.selectedUid = res.zealotBonusUid;
            this.legalMovesForSelected = bonusSteps;
            this.renderer.selectedUid = res.zealotBonusUid;
            this.renderer.legalMovesForSelected = bonusSteps;
            this._refreshAllUI();
            return;
          }
        }
        this._advanceTurnPointer();
      } else {
        document.getElementById('order-hint').textContent = res.error;
      }
      return;
    }

    if (!this.selectedUid) {
      document.getElementById('order-hint').textContent = t('orderHintSelectFirst');
      return;
    }

    if (orderType === 'regroup') {
      const targets = getRegroupTargets(this.state, this.selectedUid);
      if (targets.length === 0) {
        document.getElementById('order-hint').textContent = t('orderNoRegroup');
        return;
      }
      this.activeOrderMode = 'regroup_target';
      this.renderer.orderTargetHighlight = targets;
      document.getElementById('order-hint').textContent = t('orderHintRegroup');
      if (window.innerWidth <= 768) this._setMobileDrawer(null);
      this._renderOrdersBar();
      return;
    }

    if (orderType === 'plant_mine') {
      const sel = this.state.pieces.find((p) => p.uid === this.selectedUid);
      if (!sel || PIECE_DEFS[sel.type]?.branch !== 'infantry') {
        document.getElementById('order-hint').textContent = t('orderHintSelectInfantry');
        return;
      }
      const mTiles = getMinePlacementTiles(this.state, this.selectedUid);
      if (mTiles.length === 0) {
        document.getElementById('order-hint').textContent = t('orderNoMineTiles');
        return;
      }
      this.activeOrderMode = 'mine_target';
      this.renderer.orderTargetHighlight = mTiles;
      document.getElementById('order-hint').textContent = t('orderHintMine');
      if (window.innerWidth <= 768) this._setMobileDrawer(null);
      this._renderOrdersBar();
      return;
    }

    // Forced March or Entrench
    this._pushUndoSnapshot();
    const params = { pieceUid: this.selectedUid };
    const res = executeTacticalOrder(this.state, faction.id, orderType, params);
    if (res.ok) {
      this.state.ordersUsed = (this.state.ordersUsed || 0) + 1;
      this.sfx.play('order');
      this._addLog(this.state.turnNumber, faction.name, res.notation);
      if (this.net.isOnline()) {
        this.net.sendActionPacket({ kind: 'order', factionId: faction.id, orderType, params });
      }
      const sel = this.state.pieces.find((p) => p.uid === this.selectedUid);
      if (sel) this._selectFriendlyPiece(sel, faction.id);
      this._refreshAllUI();
    } else {
      document.getElementById('order-hint').textContent = res.error;
    }
  }

  // ======================== DIPLOMACY MATRIX MODAL ========================
  _openDiplomacyModal() {
    this._renderDiplomacyBody();
    document.getElementById('diplomacy-modal').classList.remove('hidden');
  }

  _renderDiplomacyBody() {
    const container = document.getElementById('diplomacy-body');
    if (!this.state || this.state.factions.length < 3) {
      container.innerHTML = `<p class="small-note">${t('dipUnavailable2P')}</p>`;
      return;
    }
    const actor = this.net.isOnline() ? this.state.factions[this.net.localFactionId] : this.getActiveFaction();
    if (!actor || actor.eliminated) return;

    const rows = this.state.factions
      .filter((f) => f.id !== actor.id && !f.eliminated)
      .map((other) => {
        const napTurns = getNAPTurnsLeft(this.state, actor.id, other.id);
        const transit = hasSupplyTransit(this.state, actor.id, other.id);
        const statusBadges = [];
        if (other.vassalOf === actor.id) statusBadges.push(`<span class="tag-vassal">${t('dipVassal')}</span>`);
        if (napTurns > 0) statusBadges.push(`<span class="badge badge-emerald">${t('dipNap', { turns: napTurns })}</span>`);
        if (transit) statusBadges.push(`<span class="badge badge-cyan">${t('dipTransit')}</span>`);
        if (statusBadges.length === 0) statusBadges.push(`<span class="badge">${t('dipNeutral')}</span>`);

        const canAct = this._canLocalControlFaction(actor);
        const napBtn = napTurns > 0
          ? `<button class="btn btn-tiny" data-dip="break_nap" data-target="${other.id}" ${!canAct ? 'disabled' : ''}>${t('dipBreakNap')}</button>`
          : `<button class="btn btn-tiny btn-primary" data-dip="nap" data-target="${other.id}" ${!canAct ? 'disabled' : ''}>${t('dipProposeNap')}</button>`;
        const trBtn = `<button class="btn btn-tiny" data-dip="transit" data-target="${other.id}" ${!canAct ? 'disabled' : ''}>${t('dipOfferTransit')}</button>`;
        const sp3Btn = `<button class="btn btn-tiny" data-dip="sp3" data-target="${other.id}" ${!canAct || actor.sp < 3 ? 'disabled' : ''}>${t('dipSend3')}</button>`;
        const sp5Btn = `<button class="btn btn-tiny" data-dip="sp5" data-target="${other.id}" ${!canAct || actor.sp < 5 ? 'disabled' : ''}>${t('dipSend5')}</button>`;

        return `
          <tr>
            <td><span class="faction-swatch" style="display:inline-block;background:${other.color};margin-right:6px;"></span><strong>${other.name}</strong> (${other.sp} SP)</td>
            <td>${statusBadges.join(' ')}</td>
            <td class="dip-actions">${napBtn} ${trBtn} ${sp3Btn} ${sp5Btn}</td>
          </tr>
        `;
      })
      .join('');

    container.innerHTML = `
      <table class="dip-table">
        <thead>
          <tr>
            <th>${t('dipColFaction')}</th>
            <th>${t('dipColStatus')}</th>
            <th>${t('dipColActions')}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;

    container.querySelectorAll('button[data-dip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.dip;
        const targetId = Number(btn.dataset.target);
        const amount = action === 'sp3' ? 3 : (action === 'sp5' ? 5 : 0);
        this._applyDiplomacyAction(action, actor.id, targetId, amount);
      });
    });
  }

  _applyDiplomacyAction(action, fromId, toId, amount = 0, { fromNetwork = false } = {}) {
    if (!fromNetwork && this.net.isOnline()) {
      this.net.sendActionPacket({ kind: 'diplomacy', action, fromId, toId, amount });
    }
    let res;
    if (action === 'nap') res = proposeNAP(this.state, fromId, toId);
    else if (action === 'break_nap') res = breakNAP(this.state, fromId, toId);
    else if (action === 'transit') res = proposeSupplyTransit(this.state, fromId, toId);
    else if (action === 'sp3' || action === 'sp5') res = sendTribute(this.state, fromId, toId, amount);

    if (res) {
      if (res.ok) {
        this.sfx.play('order');
        this._addLog(this.state.turnNumber, 'DIPLOMACY', res.message);
      } else if (res.message || res.error) {
        this._addLog(this.state.turnNumber, 'DIPLOMACY', res.message || res.error);
      }
    }
    this._renderDiplomacyBody();
    this._refreshAllUI();
  }

  _openPromotionModal(choices, cb) {
    const modal = document.getElementById('promo-modal');
    const grid = document.getElementById('promo-choices');
    grid.innerHTML = '';
    for (const typeId of choices) {
      const def = PIECE_DEFS[typeId];
      if (!def) continue;
      const btn = document.createElement('button');
      btn.className = 'promo-btn';
      btn.textContent = `${def.glyph} ${getPieceText(typeId).name}`;
      btn.addEventListener('click', () => {
        modal.classList.add('hidden');
        cb(typeId);
      });
      grid.appendChild(btn);
    }
    modal.classList.remove('hidden');
  }

  _showVictoryModal() {
    this._resetPauseState();
    this._clearMatchAutosave();
    this._haltMatchTimersAndPremoves();
    this.sfx.play('victory');

    const modal = document.getElementById('victory-modal');
    const win = this.state.winner;
    if (win?.factionId === 0 && this.state.ladderBotId) {
      this.ladderWins.add(this.state.ladderBotId);
      try {
        localStorage.setItem('omnichess_ladder_wins', JSON.stringify(Array.from(this.ladderWins)));
      } catch {}
      if (this.state.ladderBotId === 'elo_2500') {
        this._unlockMilestone('defeat_kronos_2500');
      }
    }

    const winnerFaction = win?.factionId !== null && win?.factionId !== undefined
      ? this.state.factions[win.factionId]
      : null;

    if (winnerFaction && !winnerFaction.isAI) {
      if (this.state.boardId === 'octagon_8p') {
        this._unlockMilestone('win_octagon_8p');
      }
      if (win?.reason === 'Citadel Conquest!') {
        this._unlockMilestone('tamerlane_citadel_conquest');
      }
    }

    document.getElementById('victory-title').textContent = winnerFaction
      ? t('victoryTitleWin', { name: winnerFaction.name })
      : t('victoryTitleDraw');
    document.getElementById('victory-reason').textContent = win?.reason || '';

    const matSummary = computeMaterialSummary(this.state);
    let totalCapturedCount = 0;
    let totalCapturedPts = 0;
    for (const f of this.state.factions) {
      const cap = matSummary[f.id]?.captured || [];
      totalCapturedCount += cap.length;
      for (const pType of cap) {
        totalCapturedPts += PIECE_DEFS[pType]?.value || 1;
      }
    }
    const ladderBot = this.state.ladderBotId
      ? BOT_LADDER.find((b) => b.id === this.state.ladderBotId)
      : null;
    const botResultHtml = ladderBot
      ? `<div class="summary-cell"><span>${t('summaryBotResult')}</span><strong>${
          win?.factionId === 0
            ? t('summaryEloWon', { name: ladderBot.name, elo: ladderBot.elo })
            : t('summaryEloLost', { name: ladderBot.name, elo: ladderBot.elo })
        }</strong></div>`
      : '';

    document.getElementById('victory-stats').innerHTML = `
      <div class="summary-grid">
        <div class="summary-cell"><span>${t('summaryTurns')}</span><strong>${this.state.turnNumber}</strong></div>
        <div class="summary-cell"><span>${t('summaryUnitsLeft')}</span><strong>${this.state.pieces.length}</strong></div>
        <div class="summary-cell"><span>${t('summaryCaptured')}</span><strong>${totalCapturedCount} (${Math.round(totalCapturedPts)}★)</strong></div>
        <div class="summary-cell"><span>${t('summaryOrders')}</span><strong>${this.state.ordersUsed || 0}</strong></div>
        <div class="summary-cell"><span>${t('summaryPreset')}</span><strong>${t(`presets.${this.state.presetId}.name`) || this.state.presetId}</strong></div>
        ${botResultHtml}
      </div>
    `;

    // Accuracy % & Move Quality Breakdown
    const accEl = document.getElementById('victory-accuracy');
    if (accEl) {
      const accStats = computeAccuracyStats(this.replayFrames);
      const cards = [];
      for (const f of this.state.factions) {
        const s = accStats[f.id];
        if (!s || s.moves === 0) continue;
        cards.push(`
          <div class="acc-card">
            <div class="acc-head">
              <strong style="color:${f.color}">${f.name}</strong>
              <span class="acc-pct">${s.accuracy.toFixed(1)}%</span>
            </div>
            <div class="acc-counts">
              ${s.brilliant ? `<span>!! ${s.brilliant}</span>` : ''}
              ${s.great ? `<span>! ${s.great}</span>` : ''}
              <span>★ ${s.best}</span>
              <span>✓ ${s.good}</span>
              ${s.inaccuracy ? `<span>?! ${s.inaccuracy}</span>` : ''}
              ${s.mistake ? `<span>? ${s.mistake}</span>` : ''}
              ${s.blunder ? `<span>?? ${s.blunder}</span>` : ''}
            </div>
          </div>
        `);
      }
      accEl.innerHTML = cards.join('');
    }

    const vicCanvas = document.getElementById('victory-eval-canvas');
    if (vicCanvas) {
      this._drawEvalGraph(vicCanvas, this.replayFrames, this.replayFrames.length - 1);
    }

    modal.classList.remove('hidden');
  }

  // ======================== CHESS.COM SUITE (HINT / RESIGN / DRAW / FEN / LADDER / PUZZLES / REVIEW) ========================
  _handleHint() {
    if (!this.state || this.state.phase !== 'PLAYING') return;
    const faction = this.getActiveFaction();
    if (!this._canLocalControlFaction(faction)) return;
    const best = chooseAIAction(this.state, faction.id, { difficulty: 'grandmaster', skipPreOrders: true });
    if (best?.type === 'move' && best.move) {
      this.renderer.hintMove = {
        fromX: best.move.fromX,
        fromY: best.move.fromY,
        toX: best.move.toX,
        toY: best.move.toY
      };
      this.sfx.play('order');
      const fromStr = coordToAlgebraic(best.move.fromX, best.move.fromY, this.state.height);
      const toStr = coordToAlgebraic(best.move.toX, best.move.toY, this.state.height);
      const hintEl = document.getElementById('order-hint');
      if (hintEl) hintEl.textContent = `💡 Hint: ${fromStr} → ${toStr}`;
    }
  }

  _handleResign({ force = false } = {}) {
    if (!this.state || this.state.phase !== 'PLAYING') return;
    if (!force && (this.isAIThinking || this.isPaused)) return;
    if (force && this.isAIThinking) {
      if (this.aiTimer) clearTimeout(this.aiTimer);
      this.aiTimer = null;
      this.isAIThinking = false;
      this._aiPausedTask = null;
      this.matchEpoch++;
    }
    const faction = this.getActiveFaction();
    const fallbackHuman = this.state.factions.find((f) => !f.eliminated && !f.isAI);
    const resignId = this.net.isOnline()
      ? this.net.localFactionId
      : (faction && !faction.eliminated && !faction.isAI ? faction.id : (this._getPremoveHumanFactionId() ?? fallbackHuman?.id ?? faction?.id));
    if (resignId === null || resignId === undefined) return;
    if (this.net.isOnline()) this.net.sendActionPacket({ kind: 'resign', factionId: resignId });
    this._applyResign(resignId);
  }

  _applyResign(factionId, { fromNetwork = false } = {}) {
    if (!this.state || this.state.phase === 'GAME_OVER') return;
    const f = this.state.factions[factionId];
    if (!f || f.eliminated) return;
    const survivors = this.state.factions.filter((x) => !x.eliminated && x.id !== factionId);
    if (survivors.length <= 1) {
      this._haltMatchTimersAndPremoves();
      this.state.winner = { factionId: survivors[0]?.id ?? null, reason: `${f.name} Resigned` };
      this.state.phase = 'GAME_OVER';
      this._refreshAllUI();
      this._showVictoryModal();
      return;
    }
    const ev = { eliminatedFactions: [], vassalized: [] };
    eliminateFaction(this.state, factionId, survivors[0].id, ev, 'Resigned');
    this._addLog(this.state.turnNumber, f.name, 'Resigned.');
    if (!fromNetwork && this.getActiveFaction()?.id === factionId) {
      this._advanceTurnPointer();
    } else {
      this._refreshAllUI();
    }
  }

  _handleOfferDraw() {
    if (!this.state || this.state.phase !== 'PLAYING' || this.isAIThinking || this.isPaused) return;
    const offerFaction = this.net.isOnline()
      ? this.state.factions[this.net.localFactionId]
      : this.getActiveFaction();
    if (!offerFaction || offerFaction.eliminated) return;

    if (this.drawOfferCooldownTurn === this.state.turnNumber) {
      this._addLog(this.state.turnNumber, 'SYSTEM', t('drawCooldownMsg'));
      return;
    }

    const living = this.state.factions.filter((f) => !f.eliminated);
    const aiOpp = living.find((f) => f.id !== offerFaction.id && f.isAI);
    if (living.length === 2 && aiOpp) {
      this.drawOfferCooldownTurn = this.state.turnNumber;
      if (shouldAIAcceptDraw(this.state, aiOpp.id)) {
        this._haltMatchTimersAndPremoves();
        this.state.winner = { factionId: null, reason: t('drawAcceptedMsg') };
        this.state.phase = 'GAME_OVER';
        this._refreshAllUI();
        this._showVictoryModal();
      } else {
        this._addLog(this.state.turnNumber, aiOpp.name, t('drawDeclinedMsg', { name: aiOpp.name }));
      }
      return;
    }

    this.drawOfferCooldownTurn = this.state.turnNumber;
    if (this.net.isOnline()) {
      this.awaitingRemoteDraw = true;
      this.net.sendActionPacket({ kind: 'draw_offer', fromId: offerFaction.id });
      this._addLog(this.state.turnNumber, offerFaction.name, t('drawOfferSentMsg'));
      this._refreshAllUI();
      return;
    }

    // Local Hotseat: present floating handshake banner to the opponent
    this.pendingDrawFrom = offerFaction.id;
    this._renderDrawOfferBanner();
    this._refreshAllUI();
  }

  _respondToDrawOffer(accepted) {
    if (!this.state || this.pendingDrawFrom === null) return;
    const fromId = this.pendingDrawFrom;
    const myId = this.net.isOnline()
      ? this.net.localFactionId
      : (this.state.factions.find((f) => !f.eliminated && !f.isAI && f.id !== fromId)?.id ?? this.getActiveFaction()?.id ?? 0);
    const myFaction = this.state.factions[myId];

    this.pendingDrawFrom = null;
    this.awaitingRemoteDraw = false;
    this._renderDrawOfferBanner();

    if (this.net.isOnline()) {
      this.net.sendActionPacket({ kind: 'draw_response', accepted: Boolean(accepted), fromId: myId });
    }

    if (accepted) {
      this._haltMatchTimersAndPremoves();
      this.state.winner = { factionId: null, reason: t('drawAcceptedMsg') };
      this.state.phase = 'GAME_OVER';
      this._refreshAllUI();
      this._showVictoryModal();
    } else {
      const responderName = myFaction?.name || 'Opponent';
      this._addLog(this.state.turnNumber, responderName, t('drawDeclinedMsg', { name: responderName }));
      this._refreshAllUI();
    }
  }

  _renderDrawOfferBanner() {
    const banner = document.getElementById('draw-offer-banner');
    if (!banner) return;
    if (this.pendingDrawFrom === null || !this.state || this.state.phase !== 'PLAYING') {
      banner.classList.add('hidden');
      return;
    }
    const proposer = this.state.factions[this.pendingDrawFrom];
    document.getElementById('draw-offer-title').textContent = t('drawOfferBannerTitle');
    document.getElementById('draw-offer-desc').textContent = t('drawOfferBannerDesc', {
      name: proposer?.name || 'Opponent'
    });
    banner.classList.remove('hidden');
  }

  // ======================== GUIDE MODAL, AUTOSAVE & MILESTONE BRIDGE ========================
  _openGuideModal(slideIdx = 0) {
    this.guideSlide = slideIdx;
    this._renderGuideSlide();
    document.getElementById('guide-modal')?.classList.remove('hidden');
  }

  _closeGuideModal() {
    document.getElementById('guide-modal')?.classList.add('hidden');
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, '1');
    } catch {}
  }

  _renderGuideSlide() {
    const slides = t('guideSlides') || [];
    if (!slides.length) return;
    const idx = Math.max(0, Math.min(slides.length - 1, this.guideSlide));
    this.guideSlide = idx;
    const s = slides[idx];

    document.getElementById('guide-slide-title').textContent = s.title;
    document.getElementById('guide-slide-desc').textContent = s.desc;
    document.getElementById('guide-slide-visual').innerHTML = (s.chips || [])
      .map((c) => `<span class="guide-chip">${c}</span>`)
      .join('');

    const dots = document.getElementById('guide-dots');
    dots.innerHTML = slides
      .map((_, i) => `<span class="guide-dot ${i === idx ? 'active' : ''}" data-slide="${i}"></span>`)
      .join('');
    dots.querySelectorAll('.guide-dot').forEach((d) => {
      d.addEventListener('click', () => {
        this.guideSlide = Number(d.dataset.slide);
        this._renderGuideSlide();
      });
    });

    document.getElementById('btn-guide-prev').disabled = idx === 0;
    document.getElementById('btn-guide-next').classList.toggle('hidden', idx === slides.length - 1);
    document.getElementById('btn-guide-done').classList.toggle('hidden', idx !== slides.length - 1);
  }

  _saveMatchAutosave() {
    if (
      !this.state ||
      this.state.phase === 'GAME_OVER' ||
      this.net.isOnline() ||
      this.state.puzzleMeta ||
      this.puzzleRush?.active
    ) {
      return;
    }
    const moveCount = (this.state.sanMoves?.length || 0) + (this.replayFrames?.length > 1 ? 1 : 0);
    if (moveCount <= 0) return;
    try {
      localStorage.setItem(AUTOSAVE_KEY, exportMatchJSON(this.state));
      this._syncAutosaveButtons();
    } catch {}
  }

  _clearMatchAutosave() {
    try {
      localStorage.removeItem(AUTOSAVE_KEY);
      this._syncAutosaveButtons();
    } catch {}
  }

  _hasValidAutosave() {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed && parsed.phase !== 'GAME_OVER' && Array.isArray(parsed.pieces));
    } catch {
      return false;
    }
  }

  _syncAutosaveButtons() {
    const show = this._hasValidAutosave();
    document.getElementById('btn-lobby-resume-autosave')?.classList.toggle('hidden', !show);
    document.getElementById('btn-pause-resume-autosave')?.classList.toggle('hidden', !show);
  }

  _resumeAutosavedMatch() {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (!raw) return;
      const imported = importMatchJSON(raw);
      this._loadImportedState(imported, t('autosaveResumedMsg'));
    } catch {
      this._clearMatchAutosave();
    }
  }

  _unlockMilestone(milestoneId) {
    if (!milestoneId) return;
    const isNew = !this.milestones.has(milestoneId);
    if (isNew) {
      this.milestones.add(milestoneId);
      try {
        localStorage.setItem(MILESTONES_KEY, JSON.stringify(Array.from(this.milestones)));
      } catch {}
      this._addLog(this.state?.turnNumber || 0, 'MILESTONE', t('milestoneUnlockedMsg', { name: milestoneId }));
    }
    try {
      if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'OMNICHESS_MILESTONE', milestoneId }, '*');
      }
    } catch {}
  }

  _openSaveLoadModal() {
    if (this.state) {
      const pgnEl = document.getElementById('saveload-pgn-input');
      if (pgnEl) pgnEl.value = exportMatchPGN(this.state);
      document.getElementById('saveload-fen-input').value = exportMatchFEN(this.state);
      document.getElementById('saveload-json-input').value = exportMatchJSON(this.state);
    }
    document.getElementById('saveload-modal').classList.remove('hidden');
  }

  _openLadderModal() {
    const list = document.getElementById('ladder-list');
    list.innerHTML = '';
    for (const bot of BOT_LADDER) {
      const won = this.ladderWins.has(bot.id);
      const card = document.createElement('div');
      card.className = 'ladder-card';
      card.innerHTML = `
        <div class="ladder-card-head">
          <strong>${bot.badge} ${bot.name}</strong>
          <span class="badge badge-amber">${bot.elo} Elo</span>
        </div>
        <div class="vector-tags">
          <span class="vector-tag">${t(`doctrines.${bot.doctrine}.name`)}</span>
          <span class="vector-tag">${bot.difficulty.toUpperCase()}</span>
          ${won ? `<span class="badge badge-emerald">${t('ladderDefeated')}</span>` : ''}
        </div>
        <button class="btn btn-primary btn-tiny full-width">${t('ladderChallenge')}</button>
      `;
      card.querySelector('button').addEventListener('click', () => {
        document.getElementById('ladder-modal').classList.add('hidden');
        this._challengeBot(bot);
      });
      list.appendChild(card);
    }
    document.getElementById('ladder-modal').classList.remove('hidden');
  }

  _challengeBot(bot) {
    const cfg = this._clonePresetConfig('classic');
    cfg.aiDifficulty = bot.difficulty;
    cfg.ladderBotId = bot.id;
    cfg.players[0].name = 'Challenger';
    cfg.players[0].isAI = false;
    cfg.players[1].name = `${bot.name} (${bot.elo})`;
    cfg.players[1].isAI = true;
    cfg.players[1].doctrine = bot.doctrine;
    this.aiDifficulty = bot.difficulty;
    this.launchNewMatch(cfg);
  }

  _openPuzzlesModal() {
    const bestEl = document.getElementById('rush-best-badge');
    if (bestEl) bestEl.textContent = t('rushBest', { score: this.puzzleRush.bestScore });
    const list = document.getElementById('puzzles-list');
    list.innerHTML = '';
    for (const puz of PUZZLE_CATALOG) {
      const card = document.createElement('div');
      card.className = 'puzzle-card';
      card.innerHTML = `
        <div class="puzzle-card-head">
          <strong>${puz.title}</strong>
          <span class="badge badge-cyan">${(puz.presetId || 'classic').toUpperCase()}</span>
        </div>
        <p class="small-note">${puz.objective}</p>
        <button class="btn btn-primary btn-tiny full-width">${t('puzzlesSolveBtn')}</button>
      `;
      card.querySelector('button').addEventListener('click', () => {
        document.getElementById('puzzles-modal').classList.add('hidden');
        this._stopPuzzleRush();
        this._startPuzzle(puz.id);
      });
      list.appendChild(card);
    }
    document.getElementById('puzzles-modal').classList.remove('hidden');
  }

  _startPuzzle(puzzleId) {
    const st = createPuzzleMatch(puzzleId);
    this._loadImportedState(st, `Puzzle: ${st.puzzleMeta.title}`);
  }

  _startPuzzleRush() {
    this._stopPuzzleRush();
    const ids = PUZZLE_CATALOG.map((p) => p.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    this.puzzleRush.active = true;
    this.puzzleRush.score = 0;
    this.puzzleRush.strikes = 0;
    this.puzzleRush.remainingMs = 180000;
    this.puzzleRush.queue = ids;
    this.puzzleRush.qIdx = 0;
    this.puzzleRush.lastTick = performance.now();

    this.puzzleRush.timer = setInterval(() => {
      if (!this.puzzleRush.active) return;
      const now = performance.now();
      if (this.isPaused) {
        this.puzzleRush.lastTick = now;
        return;
      }
      this.puzzleRush.remainingMs = Math.max(0, this.puzzleRush.remainingMs - (now - this.puzzleRush.lastTick));
      this.puzzleRush.lastTick = now;
      this._renderPuzzleRushHud();
      if (this.puzzleRush.remainingMs <= 0) {
        this._endPuzzleRush('timeout');
      }
    }, 250);

    this._loadNextRushPuzzle();
  }

  _loadNextRushPuzzle() {
    if (!this.puzzleRush.active) return;
    if (this.puzzleRush.qIdx >= this.puzzleRush.queue.length) {
      this.puzzleRush.qIdx = 0;
    }
    const id = this.puzzleRush.queue[this.puzzleRush.qIdx++];
    this._startPuzzle(id);
    this._renderPuzzleRushHud();
  }

  _onPuzzleRushResult(solved) {
    if (!this.puzzleRush.active) return;
    if (solved) {
      this.puzzleRush.score++;
      if (this.puzzleRush.score > this.puzzleRush.bestScore) {
        this.puzzleRush.bestScore = this.puzzleRush.score;
        try { localStorage.setItem('omnichess_puzzle_rush_best', String(this.puzzleRush.bestScore)); } catch {}
      }
      this._renderPuzzleRushHud();
      const epoch = this.matchEpoch;
      this._schedulePausableTimer(420, epoch, () => {
        if (this.puzzleRush.active) this._loadNextRushPuzzle();
      });
    } else {
      this.puzzleRush.strikes++;
      this.sfx.play('blast');
      this._renderPuzzleRushHud();
      if (this.puzzleRush.strikes >= 3) {
        this._endPuzzleRush('strikes');
      } else {
        const epoch = this.matchEpoch;
        this._schedulePausableTimer(520, epoch, () => {
          if (this.puzzleRush.active) this._loadNextRushPuzzle();
        });
      }
    }
  }

  _renderPuzzleRushHud() {
    const hud = document.getElementById('rush-hud');
    const quitBtn = document.getElementById('btn-rush-quit');
    if (!hud || !quitBtn) return;
    if (!this.puzzleRush.active) {
      hud.classList.add('hidden');
      quitBtn.classList.add('hidden');
      return;
    }
    const totalSec = Math.ceil(this.puzzleRush.remainingMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = String(totalSec % 60).padStart(2, '0');
    const xMarks = '✖'.repeat(this.puzzleRush.strikes) + '○'.repeat(Math.max(0, 3 - this.puzzleRush.strikes));
    hud.textContent = `⏱ ${min}:${sec} • 🔥 ${this.puzzleRush.score} • ${xMarks}`;
    hud.classList.remove('hidden');
    quitBtn.classList.remove('hidden');
  }

  _stopPuzzleRush() {
    if (this.puzzleRush?.timer) clearInterval(this.puzzleRush.timer);
    if (this.puzzleRush) {
      this.puzzleRush.active = false;
      this.puzzleRush.timer = null;
    }
    this._renderPuzzleRushHud();
  }

  _endPuzzleRush(reason) {
    const score = this.puzzleRush.score;
    const strikes = this.puzzleRush.strikes;
    this._stopPuzzleRush();
    if (reason !== 'quit') {
      document.getElementById('victory-title').textContent = t('rushOverTitle');
      document.getElementById('victory-reason').textContent = t('rushSolvedNote', { score, strikes });
      document.getElementById('victory-stats').innerHTML = `<div>${t('rushBest', { score: this.puzzleRush.bestScore })}</div>`;
      const accEl = document.getElementById('victory-accuracy');
      if (accEl) accEl.innerHTML = '';
      document.getElementById('victory-modal').classList.remove('hidden');
    }
  }

  // ======================== INTERACTIVE BOARD EDITOR ========================
  _openEditorModal() {
    const initFen = this.state && !this.state.hasCustomGeometry && this.state.width === 8 && this.state.height === 8
      ? exportMatchFEN(this.state)
      : 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    this._setEditorBoardFromFEN(initFen);
    this._renderEditorPalettes();
    document.getElementById('editor-modal').classList.remove('hidden');
  }

  _setEditorBoardFromFEN(fen) {
    const parts = String(fen || '').trim().split(/\s+/);
    const rows = (parts[0] || '8/8/8/8/8/8/8/8').split('/');
    const turn = parts[1] === 'b' ? 'b' : 'w';
    const castle = parts[2] || '-';
    const map = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
    this.editorBoard = Array.from({ length: 8 }, () => new Array(8).fill(null));
    for (let y = 0; y < Math.min(8, rows.length); y++) {
      let x = 0;
      for (const ch of rows[y]) {
        if (x >= 8) break;
        if (/\d/.test(ch)) {
          x += Number(ch);
        } else {
          const type = map[ch.toLowerCase()];
          if (type) this.editorBoard[y][x] = { type, owner: ch === ch.toUpperCase() ? 0 : 1 };
          x++;
        }
      }
    }
    const turnEl = document.getElementById('editor-turn');
    if (turnEl) turnEl.value = turn;
    for (const flag of ['K', 'Q', 'k', 'q']) {
      const cb = document.getElementById(`ed-castle-${flag}`);
      if (cb) cb.checked = castle.includes(flag);
    }
    this._renderEditorGrid();
    this._updateEditorFenPreview();
  }

  _renderEditorPalettes() {
    const types = [
      { id: 'king', w: '♔', b: '♚' },
      { id: 'queen', w: '♕', b: '♛' },
      { id: 'rook', w: '♖', b: '♜' },
      { id: 'bishop', w: '♗', b: '♝' },
      { id: 'knight', w: '♘', b: '♞' },
      { id: 'pawn', w: '♙', b: '♟' }
    ];
    for (const owner of [0, 1]) {
      const box = document.getElementById(owner === 0 ? 'editor-palette-white' : 'editor-palette-black');
      if (!box) continue;
      box.innerHTML = '';
      for (const item of types) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const active = this.editorSelectedTool && this.editorSelectedTool !== 'eraser' &&
          this.editorSelectedTool.type === item.id && this.editorSelectedTool.owner === owner;
        btn.className = `editor-piece-btn ${active ? 'active' : ''}`;
        btn.textContent = owner === 0 ? item.w : item.b;
        btn.title = `${owner === 0 ? 'White' : 'Black'} ${item.id}`;
        btn.addEventListener('click', () => {
          this.editorSelectedTool = { type: item.id, owner };
          this._renderEditorPalettes();
        });
        box.appendChild(btn);
      }
    }
    document.getElementById('btn-ed-eraser')?.classList.toggle('active', this.editorSelectedTool === 'eraser');
  }

  _renderEditorGrid() {
    const grid = document.getElementById('editor-grid');
    if (!grid || !this.editorBoard) return;
    const glyphs = {
      king: ['♔', '♚'],
      queen: ['♕', '♛'],
      rook: ['♖', '♜'],
      bishop: ['♗', '♝'],
      knight: ['♘', '♞'],
      pawn: ['♙', '♟']
    };
    grid.innerHTML = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const sq = document.createElement('div');
        sq.className = `editor-sq ${(x + y) % 2 === 0 ? 'light' : 'dark'}`;
        sq.dataset.x = String(x);
        sq.dataset.y = String(y);
        const cell = this.editorBoard[y][x];
        if (cell) {
          const span = document.createElement('span');
          span.className = cell.owner === 0 ? 'ed-piece-w' : 'ed-piece-b';
          span.textContent = glyphs[cell.type]?.[cell.owner] || '?';
          sq.appendChild(span);
        }
        sq.addEventListener('click', () => {
          if (this.editorSelectedTool === 'eraser') {
            this.editorBoard[y][x] = null;
          } else {
            const cur = this.editorBoard[y][x];
            if (cur && cur.type === this.editorSelectedTool.type && cur.owner === this.editorSelectedTool.owner) {
              this.editorBoard[y][x] = null;
            } else {
              this.editorBoard[y][x] = { ...this.editorSelectedTool };
            }
          }
          this._renderEditorGrid();
          this._updateEditorFenPreview();
        });
        sq.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.editorBoard[y][x] = null;
          this._renderEditorGrid();
          this._updateEditorFenPreview();
        });
        grid.appendChild(sq);
      }
    }
  }

  _buildEditorFEN() {
    if (!this.editorBoard) return '8/8/8/8/8/8/8/8 w - - 0 1';
    const charMap = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };
    const rows = [];
    for (let y = 0; y < 8; y++) {
      let r = '';
      let empty = 0;
      for (let x = 0; x < 8; x++) {
        const c = this.editorBoard[y][x];
        if (!c) empty++;
        else {
          if (empty > 0) { r += String(empty); empty = 0; }
          const ch = charMap[c.type] || 'p';
          r += c.owner === 0 ? ch.toUpperCase() : ch;
        }
      }
      if (empty > 0) r += String(empty);
      rows.push(r);
    }
    const turn = document.getElementById('editor-turn')?.value === 'b' ? 'b' : 'w';
    let castle = '';
    for (const flag of ['K', 'Q', 'k', 'q']) {
      if (document.getElementById(`ed-castle-${flag}`)?.checked) castle += flag;
    }
    return `${rows.join('/')} ${turn} ${castle || '-'} - 0 1`;
  }

  _updateEditorFenPreview() {
    const el = document.getElementById('editor-fen-preview');
    if (el) el.value = this._buildEditorFEN();
  }

  _playFromEditor() {
    const fen = this._buildEditorFEN();
    const hasWKing = this.editorBoard?.some((r) => r.some((c) => c && c.owner === 0 && c.type === 'king'));
    const hasBKing = this.editorBoard?.some((r) => r.some((c) => c && c.owner === 1 && c.type === 'king'));
    const rulesOverride = hasWKing && hasBKing
      ? { classicCheckmate: true, kingCapture: false }
      : { classicCheckmate: false, kingCapture: true };
    const st = importMatchFEN(fen, {
      ...this.lobbyConfig,
      presetId: 'classic',
      boardId: 'classic_8x8',
      playerCount: 2,
      rules: { ...(this.lobbyConfig.rules || {}), ...rulesOverride }
    });
    st.initialFen = fen;
    document.getElementById('editor-modal').classList.add('hidden');
    this._stopPuzzleRush();
    this._loadImportedState(st, 'Custom Board Editor Position Loaded.');
  }

  _bindEvalCanvas(canvasId, closeVictoryOnClick) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    canvas.addEventListener('click', (e) => {
      if (!this.replayFrames || this.replayFrames.length <= 1) return;
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const ply = Math.round(ratio * (this.replayFrames.length - 1));
      if (closeVictoryOnClick) document.getElementById('victory-modal')?.classList.add('hidden');
      this._jumpToReplayPly(ply);
    });
  }

  _drawEvalGraph(canvas, frames, activeIdx) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, w, h);

    const midY = h / 2;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    if (!frames || frames.length < 2) return;
    const n = frames.length - 1;
    const pts = frames.map((f, idx) => {
      const pct = f.evalScore?.percent ?? 50;
      const x = (idx / n) * w;
      const y = ((100 - pct) / 100) * (h - 8) + 4;
      return { x, y, cls: f.clsInfo?.cls };
    });

    // Shaded area relative to equilibrium line
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, midY);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, midY);
    for (const p of pts) ctx.lineTo(p.x, p.y);
    ctx.lineTo(pts[pts.length - 1].x, midY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, midY, w, h - midY);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, midY);
    for (const p of pts) ctx.lineTo(p.x, p.y);
    ctx.lineTo(pts[pts.length - 1].x, midY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(71, 85, 105, 0.75)';
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();

    // Mistake & Blunder markers
    for (const p of pts) {
      if (p.cls === 'blunder' || p.cls === 'mistake') {
        ctx.fillStyle = p.cls === 'blunder' ? '#ef4444' : '#f59e0b';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (activeIdx >= 0 && activeIdx < pts.length) {
      const px = pts[activeIdx].x;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
  }

  _jumpToReplayPly(plyIdx) {
    if (!this.replayFrames || this.replayFrames.length === 0) return;
    if (!this.isReviewing) {
      this._enterReviewMode(plyIdx);
    } else {
      this._stepReplay(plyIdx);
    }
  }

  _enterReviewMode(startIdx = null) {
    if (!this.replayFrames || this.replayFrames.length === 0) return;
    this.isReviewing = true;
    this._replayRestoreState = this.state;
    this.replayIdx = startIdx !== null ? startIdx : this.replayFrames.length - 1;
    document.getElementById('replay-bar').classList.remove('hidden');
    this._stepReplay(this.replayIdx);
  }

  _stepReplay(idx) {
    if (!this.isReviewing || this.replayFrames.length === 0) return;
    const clamped = Math.max(0, Math.min(this.replayFrames.length - 1, idx));
    this.replayIdx = clamped;
    const frame = this.replayFrames[clamped];
    this.renderer.lastMove = frame.lastMove;
    this.renderer.lastMoveBadge = frame.lastMoveBadge;
    this.renderer.setState(frame.state, { refit: false });
    document.getElementById('replay-move-label').textContent = `Ply ${clamped}/${this.replayFrames.length - 1}${frame.note ? ` · ${frame.note}` : ''}`;
    const ev = frame.evalScore || evaluatePosition(frame.state, 0);
    document.getElementById('eval-fill-white').style.height = `${ev.percent}%`;
    document.getElementById('eval-score-label').textContent = ev.display;

    const rpCanvas = document.getElementById('replay-eval-canvas');
    if (rpCanvas) this._drawEvalGraph(rpCanvas, this.replayFrames, clamped);

    const retryBtn = document.getElementById('btn-retry-mistake');
    if (retryBtn) {
      const isWeak = frame.clsInfo && ['inaccuracy', 'mistake', 'blunder'].includes(frame.clsInfo.cls);
      retryBtn.classList.toggle('hidden', !isWeak || !frame.preSnap || this.net.isOnline());
    }

    document.querySelectorAll('#match-log .log-entry-clickable').forEach((el) => {
      const active = Number(el.dataset.ply) === clamped;
      el.classList.toggle('log-entry-active', active);
      if (active) el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
  }

  _retryMistakeAtPly() {
    if (!this.isReviewing || this.replayIdx <= 0) return;
    const frame = this.replayFrames[this.replayIdx];
    if (!frame || !frame.preSnap || this.net.isOnline()) return;

    if (this.aiTimer) clearTimeout(this.aiTimer);
    this.aiTimer = null;
    this.isAIThinking = false;
    this.isReviewing = false;
    this._resetPauseState();
    this.matchEpoch++;
    document.getElementById('replay-bar')?.classList.add('hidden');
    document.getElementById('victory-modal')?.classList.add('hidden');

    const restored = cloneMatchState(frame.preSnap);
    restored.tiles = (frame.preSnap.tiles || this.state.tiles).map((row) => row.map((cell) => ({ ...cell })));
    restored.phase = 'PLAYING';
    restored.winner = null;

    const keepIdx = this.replayIdx;
    this.replayFrames = this.replayFrames.slice(0, keepIdx);
    this.state = restored;
    this.selectedUid = null;
    this.legalMovesForSelected = [];
    const prevFrame = this.replayFrames[this.replayFrames.length - 1];
    this.renderer.lastMove = prevFrame?.lastMove || null;
    this.renderer.lastMoveBadge = prevFrame?.lastMoveBadge || null;
    this.renderer.setState(this.state, { refit: false });

    // Prune DOM log rows after the retried ply
    document.querySelectorAll('#match-log .log-entry-clickable').forEach((el) => {
      if (Number(el.dataset.ply) >= keepIdx) el.remove();
    });
    this._addLog(this.state.turnNumber, 'RETRY', `🔁 Retrying from Ply ${keepIdx}...`);
    this._prepareActiveTurn();
  }

  _exitReviewMode() {
    this.isReviewing = false;
    document.getElementById('replay-bar').classList.add('hidden');
    document.querySelectorAll('#match-log .log-entry-active').forEach((el) => el.classList.remove('log-entry-active'));
    if (this._replayRestoreState) {
      this.state = this._replayRestoreState;
      this.renderer.setState(this.state, { refit: false });
      this._refreshAllUI();
    }
  }

  // ======================== HUD & INSPECTOR RENDERING ========================
  _refreshAllUI() {
    if (!this.state) return;
    this._recomputeSupplyCaches();

    // Fog of War visibility & Threat Heatmap
    const viewerId = this._getViewerFactionId();
    if (this.state.rules.fogOfWar && viewerId !== null) {
      const viewerSupply = this.supplyCache.get(viewerId)?.suppliedTiles || null;
      const allied = new Set([viewerId]);
      for (const f of this.state.factions) {
        if (hasActiveNAP(this.state, viewerId, f.id) || hasSupplyTransit(this.state, viewerId, f.id)) {
          allied.add(f.id);
        }
      }
      this.renderer.viewerFactionId = viewerId;
      this.renderer.alliedViewerIds = allied;
      this.renderer.visibleSet = computeVisibilitySet(this.state, viewerId, viewerSupply);
    } else {
      this.renderer.viewerFactionId = viewerId ?? 0;
      this.renderer.alliedViewerIds = new Set(this.state.factions.map((f) => f.id));
      this.renderer.visibleSet = null;
    }

    const threatBtn = document.getElementById('btn-threats');
    threatBtn.classList.toggle('btn-threat-on', this.showThreats);
    if (this.showThreats) {
      const targetViewer = viewerId ?? this.getActiveFaction()?.id ?? 0;
      this.renderer.threatSquares = getAttackedSquareSet(this.state, targetViewer);
    } else {
      this.renderer.threatSquares = new Set();
    }

    document.getElementById('btn-diplomacy').classList.toggle('hidden', this.state.factions.length < 3);
    document.getElementById('btn-undo').disabled = this.isPaused || this.isAIThinking || this.net.isOnline() || this.undoStack.length === 0;
    const drawBtn = document.getElementById('btn-draw');
    if (drawBtn) {
      drawBtn.disabled = Boolean(
        this.awaitingRemoteDraw ||
        this.pendingDrawFrom !== null ||
        this.drawOfferCooldownTurn === this.state.turnNumber
      );
    }
    this._renderDrawOfferBanner();

    // Check halos
    const checkSet = new Set();
    for (const f of this.state.factions) {
      if (!f.eliminated && isFactionInCheck(this.state, f.id)) {
        for (const p of this.state.pieces) {
          if (p.owner === f.id && p.isRoyal) checkSet.add(tileKey(p.x, p.y));
        }
      }
    }
    this.renderer.inCheckSquares = checkSet;
    this.sfx.updateMusicTension(checkSet.size > 0, this.state.pieces.length, this.isPaused);

    const faction = this.getActiveFaction();
    const statusBanner = document.getElementById('status-banner');
    const statusText = document.getElementById('status-text');
    const statusDot = document.getElementById('status-dot');
    const aiPill = document.getElementById('ai-thinking-pill');
    const aiPillText = document.getElementById('ai-thinking-text');
    document.getElementById('turn-counter').textContent = `T${this.state.turnNumber}`;

    statusBanner.classList.toggle('thinking', Boolean(this.isAIThinking && !this.isPaused));
    aiPill.classList.toggle('hidden', !this.isAIThinking || this.isPaused);

    if (this.isPaused) {
      statusText.textContent = t('statusPaused', { name: faction?.name || '' });
    } else if (this.isAIThinking && faction) {
      statusText.textContent = t('aiThinkingStatus', { name: faction.name });
      aiPillText.textContent = t('aiThinkingBadge', { name: faction.name });
    } else if (this.state.phase === 'DRAFT') {
      statusText.textContent = t('statusDraft', { name: faction?.name || '', sp: faction?.sp ?? 0 });
    } else if (this.state.phase === 'PLANNING') {
      statusText.textContent = t('statusPlanning', { name: faction?.name || '' });
    } else if (this.state.phase === 'GAME_OVER') {
      statusText.textContent = t('statusGameOver', { reason: this.state.winner?.reason || '' });
    } else {
      statusText.textContent = t('statusTurn', {
        name: faction?.name || '',
        aiTag: faction?.isAI ? ' (AI)' : '',
        turn: this.state.turnNumber
      });
    }
    if (faction) statusDot.style.background = faction.color;

    document.getElementById('planning-banner').classList.toggle('hidden', this.state.phase !== 'PLANNING');
    if (this.state.phase === 'PLANNING') this._updatePlanningBanner();

    document.getElementById('forced-step-banner').classList.toggle('hidden', !this.forcedBonusUid);
    document.getElementById('duck-banner').classList.toggle('hidden', !(this.state.rules.duckChess && this.state.pendingDuckPlacement !== null && !this.isAIThinking));

    // Puzzle banner
    const puzBanner = document.getElementById('puzzle-banner');
    if (this.state.puzzleMeta) {
      puzBanner.classList.remove('hidden');
      document.getElementById('puzzle-banner-title').textContent = this.state.puzzleMeta.title;
      document.getElementById('puzzle-banner-desc').textContent = this.state.puzzleMeta.solved
        ? t('puzzleSolvedMsg')
        : this.state.puzzleMeta.objective;
      document.getElementById('btn-next-puzzle').classList.toggle('hidden', !this.state.puzzleMeta.solved);
    } else {
      puzBanner.classList.add('hidden');
    }

    // Premove queue banner
    const pmFid = this._getPremoveHumanFactionId();
    const pmLen = pmFid !== null ? (this.state.premoveQueues?.[pmFid]?.length || 0) : 0;
    const pmBanner = document.getElementById('premove-banner');
    if (pmLen > 0) {
      pmBanner.classList.remove('hidden');
      document.getElementById('premove-banner-text').textContent = t('premoveQueued', { count: pmLen });
    } else {
      pmBanner.classList.add('hidden');
    }

    // Live Evaluation Bar, Opening Explorer & Captured Material Tray
    const ev = evaluatePosition(this.state, 0);
    const evalFill = document.getElementById('eval-fill-white');
    const evalLbl = document.getElementById('eval-score-label');
    if (evalFill && evalLbl) {
      evalFill.style.height = `${ev.percent}%`;
      evalLbl.textContent = ev.display;
    }

    const openingName = detectOpening(this.state);
    const openRow = document.getElementById('opening-row');
    if (openRow) {
      openRow.classList.toggle('hidden', !openingName);
      document.getElementById('opening-name').textContent = openingName;
    }

    this._renderCapturedTray();
    this._renderFactionList();
    this._renderOrdersBar();
    this._renderPocket();
    this._renderShop();
    const hasAnyOrdersGroup =
      !document.getElementById('orders-section').classList.contains('hidden') ||
      !document.getElementById('pocket-section').classList.contains('hidden') ||
      !document.getElementById('shop-section').classList.contains('hidden');
    document.getElementById('mobile-orders-empty')?.classList.toggle('hidden', hasAnyOrdersGroup);
    this._updateInspector();
  }

  _renderCapturedTray() {
    const tray = document.getElementById('captured-tray');
    if (!tray || !this.state) return;
    const summary = computeMaterialSummary(this.state);
    tray.innerHTML = '';
    for (const f of this.state.factions) {
      const info = summary[f.id];
      if (!info) continue;
      if (info.captured.length === 0 && info.lead <= 0) continue;
      const icons = info.captured.map((tid) => PIECE_DEFS[tid]?.glyph || tid).join('');
      const row = document.createElement('div');
      row.className = 'captured-row';
      row.innerHTML = `
        <span style="color:${f.color};font-weight:700;">${f.short}</span>
        <span class="captured-glyphs">${icons || '—'}</span>
        <span>${info.lead > 0 ? `+${Number.isInteger(info.lead) ? info.lead : info.lead.toFixed(1)}` : ''}</span>
      `;
      tray.appendChild(row);
    }
  }

  _updatePlanningBanner() {
    const f = this.getActiveFaction();
    if (!f) return;
    const plan = this.state.plannedOrders[f.id];
    document.getElementById('planning-title').textContent = t('planningTitleFor', { name: f.name });
    document.getElementById('planning-detail').textContent = plan
      ? t('planningQueued', {
          desc: plan.type === 'move'
            ? `${PIECE_DEFS[plan.move.dropType || this.state.pieces.find((p) => p.uid === plan.move.pieceUid)?.type]?.shortCode} → ${coordToAlgebraic(plan.move.toX, plan.move.toY, this.state.height)}`
            : plan.type.toUpperCase()
        })
      : t('planningDetailEmpty');
  }

  _renderFactionList() {
    const list = document.getElementById('faction-list');
    list.innerHTML = '';
    const active = this.getActiveFaction();
    const viewerId = this._getViewerFactionId();

    for (const f of this.state.factions) {
      const row = document.createElement('div');
      row.className = `faction-row ${active?.id === f.id && this.state.phase !== 'GAME_OVER' ? 'active-turn' : ''} ${f.eliminated ? 'eliminated' : ''}`;
      const inCheck = !f.eliminated && isFactionInCheck(this.state, f.id);
      const count = this.state.pieces.filter((p) => p.owner === f.id).length;
      const docName = t(`doctrines.${f.doctrine || 'balanced'}.name`);

      let tags = '';
      if (inCheck) tags += '<span class="tag-check">CHK</span>';
      if (viewerId !== null && hasActiveNAP(this.state, viewerId, f.id)) {
        tags += `<span class="badge badge-emerald">NAP</span>`;
      }
      if (f.vassalOf !== null) tags += `<span class="tag-vassal">VAS→${this.state.factions[f.vassalOf].short}</span>`;
      else if (f.eliminated) tags += '<span class="tag-check">OUT</span>';

      const clockHtml = this.state.timeControl && this.state.timeControl.id !== 'unlimited'
        ? `<span class="clock-pill ${active?.id === f.id && !f.eliminated ? 'clock-active' : ''} ${!f.eliminated && f.clockMs > 0 && f.clockMs < 10000 ? 'clock-low' : ''}" data-clock-fid="${f.id}">${this._formatClock(f.clockMs)}</span>`
        : '';

      row.innerHTML = `
        <div class="faction-id">
          <span class="faction-swatch" style="background:${f.color}"></span>
          <span class="faction-name" title="${f.name} · ${docName}">${f.name}${f.isAI ? ' 🤖' : ''}</span>
        </div>
        <div class="faction-meta">
          ${tags}
          ${this.state.rules.threeCheck ? `<span>✓${f.checksDelivered}/3</span>` : ''}
          ${this.state.rules.logistics ? `<span>${f.sp}SP</span>` : `<span>${count}u</span>`}
          ${clockHtml}
        </div>
      `;
      list.appendChild(row);
    }
  }

  _renderOrdersBar() {
    const sec = document.getElementById('orders-section');
    const enabled = this.state.rules.logistics && (this.state.phase === 'PLAYING' || this.state.phase === 'PLANNING');
    sec.classList.toggle('hidden', !this.state.rules.logistics);
    if (!this.state.rules.logistics) return;

    const faction = this.getActiveFaction();
    document.querySelectorAll('.order-btn').forEach((btn) => {
      const orderId = btn.dataset.order;
      const cost = faction ? getOrderSpCost(this.state, faction.id, orderId) : 0;
      const costBadge = btn.querySelector('[data-order-cost]');
      if (costBadge) costBadge.textContent = orderId === 'forage' ? '+4 SP' : `${cost} SP`;

      const isHuman = this._canLocalControlFaction(faction) && enabled;
      const disabledByTerrain = orderId === 'plant_mine' && !this.state.rules.terrain;
      btn.disabled = !isHuman || disabledByTerrain || faction.sp < cost;
      btn.classList.toggle(
        'active',
        (orderId === 'regroup' && this.activeOrderMode === 'regroup_target') ||
        (orderId === 'plant_mine' && this.activeOrderMode === 'mine_target')
      );
    });
  }

  _renderPocket() {
    const sec = document.getElementById('pocket-section');
    const faction = this.getActiveFaction();
    const show = this.state.rules.crazyhouse && this._canLocalControlFaction(faction);
    sec.classList.toggle('hidden', !show);
    if (!show) return;

    const list = document.getElementById('pocket-list');
    list.innerHTML = '';
    const pocket = this.state.pockets[faction.id] || [];
    if (pocket.length === 0) {
      list.innerHTML = `<span class="small-note">${t('pocketEmpty')}</span>`;
      return;
    }

    const counts = new Map();
    for (const tId of pocket) counts.set(tId, (counts.get(tId) || 0) + 1);
    for (const [typeId, cnt] of counts.entries()) {
      const def = PIECE_DEFS[typeId];
      const chip = document.createElement('button');
      chip.className = `pocket-chip ${this.selectedPocketType === typeId ? 'active' : ''}`;
      chip.textContent = `${def.glyph} ${def.shortCode} ×${cnt}`;
      chip.addEventListener('click', () => {
        this.selectedPocketType = this.selectedPocketType === typeId ? null : typeId;
        this.selectedShopType = null;
        this.selectedUid = null;
        if (this.selectedPocketType) {
          const grid = buildOccupancyGrid(this.state.pieces, this.state.width, this.state.height);
          this.renderer.orderTargetHighlight = getCrazyhouseDropMoves(this.state, faction.id, grid)
            .filter((d) => d.dropType === typeId)
            .map((d) => ({ x: d.toX, y: d.toY }));
          if (window.innerWidth <= 768) this._setMobileDrawer(null);
        } else {
          this.renderer.orderTargetHighlight = [];
        }
        this._renderPocket();
      });
      list.appendChild(chip);
    }
  }

  _updateDraftHighlights() {
    const f = this.getActiveFaction();
    if (!f || !this.selectedShopType) {
      this.renderer.orderTargetHighlight = [];
      return;
    }
    this.renderer.orderTargetHighlight = getReinforcementSpawnTiles(
      this.state, f.id, this.selectedShopType, { isDraft: this.state.phase === 'DRAFT' }
    );
  }

  _renderShop() {
    const sec = document.getElementById('shop-section');
    const isDraft = this.state.phase === 'DRAFT';
    const show = this.state.rules.logistics || isDraft;
    sec.classList.toggle('hidden', !show);
    if (!show) return;

    const faction = this.getActiveFaction();
    document.getElementById('shop-title').textContent = isDraft ? t('draftTitle') : t('shopTitle');
    document.getElementById('shop-sp-badge').textContent = `${faction ? faction.sp : 0} SP`;
    document.getElementById('draft-controls').classList.toggle('hidden', !isDraft || !this._canLocalControlFaction(faction));

    const list = document.getElementById('shop-list');
    list.innerHTML = '';

    for (const def of RECRUITABLE_PIECES) {
      const btn = document.createElement('button');
      const cost = faction && !isDraft ? getRecruitSpCost(this.state, faction.id, def.id) : def.recruitCost;
      const canBuy = this._canLocalControlFaction(faction) && faction.sp >= cost;
      const pName = getPieceText(def.id).name;
      btn.className = `shop-card ${this.selectedShopType === def.id ? 'selected' : ''}`;
      btn.disabled = !canBuy;
      btn.innerHTML = `
        <div class="shop-card-top">
          <span>${def.shortCode}</span>
          <span style="color:var(--accent-emerald)">${cost} SP</span>
        </div>
        <div class="shop-card-name" title="${pName}">${pName}</div>
      `;
      btn.addEventListener('click', () => {
        this.selectedShopType = this.selectedShopType === def.id ? null : def.id;
        this.selectedPocketType = null;
        this.selectedUid = null;
        this.renderer.legalMovesForSelected = [];
        this._updateDraftHighlights();
        if (this.selectedShopType && window.innerWidth <= 768) this._setMobileDrawer(null);
        this._renderShop();
      });
      list.appendChild(btn);
    }
  }

  _updateInspector() {
    const body = document.getElementById('inspector-body');
    const branchBadge = document.getElementById('inspector-branch');
    if (!this.state) return;

    let piece = null;
    let hoveredTile = null;
    if (this.hoveredCoords) {
      hoveredTile = this.state.tiles[this.hoveredCoords.y]?.[this.hoveredCoords.x] || null;
      piece = this.state.pieces.find((p) => p.x === this.hoveredCoords.x && p.y === this.hoveredCoords.y);
      if (
        piece &&
        this.state.rules.fogOfWar &&
        this.renderer.visibleSet &&
        !this.renderer.alliedViewerIds.has(piece.owner) &&
        !this.renderer.visibleSet.has(tileKey(piece.x, piece.y))
      ) {
        piece = null;
      }
    }
    if (!piece && this.selectedUid) {
      piece = this.state.pieces.find((p) => p.uid === this.selectedUid);
    }

    if (!piece) {
      branchBadge.textContent = t('inspectorIdle');
      const terrainNote = hoveredTile && this.state.rules.terrain && hoveredTile.terrain !== 'none'
        ? `<div class="vector-tag" style="margin-bottom:6px;">${t(`terrain${hoveredTile.terrain[0].toUpperCase()}${hoveredTile.terrain.slice(1)}`)}</div>`
        : '';
      const fogNote = hoveredTile && this.state.rules.fogOfWar && this.renderer.visibleSet && !this.renderer.visibleSet.has(tileKey(hoveredTile.x, hoveredTile.y))
        ? `<div class="supply-pill supply-cut" style="margin-bottom:6px;">${t('fogHiddenMsg')}</div>`
        : '';
      body.innerHTML = `${fogNote}${terrainNote}<div class="inspector-empty">${t('inspectorEmpty')}</div>`;
      return;
    }

    // Disguise enemy Decoy King in Fog of War mode
    const disguised =
      this.state.rules.fogOfWar &&
      piece.type === 'decoy_king' &&
      !this.renderer.alliedViewerIds.has(piece.owner);

    const displayType = disguised ? 'king' : piece.type;
    const def = PIECE_DEFS[displayType];
    const pText = getPieceText(displayType);
    const faction = this.state.factions[piece.owner];
    branchBadge.textContent = def.branch.toUpperCase();

    const supNet = this.supplyCache.get(piece.owner);
    const supInfo = supNet?.suppliedPieces.get(piece.uid);
    const effectiveCost = this.state.rules.logistics
      ? getActionSpCost(this.state, { pieceUid: piece.uid, spExtra: 0 }, supNet)
      : 0;

    const tags = [];
    for (const s of def.vectors.slides) tags.push(`Slide: ${s.dirs}${s.minDist > 1 ? ` (≥${s.minDist})` : ''}`);
    for (const l of def.vectors.leaps) tags.push(`Leap: (${l.dx},${l.dy})`);
    for (const st of def.vectors.steps) tags.push(`Step: ${st.dirs} ×${st.dist}${!st.canCapture ? ' (No Cap)' : ''}`);
    for (const r of def.vectors.ranged) tags.push(`Ranged: ${r.dirs} ${r.minDist}–${r.maxDist + (displayType === 'catapult' && faction.doctrine === 'siege' ? 1 : 0)}`);
    if (piece.isRoyal || disguised) tags.push('ROYAL');
    if (piece.entrenched) tags.push('ENTRENCHED');
    if (piece.forcedMarch) tags.push('FORCED MARCH');

    const tile = this.state.tiles[piece.y]?.[piece.x];
    if (tile && this.state.rules.terrain && tile.terrain !== 'none') {
      tags.push(t(`terrain${tile.terrain[0].toUpperCase()}${tile.terrain.slice(1)}`));
    }

    let supplyHtml = '';
    if (this.state.rules.logistics && supInfo && this.renderer.alliedViewerIds.has(piece.owner)) {
      if (supInfo.supplied) {
        supplyHtml = `<div class="supply-pill supply-ok">${t('inspectorSupplied', {
          anchor: supInfo.anchorLabel,
          dist: supInfo.distance,
          unit: supInfo.distance === 1 ? t('tileUnit') : t('tilesUnit')
        })}</div>`;
      } else {
        const zealotExempt = faction.doctrine === 'zealot' && def.branch === 'infantry';
        supplyHtml = `<div class="supply-pill supply-cut">${zealotExempt ? t('inspectorCutoffZealot') : t('inspectorCutoff')}</div>`;
      }
    }

    body.innerHTML = `
      <div class="inspector-title">
        <h3 style="color:${faction.color}">${def.glyph} ${pText.name}</h3>
        <span class="badge">${coordToAlgebraic(piece.x, piece.y, this.state.height)}</span>
      </div>
      <div class="inspector-stats">
        <div class="stat-box">
          <div class="stat-label">${t('inspectorFaction')}</div>
          <div class="stat-value" style="color:${faction.color}">${faction.short} · ${t(`doctrines.${faction.doctrine || 'balanced'}.name`).split(' ')[0]}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">${t('inspectorSpCost')}</div>
          <div class="stat-value">${this.state.rules.logistics ? `${effectiveCost} SP (Base ${def.spMoveCost})` : t('inspectorFree')}</div>
        </div>
      </div>
      ${supplyHtml}
      <div class="vector-tags">
        ${tags.map((tag) => `<span class="vector-tag">${tag}</span>`).join('')}
      </div>
      <p class="inspector-desc">${pText.desc}</p>
    `;
  }

  _addLog(turn, factionName, text, clsInfo = null, plyIdx = null) {
    if (!this.state) return;
    const badgeStr = clsInfo?.badge ? ` [${clsInfo.badge}]` : '';
    this.state.history.push({ turn, faction: factionName, text: `${text}${badgeStr}`, ply: plyIdx });
    const log = document.getElementById('match-log');
    const div = document.createElement('div');
    div.className = plyIdx && plyIdx > 0 ? 'log-entry log-entry-clickable' : 'log-entry';
    if (plyIdx && plyIdx > 0) {
      div.dataset.ply = String(plyIdx);
      div.addEventListener('click', () => this._jumpToReplayPly(plyIdx));
    }
    const badgeHtml = clsInfo?.badge
      ? `<span class="log-badge log-badge-${clsInfo.cls}" title="${clsInfo.label}">${clsInfo.badge}</span>`
      : '';
    div.innerHTML = `<span class="log-turn">[T${turn} ${factionName}]</span> ${text}${badgeHtml}`;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__OMNICHESS = new OmniChessApp();
});
