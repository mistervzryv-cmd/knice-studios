/**
 * OmniChess: Grand Wargame — 60 FPS HiDPI HTML5 Canvas Renderer
 * Features:
 *   - Offscreen static board caching (supports up to 20×20 at 60 FPS)
 *   - Cached crisp SVG/Path2D tactical medallion piece sprites
 *   - Mouse-wheel cursor-centered zoom & right-click drag panning
 *   - Move dots, capture reticles, curved Bezier leap arcs, ranged crosshairs
 *   - Animated BFS supply line paths & encirclement alerts
 *   - Atomic blast shockwave & smooth piece movement tweening
 */

import { PIECE_DEFS } from './pieces.js';
import { tileKey } from './boards.js';

export class BoardRenderer {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;

    this.tileSize = 64;
    this.camera = { x: 0, y: 0, scale: 1 };
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.boardCache = null;
    this.boardCacheKey = '';
    this.cacheOffset = { x: -40, y: -40 };
    this.spriteCache = new Map();
    this.path2DCache = new Map();

    // Visual theme & overlays
    this.theme = 'abyss'; // 'abyss' | 'chesscom' | 'parchment'
    this.showThreats = false;
    this.threatSquares = new Set();
    this.visibleSet = null; // null | Set<"x,y">
    this.viewerFactionId = 0;
    this.alliedViewerIds = new Set([0]);

    // Interactive state
    this.state = null;
    this.selectedUid = null;
    this.legalMovesForSelected = [];
    this.premoveCandidateMoves = [];
    this.premoveHighlights = []; // [{ fromX, fromY, toX, toY }]
    this.hintMove = null; // { fromX, fromY, toX, toY }
    this.lastMoveBadge = null; // { x, y, badge, cls }
    this.hoverTile = null;
    this.selectedSupplyInfo = null; // { supplied, path, anchorType }
    this.supplyMap = null; // Map<uid, supplyResult>
    this.inCheckSquares = new Set();
    this.lastMove = null;
    this.orderTargetHighlight = []; // valid tiles for active tactical order or drop/reinforcement
    this.plannedArrow = null; // { fromX, fromY, toX, toY, color }
    this.userAnnotations = { highlights: new Map(), arrows: [] };
    this.rightDrag = null;
    this._longPressTimer = null;

    // Animations
    this.animations = new Map(); // pieceUid -> { fromX, fromY, toX, toY, start, duration, isLeap }
    this.blastEffect = null;

    // Input drag & multi-touch tracking
    this.flipped = false;
    this.mouseDrag = null;
    this.isPanning = false;
    this.spaceDown = false;
    this.panStart = { x: 0, y: 0, camX: 0, camY: 0 };
    this.dragMoved = false;
    this.touchState = {
      mode: 'none', // 'none' | 'single' | 'drag_piece' | 'pan_only' | 'pinch'
      startX: 0,
      startY: 0,
      lastX: 0,
      lastY: 0,
      wx: 0,
      wy: 0,
      startTime: 0,
      camX: 0,
      camY: 0,
      maxMove: 0,
      pinchDist: 0,
      pinchMidX: 0,
      pinchMidY: 0,
      dragInfo: null,
      dragSelectFired: false
    };
    if (this.canvas?.style) this.canvas.style.touchAction = 'none';

    this.animTime = 0;
    this._rafId = null;
    this._userMovedCamera = false;
    this._bindEvents();
    this.resize();
    if (typeof ResizeObserver !== 'undefined' && this.canvas?.parentElement) {
      this._resizeObserver = new ResizeObserver(() => {
        this.resize();
        if (this.state && !this._userMovedCamera) {
          this.fitBoard();
        }
      });
      this._resizeObserver.observe(this.canvas.parentElement);
    }
  }

  _bindEvents() {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    const getAnnotationColor = (e) => {
      if (e?.shiftKey) return '#ef4444';
      if (e?.altKey) return '#eab308';
      if (e?.ctrlKey || e?.metaKey) return '#3b82f6';
      return '#22c55e';
    };

    const toggleHighlight = (tile, color) => {
      const k = tileKey(tile.x, tile.y);
      if (this.userAnnotations.highlights.get(k) === color) {
        this.userAnnotations.highlights.delete(k);
      } else {
        this.userAnnotations.highlights.set(k, color);
      }
    };

    const toggleArrow = (fromTile, toTile, color) => {
      const idx = this.userAnnotations.arrows.findIndex(
        (a) => a.fromX === fromTile.x && a.fromY === fromTile.y && a.toX === toTile.x && a.toY === toTile.y
      );
      if (idx >= 0) {
        if (this.userAnnotations.arrows[idx].color === color) this.userAnnotations.arrows.splice(idx, 1);
        else this.userAnnotations.arrows[idx].color = color;
      } else {
        this.userAnnotations.arrows.push({ fromX: fromTile.x, fromY: fromTile.y, toX: toTile.x, toY: toTile.y, color });
      }
    };

    this._toggleHighlight = toggleHighlight;
    this._toggleArrow = toggleArrow;

    this.canvas.addEventListener('mousedown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const tile = this.screenToTile(e.clientX - rect.left, e.clientY - rect.top);

      if (e.button === 1 || (e.button === 0 && this.spaceDown) || (e.button === 2 && !tile)) {
        this.isPanning = true;
        this.dragMoved = false;
        this.panStart = {
          x: e.clientX,
          y: e.clientY,
          camX: this.camera.x,
          camY: this.camera.y
        };
        this.canvas.style.cursor = 'grabbing';
        e.preventDefault();
      } else if (e.button === 2 && tile) {
        this.rightDrag = {
          startTile: tile,
          curTile: tile,
          color: getAnnotationColor(e)
        };
        e.preventDefault();
      } else if (e.button === 0) {
        // Left-click clears user annotations & supports either click-select or drag-and-drop
        this.clearAnnotations();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const dragPiece = tile && this.callbacks.canDragTile ? this.callbacks.canDragTile(tile.x, tile.y) : null;
        if (dragPiece) {
          this.mouseDrag = {
            uid: dragPiece.uid,
            owner: dragPiece.owner,
            type: dragPiece.type,
            startX: e.clientX,
            startY: e.clientY,
            wx: (sx - this.camera.x) / this.camera.scale,
            wy: (sy - this.camera.y) / this.camera.scale,
            startTile: tile,
            active: false
          };
        }
        if (this.callbacks.onTileClick) {
          this.callbacks.onTileClick(tile ? tile.x : null, tile ? tile.y : null, e);
        }
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.isPanning) {
        const dx = e.clientX - this.panStart.x;
        const dy = e.clientY - this.panStart.y;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          this.dragMoved = true;
          this._userMovedCamera = true;
        }
        this.camera.x = this.panStart.camX + dx;
        this.camera.y = this.panStart.camY + dy;
        return;
      }
      const rect = this.canvas.getBoundingClientRect();
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;

      if (this.mouseDrag) {
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        if (!this.mouseDrag.active && Math.hypot(e.clientX - this.mouseDrag.startX, e.clientY - this.mouseDrag.startY) > 6) {
          this.mouseDrag.active = true;
        }
        this.mouseDrag.wx = (sx - this.camera.x) / this.camera.scale;
        this.mouseDrag.wy = (sy - this.camera.y) / this.camera.scale;
        this.canvas.style.cursor = this.mouseDrag.active ? 'grabbing' : 'crosshair';
      }

      if (this.rightDrag && inside) {
        const tile = this.screenToTile(e.clientX - rect.left, e.clientY - rect.top);
        if (tile) {
          this.rightDrag.curTile = tile;
          this.rightDrag.color = getAnnotationColor(e);
        }
      }

      if (inside) {
        const tile = this.screenToTile(e.clientX - rect.left, e.clientY - rect.top);
        const prev = this.hoverTile;
        const changed = (!prev && tile) || (prev && !tile) || (prev && tile && (prev.x !== tile.x || prev.y !== tile.y));
        if (changed) {
          this.hoverTile = tile;
          if (this.callbacks.onTileHover) {
            this.callbacks.onTileHover(tile ? tile.x : null, tile ? tile.y : null, e);
          }
        }
      } else if (this.hoverTile) {
        this.hoverTile = null;
        if (this.callbacks.onTileHover) this.callbacks.onTileHover(null, null, e);
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0 && this.mouseDrag) {
        const drag = this.mouseDrag;
        this.mouseDrag = null;
        this.canvas.style.cursor = this.spaceDown ? 'grab' : 'crosshair';
        if (drag.active) {
          const rect = this.canvas.getBoundingClientRect();
          const endTile = this.screenToTile(e.clientX - rect.left, e.clientY - rect.top);
          if (endTile && (endTile.x !== drag.startTile.x || endTile.y !== drag.startTile.y)) {
            if (this.callbacks.onTileDrop) {
              this.callbacks.onTileDrop(drag.startTile.x, drag.startTile.y, endTile.x, endTile.y, e);
            } else if (this.callbacks.onTileClick) {
              this.callbacks.onTileClick(endTile.x, endTile.y, e);
            }
          }
        }
      }
      if (e.button === 2 && this.rightDrag) {
        const rect = this.canvas.getBoundingClientRect();
        const endTile = this.screenToTile(e.clientX - rect.left, e.clientY - rect.top) || this.rightDrag.curTile;
        const startTile = this.rightDrag.startTile;
        const color = getAnnotationColor(e);
        this.rightDrag = null;
        if (startTile && endTile) {
          if (startTile.x === endTile.x && startTile.y === endTile.y) {
            const consumed = this.callbacks.onRightClickEmpty ? this.callbacks.onRightClickEmpty() : false;
            if (!consumed) toggleHighlight(startTile, color);
          } else {
            toggleArrow(startTile, endTile, color);
          }
        }
      }
      if (this.isPanning) {
        this.isPanning = false;
        this.canvas.style.cursor = this.spaceDown ? 'grab' : 'crosshair';
      }
    });

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const zoomFactor = e.deltaY < 0 ? 1.12 : 0.89;
      this.zoomAt(sx, sy, zoomFactor);
    }, { passive: false });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && document.activeElement === document.body) {
        this.spaceDown = true;
        if (!this.isPanning) this.canvas.style.cursor = 'grab';
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        if (!this.isPanning) this.canvas.style.cursor = 'crosshair';
      }
    });

    window.addEventListener('resize', () => this.resize());

    // Multi-touch gestures: Tap (<8px, <250ms), Single-finger Pan, Two-finger Pinch, Long-Press Annotate
    const getTouchPairMetrics = (t1, t2, rect) => {
      const x1 = t1.clientX - rect.left;
      const y1 = t1.clientY - rect.top;
      const x2 = t2.clientX - rect.left;
      const y2 = t2.clientY - rect.top;
      return {
        midX: (x1 + x2) * 0.5,
        midY: (y1 + y2) * 0.5,
        dist: Math.hypot(x2 - x1, y2 - y1)
      };
    };

    const clearLongPress = () => {
      if (this._longPressTimer) {
        clearTimeout(this._longPressTimer);
        this._longPressTimer = null;
      }
    };

    this.canvas.addEventListener('touchstart', (e) => {
      if (!e.touches) return;
      e.preventDefault();
      clearLongPress();
      const rect = this.canvas.getBoundingClientRect();
      if (e.touches.length === 1) {
        const t = e.touches[0];
        const sx = t.clientX - rect.left;
        const sy = t.clientY - rect.top;
        const tile = this.screenToTile(sx, sy);
        const dragInfo = tile && this.callbacks.canDragTile ? this.callbacks.canDragTile(tile.x, tile.y) : null;
        this.touchState = {
          mode: 'single',
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          lastY: t.clientY,
          wx: (sx - this.camera.x) / this.camera.scale,
          wy: (sy - this.camera.y) / this.camera.scale,
          startTime: performance.now(),
          camX: this.camera.x,
          camY: this.camera.y,
          maxMove: 0,
          pinchDist: 0,
          pinchMidX: 0,
          pinchMidY: 0,
          startTile: tile,
          curTile: tile,
          dragInfo,
          dragSelectFired: false
        };
        if (tile) {
          this._longPressTimer = setTimeout(() => {
            if (this.touchState.mode === 'single' && this.touchState.maxMove < 8) {
              this.touchState.mode = 'annotate';
              this.touchState.startTile = tile;
              this.touchState.curTile = tile;
            }
          }, 420);
        }
      } else if (e.touches.length >= 2) {
        const m = getTouchPairMetrics(e.touches[0], e.touches[1], rect);
        this.touchState.mode = 'pinch';
        this.touchState.dragInfo = null;
        this.touchState.pinchDist = m.dist;
        this.touchState.pinchMidX = m.midX;
        this.touchState.pinchMidY = m.midY;
      }
    }, { passive: false });

    this.canvas.addEventListener('touchmove', (e) => {
      if (!e.touches) return;
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const ts = this.touchState;
      if (ts.mode === 'annotate' && e.touches.length === 1) {
        const t = e.touches[0];
        const tile = this.screenToTile(t.clientX - rect.left, t.clientY - rect.top);
        if (tile) ts.curTile = tile;
        return;
      }
      if (ts.mode === 'drag_piece' && e.touches.length === 1) {
        const t = e.touches[0];
        ts.lastX = t.clientX;
        ts.lastY = t.clientY;
        ts.wx = (t.clientX - rect.left - this.camera.x) / this.camera.scale;
        ts.wy = (t.clientY - rect.top - this.camera.y) / this.camera.scale;
        const hover = this.screenToTile(t.clientX - rect.left, t.clientY - rect.top);
        this.hoverTile = hover;
        return;
      }
      if ((ts.mode === 'single' || ts.mode === 'pan_only') && e.touches.length === 1) {
        const t = e.touches[0];
        ts.lastX = t.clientX;
        ts.lastY = t.clientY;
        const dx = t.clientX - ts.startX;
        const dy = t.clientY - ts.startY;
        const dist = Math.hypot(dx, dy);
        if (dist > ts.maxMove) ts.maxMove = dist;
        if (ts.maxMove >= 8) clearLongPress();
        if (ts.mode === 'single' && ts.dragInfo && ts.startTile && ts.maxMove >= 6) {
          ts.mode = 'drag_piece';
          if (!ts.dragSelectFired && this.callbacks.onTileClick) {
            ts.dragSelectFired = true;
            this.callbacks.onTileClick(ts.startTile.x, ts.startTile.y, e);
          }
          ts.wx = (t.clientX - rect.left - this.camera.x) / this.camera.scale;
          ts.wy = (t.clientY - rect.top - this.camera.y) / this.camera.scale;
          return;
        }
        if (ts.mode === 'pan_only' || ts.maxMove >= 4) {
          this.camera.x = ts.camX + dx;
          this.camera.y = ts.camY + dy;
        }
      } else if (e.touches.length >= 2) {
        clearLongPress();
        ts.dragInfo = null;
        const m = getTouchPairMetrics(e.touches[0], e.touches[1], rect);
        if (ts.mode !== 'pinch') {
          ts.mode = 'pinch';
          ts.pinchDist = m.dist;
          ts.pinchMidX = m.midX;
          ts.pinchMidY = m.midY;
          return;
        }
        this.camera.x += m.midX - ts.pinchMidX;
        this.camera.y += m.midY - ts.pinchMidY;
        if (ts.pinchDist > 4 && m.dist > 4) {
          const scaleRatio = m.dist / ts.pinchDist;
          this.zoomAt(m.midX, m.midY, scaleRatio);
        }
        ts.pinchDist = m.dist;
        ts.pinchMidX = m.midX;
        ts.pinchMidY = m.midY;
      }
    }, { passive: false });

    const handleTouchEnd = (e) => {
      if (!e.touches) return;
      e.preventDefault();
      clearLongPress();
      const ts = this.touchState;
      if (ts.mode === 'drag_piece' && e.touches.length === 0) {
        const rect = this.canvas.getBoundingClientRect();
        const endTile = this.screenToTile(ts.lastX - rect.left, ts.lastY - rect.top);
        if (endTile && ts.startTile && (endTile.x !== ts.startTile.x || endTile.y !== ts.startTile.y)) {
          if (this.callbacks.onTileDrop) {
            this.callbacks.onTileDrop(ts.startTile.x, ts.startTile.y, endTile.x, endTile.y, e);
          } else if (this.callbacks.onTileClick) {
            this.callbacks.onTileClick(endTile.x, endTile.y, e);
          }
        }
        ts.mode = 'none';
        ts.dragInfo = null;
        return;
      }
      if (ts.mode === 'annotate' && e.touches.length === 0) {
        if (ts.startTile && ts.curTile) {
          if (ts.startTile.x === ts.curTile.x && ts.startTile.y === ts.curTile.y) {
            toggleHighlight(ts.startTile, '#22c55e');
          } else {
            toggleArrow(ts.startTile, ts.curTile, '#22c55e');
          }
        }
        ts.mode = 'none';
        return;
      }
      if (ts.mode === 'pinch') {
        if (e.touches.length === 1) {
          const rem = e.touches[0];
          ts.mode = 'pan_only';
          ts.startX = rem.clientX;
          ts.startY = rem.clientY;
          ts.camX = this.camera.x;
          ts.camY = this.camera.y;
          ts.maxMove = 999;
        } else if (e.touches.length === 0) {
          ts.mode = 'none';
        }
        return;
      }

      if (ts.mode === 'single' && e.touches.length === 0) {
        const elapsed = performance.now() - ts.startTime;
        if (ts.maxMove < 8 && elapsed < 250) {
          this.camera.x = ts.camX;
          this.camera.y = ts.camY;
          this.clearAnnotations();
          const rect = this.canvas.getBoundingClientRect();
          const tile = this.screenToTile(ts.startX - rect.left, ts.startY - rect.top);
          this.hoverTile = tile;
          if (this.callbacks.onTileHover) {
            this.callbacks.onTileHover(tile ? tile.x : null, tile ? tile.y : null, e);
          }
          if (this.callbacks.onTileClick) {
            this.callbacks.onTileClick(tile ? tile.x : null, tile ? tile.y : null, e);
          }
        }
        ts.mode = 'none';
      } else if (e.touches.length === 0) {
        ts.mode = 'none';
      }
    };

    this.canvas.addEventListener('touchend', handleTouchEnd, { passive: false });
    this.canvas.addEventListener('touchcancel', handleTouchEnd, { passive: false });
  }

  clearAnnotations() {
    this.userAnnotations.highlights.clear();
    this.userAnnotations.arrows = [];
    this.rightDrag = null;
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(200, parent.clientWidth);
    const h = Math.max(200, parent.clientHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.viewWidth = w;
    this.viewHeight = h;
    if (this.state && !this._hasFittedOnce) {
      this.fitBoard();
      this._hasFittedOnce = true;
    }
  }

  _getBoardBounds() {
    if (!this.state) return { minX: 0, minY: 0, maxX: 512, maxY: 512 };
    const ts = this.tileSize;
    if (!this.state.hasCustomGeometry) {
      return { minX: 0, minY: 0, maxX: this.state.width * ts, maxY: this.state.height * ts };
    }
    if (this.state.circularMeta) {
      const r = this.state.circularMeta.outerR + 30;
      return { minX: -r, minY: -r, maxX: r, maxY: r };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let y = 0; y < this.state.height; y++) {
      for (let x = 0; x < this.state.width; x++) {
        const t = this.state.tiles[y][x];
        if (!t.active || !t.poly) continue;
        for (const p of t.poly) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }
    }
    if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 512, maxY: 512 };
    return { minX: minX - 24, minY: minY - 24, maxX: maxX + 24, maxY: maxY + 24 };
  }

  _isFlippedView() {
    return Boolean(
      this.flipped &&
      this.state &&
      !this.state.hasCustomGeometry &&
      (this.state.factions?.length ?? 2) <= 2
    );
  }

  _toVisualXY(x, y) {
    if (!this._isFlippedView()) return { vx: x, vy: y };
    return {
      vx: this.state.width - 1 - x,
      vy: this.state.height - 1 - y
    };
  }

  setFlipped(flag) {
    this.flipped = Boolean(flag);
    this.invalidateBoardCache();
  }

  _getTileCenter(x, y) {
    const ts = this.tileSize;
    const t = this.state?.tiles?.[y]?.[x];
    if (t && t.cx !== undefined && t.cy !== undefined) return { x: t.cx, y: t.cy };
    const { vx, vy } = this._toVisualXY(x, y);
    return { x: (vx + 0.5) * ts, y: (vy + 0.5) * ts };
  }

  _getTileRadius(x, y) {
    const ts = this.tileSize;
    const t = this.state?.tiles?.[y]?.[x];
    if (t && t.pieceRadius !== undefined) return t.pieceRadius;
    return ts * 0.45;
  }

  _getTilePoly(x, y) {
    const ts = this.tileSize;
    const t = this.state?.tiles?.[y]?.[x];
    if (t?.poly) return t.poly;
    const { vx, vy } = this._toVisualXY(x, y);
    return [
      { x: vx * ts, y: vy * ts },
      { x: (vx + 1) * ts, y: vy * ts },
      { x: (vx + 1) * ts, y: (vy + 1) * ts },
      { x: vx * ts, y: (vy + 1) * ts }
    ];
  }

  _traceTilePath(ctx, tile, x, y) {
    if (tile?.polar) {
      const p = tile.polar;
      ctx.beginPath();
      ctx.arc(p.cx, p.cy, p.outerR, p.aStart, p.aEnd, false);
      ctx.arc(p.cx, p.cy, p.innerR, p.aEnd, p.aStart, true);
      ctx.closePath();
      return;
    }
    const poly = tile?.poly || this._getTilePoly(x, y);
    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
    ctx.closePath();
  }

  _drawTileOverlay(ctx, x, y, fillStyle = null, strokeStyle = null, lineWidth = 2) {
    const tile = this.state?.tiles?.[y]?.[x];
    if (!tile || !tile.active) return;
    this._traceTilePath(ctx, tile, x, y);
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  _pointInPoly(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x;
      const yi = poly[i].y;
      const xj = poly[j].x;
      const yj = poly[j].y;
      const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  fitBoard() {
    if (!this.state) return;
    this._userMovedCamera = false;
    const b = this._getBoardBounds();
    const bw = Math.max(120, b.maxX - b.minX);
    const bh = Math.max(120, b.maxY - b.minY);
    const pad = 44;
    const scaleX = (this.viewWidth - pad) / bw;
    const scaleY = (this.viewHeight - pad) / bh;
    const scale = Math.max(0.16, Math.min(1.4, Math.min(scaleX, scaleY)));
    this.camera.scale = scale;
    this.camera.x = (this.viewWidth - bw * scale) * 0.5 - b.minX * scale;
    this.camera.y = (this.viewHeight - bh * scale) * 0.5 - b.minY * scale;
  }

  zoomAt(sx, sy, factor) {
    this._userMovedCamera = true;
    const oldScale = this.camera.scale;
    const newScale = Math.max(0.16, Math.min(3.2, oldScale * factor));
    const ratio = newScale / oldScale;
    this.camera.x = sx - (sx - this.camera.x) * ratio;
    this.camera.y = sy - (sy - this.camera.y) * ratio;
    this.camera.scale = newScale;
  }

  screenToTile(sx, sy) {
    if (!this.state) return null;
    const wx = (sx - this.camera.x) / this.camera.scale;
    const wy = (sy - this.camera.y) / this.camera.scale;

    if (!this.state.hasCustomGeometry) {
      const tx = Math.floor(wx / this.tileSize);
      const ty = Math.floor(wy / this.tileSize);
      if (tx < 0 || ty < 0 || tx >= this.state.width || ty >= this.state.height) return null;
      const lx = this._isFlippedView() ? this.state.width - 1 - tx : tx;
      const ly = this._isFlippedView() ? this.state.height - 1 - ty : ty;
      if (!this.state.tiles[ly]?.[lx]?.active) return null;
      return { x: lx, y: ly };
    }

    if (this.state.topology === 'circular' && this.state.circularMeta) {
      const cm = this.state.circularMeta;
      const r = Math.hypot(wx, wy);
      if (r < cm.hubR || r > cm.outerR) return null;
      const ty = Math.max(0, Math.min(this.state.height - 1, Math.floor((cm.outerR - r) / cm.dr)));
      const ang = Math.atan2(wy, wx);
      const rel = ((ang - cm.thetaStart) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const tx = Math.floor(rel / cm.dTheta) % this.state.width;
      if (this.state.tiles[ty]?.[tx]?.active) return { x: tx, y: ty };
      return null;
    }

    for (let y = 0; y < this.state.height; y++) {
      for (let x = 0; x < this.state.width; x++) {
        const t = this.state.tiles[y][x];
        if (!t.active || !t.poly) continue;
        if (this._pointInPoly(wx, wy, t.poly)) {
          return { x, y };
        }
      }
    }
    return null;
  }

  setState(state, { refit = false } = {}) {
    this.state = state;
    this.invalidateBoardCache();
    this.spriteCache.clear();
    if (refit) {
      this.resize();
      this.fitBoard();
    }
  }

  setTheme(theme) {
    if (this.theme === theme) return;
    this.theme = theme;
    this.invalidateBoardCache();
    this.spriteCache.clear();
  }

  invalidateBoardCache() {
    this.boardCache = null;
    this.boardCacheKey = '';
  }

  animatePieceMove(pieceUid, fromX, fromY, toX, toY, isLeap = false) {
    this.animations.set(pieceUid, {
      fromX,
      fromY,
      toX,
      toY,
      start: performance.now(),
      duration: isLeap ? 210 : 150,
      isLeap
    });
  }

  triggerBlast(x, y) {
    this.blastEffect = { x, y, start: performance.now(), duration: 520 };
  }

  start() {
    if (this._rafId) return;
    const tick = (now) => {
      this.animTime = now;
      this.render(now);
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  stop() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _getThemePalette() {
    if (this.theme === 'chesscom') {
      return {
        bg: '#262421',
        frame: '#1d1b18',
        light: '#ebecd0',
        dark: '#739552',
        hairline: 'rgba(0,0,0,0.06)',
        lastFrom: 'rgba(245, 246, 130, 0.55)',
        lastTo: 'rgba(245, 246, 130, 0.72)',
        insideCoords: true
      };
    }
    if (this.theme === 'parchment') {
      return {
        bg: '#211811',
        frame: '#17100b',
        light: '#e7dcc6',
        dark: '#bfa988',
        hairline: 'rgba(78, 53, 30, 0.28)',
        lastFrom: 'rgba(217, 119, 6, 0.26)',
        lastTo: 'rgba(217, 119, 6, 0.40)',
        insideCoords: false,
        coordColor: '#d6c3a5'
      };
    }
    return {
      bg: '#070b12',
      frame: '#090d16',
      light: '#1e293b',
      dark: '#111827',
      hairline: 'rgba(148, 163, 184, 0.14)',
      lastFrom: 'rgba(250, 204, 21, 0.14)',
      lastTo: 'rgba(250, 204, 21, 0.22)',
      insideCoords: false,
      coordColor: 'rgba(148, 163, 184, 0.65)'
    };
  }

  _ensureBoardCache() {
    if (!this.state) return;
    const flippedTag = this._isFlippedView() ? 1 : 0;
    const key = `${this.theme}_${this.state.boardId}_${this.state.width}x${this.state.height}_${Boolean(this.state.rules.citadels)}_${Boolean(this.state.rules.kingOfTheHill)}_${Boolean(this.state.rules.terrain)}_${flippedTag}`;
    if (this.boardCache && this.boardCacheKey === key) return;

    const pal = this._getThemePalette();
    const ts = this.tileSize;
    const b = this._getBoardBounds();
    const pad = 36;
    this.cacheOffset = { x: b.minX - pad, y: b.minY - pad };

    const c = document.createElement('canvas');
    c.width = Math.max(200, Math.ceil(b.maxX - b.minX + pad * 2));
    c.height = Math.max(200, Math.ceil(b.maxY - b.minY + pad * 2));
    const bctx = c.getContext('2d');
    bctx.translate(-this.cacheOffset.x, -this.cacheOffset.y);

    const { tiles, width, height, factions, rules, hasCustomGeometry, circularMeta } = this.state;

    // Pass 1: Outer shadow silhouette for active board
    if (circularMeta) {
      const rimOut = circularMeta.outerR + 24;
      bctx.save();
      bctx.fillStyle = this.theme === 'abyss' ? '#172033' : '#b91c1c';
      bctx.beginPath();
      bctx.arc(0, 0, rimOut + 3, 0, Math.PI * 2);
      bctx.fill();
      bctx.strokeStyle = this.theme === 'abyss' ? '#334155' : '#fef3c7';
      bctx.lineWidth = 2;
      bctx.stroke();

      // Faction home sector arcs & directional flow chevrons around the perimeter bezel
      const sectorStep = (Math.PI * 2) / circularMeta.sectorCount;
      for (let s = 0; s < circularMeta.sectorCount; s++) {
        const a0 = circularMeta.thetaStart + s * 8 * circularMeta.dTheta;
        const a1 = a0 + 8 * circularMeta.dTheta;
        const fac = factions[s];
        if (fac) {
          bctx.strokeStyle = fac.rim;
          bctx.lineWidth = 5;
          bctx.beginPath();
          bctx.arc(0, 0, circularMeta.outerR + 4, a0 + 0.015, a1 - 0.015);
          bctx.stroke();
        }
        // Directional flow arrow on outer bezel near sector junction
        const tickA = a0;
        const tx = Math.cos(tickA) * (circularMeta.outerR + 13);
        const ty = Math.sin(tickA) * (circularMeta.outerR + 13);
        bctx.save();
        bctx.translate(tx, ty);
        bctx.rotate(tickA + Math.PI / 2);
        bctx.fillStyle = '#fef08a';
        bctx.font = 'bold 12px sans-serif';
        bctx.textAlign = 'center';
        bctx.textBaseline = 'middle';
        bctx.fillText(s % 2 === 0 ? '→' : '←', 0, 0);
        bctx.restore();
      }
      bctx.restore();
    } else if (hasCustomGeometry) {
      bctx.save();
      bctx.lineJoin = 'round';
      bctx.strokeStyle = pal.frame;
      bctx.fillStyle = pal.frame;
      bctx.lineWidth = 10;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const t = tiles[y][x];
          if (!t.active) continue;
          this._traceTilePath(bctx, t, x, y);
          bctx.stroke();
        }
      }
      bctx.restore();
    } else {
      bctx.fillStyle = pal.frame;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!tiles[y][x].active) continue;
          const { vx, vy } = this._toVisualXY(x, y);
          bctx.fillRect(vx * ts - 2, vy * ts - 2, ts + 4, ts + 4);
        }
      }
    }

    // Pass 2: Active tiles & tactical terrain
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const t = tiles[y][x];
        if (!t.active) continue;
        const isLight = t.isLight !== undefined ? t.isLight : (x + y) % 2 === 0;
        const center = this._getTileCenter(x, y);
        const radius = this._getTileRadius(x, y);

        this._traceTilePath(bctx, t, x, y);
        bctx.fillStyle = isLight ? pal.light : pal.dark;
        bctx.fill();

        // Subtle home zone territory tint (lighter on Chess.com theme to keep classic look crisp)
        if (t.zoneOwner !== null && factions[t.zoneOwner] && this.theme !== 'chesscom') {
          this._traceTilePath(bctx, t, x, y);
          bctx.fillStyle = factions[t.zoneOwner].rim + '1a';
          bctx.fill();
        }

        // Tactical Terrain rendering
        if (rules.terrain && t.terrain && t.terrain !== 'none') {
          bctx.save();
          this._traceTilePath(bctx, t, x, y);
          bctx.clip();
          this._drawTerrainTile(bctx, t.terrain, center.x - radius, center.y - radius, radius * 2);
          bctx.restore();
        }

        // Hill peak styling
        if (t.type === 'hill') {
          bctx.save();
          this._traceTilePath(bctx, t, x, y);
          const grad = bctx.createRadialGradient(center.x, center.y, 2, center.x, center.y, radius * 1.1);
          grad.addColorStop(0, 'rgba(245, 158, 11, 0.36)');
          grad.addColorStop(1, 'rgba(245, 158, 11, 0.08)');
          bctx.fillStyle = grad;
          bctx.fill();
          bctx.strokeStyle = '#f59e0b';
          bctx.lineWidth = 1.6;
          bctx.stroke();
          bctx.fillStyle = 'rgba(217, 119, 6, 0.8)';
          bctx.font = `bold ${Math.max(10, Math.round(radius * 0.55))}px sans-serif`;
          bctx.textAlign = 'center';
          bctx.textBaseline = 'middle';
          bctx.fillText('▲', center.x, center.y);
          bctx.restore();
        }

        // Citadel bastion styling
        if (t.type === 'citadel' && !hasCustomGeometry) {
          const { vx, vy } = this._toVisualXY(x, y);
          const px = vx * ts;
          const py = vy * ts;
          const owner = t.citadelOwner !== null ? factions[t.citadelOwner] : null;
          const col = owner ? owner.rim : '#eab308';
          bctx.fillStyle = col + '28';
          bctx.fillRect(px, py, ts, ts);
          bctx.strokeStyle = col;
          bctx.lineWidth = 2.5;
          bctx.strokeRect(px + 2.5, py + 2.5, ts - 5, ts - 5);
          bctx.fillStyle = col;
          const m = 7;
          bctx.fillRect(px + 2, py + 2, m, 3);
          bctx.fillRect(px + ts - 2 - m, py + 2, m, 3);
          bctx.fillRect(px + 2, py + ts - 5, m, 3);
          bctx.fillRect(px + ts - 2 - m, py + ts - 5, m, 3);
          bctx.font = 'bold 10px monospace';
          bctx.textAlign = 'center';
          bctx.textBaseline = 'bottom';
          bctx.fillStyle = col + 'dd';
          bctx.fillText('CITADEL', px + ts / 2, py + ts - 4);
        }

        // Tile hairline
        this._traceTilePath(bctx, t, x, y);
        bctx.strokeStyle = pal.hairline;
        bctx.lineWidth = hasCustomGeometry ? 1.1 : 1;
        bctx.stroke();
      }
    }

    // Pass 2aa: Decorative Multi-Colored Central Wheel Hub on Polar Circular Boards
    if (circularMeta) {
      const { hubR, files, dTheta, thetaStart } = circularMeta;
      const wheelPalette = this.theme === 'abyss'
        ? ['#7f1d1d', '#92400e', '#14532d', '#1e3a8a', '#7c2d12', '#581c87']
        : ['#dc2626', '#facc15', '#15803d', '#1d4ed8', '#ea580c', '#9333ea'];
      bctx.save();
      for (let i = 0; i < files; i++) {
        const a0 = thetaStart + i * dTheta;
        const a1 = a0 + dTheta;
        bctx.fillStyle = wheelPalette[i % wheelPalette.length];
        bctx.beginPath();
        bctx.moveTo(0, 0);
        bctx.arc(0, 0, hubR, a0, a1);
        bctx.closePath();
        bctx.fill();
      }
      bctx.strokeStyle = this.theme === 'abyss' ? '#38bdf8' : '#991b1b';
      bctx.lineWidth = 3;
      bctx.beginPath();
      bctx.arc(0, 0, hubR, 0, Math.PI * 2);
      bctx.stroke();
      bctx.restore();
    }

    // Pass 2b: Special board decorations (Xiangqi river & 3×3 Palaces, Shogi Hoshi dots)
    if (this.state.boardId === 'xiangqi_9x10') {
      // River strip between rank 5 (y=4) and rank 6 (y=5)
      bctx.save();
      bctx.fillStyle = 'rgba(14, 165, 233, 0.18)';
      bctx.fillRect(0, 4.82 * ts, width * ts, ts * 0.36);
      bctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      bctx.lineWidth = 2;
      bctx.beginPath();
      bctx.moveTo(0, 5 * ts);
      bctx.lineTo(width * ts, 5 * ts);
      bctx.stroke();

      // 3x3 Palace X crosshairs
      bctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
      bctx.lineWidth = 1.8;
      for (const py of [0, 7]) {
        bctx.strokeRect(3 * ts + 2, py * ts + 2, 3 * ts - 4, 3 * ts - 4);
        bctx.beginPath();
        bctx.moveTo(3 * ts, py * ts);
        bctx.lineTo(6 * ts, (py + 3) * ts);
        bctx.moveTo(6 * ts, py * ts);
        bctx.lineTo(3 * ts, (py + 3) * ts);
        bctx.stroke();
      }
      bctx.restore();
    } else if (this.state.boardId === 'shogi_9x9') {
      bctx.save();
      bctx.fillStyle = pal.coordColor || 'rgba(250, 204, 21, 0.65)';
      for (const [hx, hy] of [[3, 3], [6, 3], [3, 6], [6, 6]]) {
        bctx.beginPath();
        bctx.arc(hx * ts, hy * ts, 4, 0, Math.PI * 2);
        bctx.fill();
      }
      bctx.restore();
    }

    // Pass 3: Coordinate labels
    if (hasCustomGeometry) {
      bctx.save();
      bctx.font = 'bold 10px monospace';
      bctx.textAlign = 'center';
      bctx.textBaseline = 'middle';
      if (circularMeta) {
        bctx.fillStyle = '#fef3c7';
        for (let s = 0; s < circularMeta.sectorCount; s++) {
          const midA = circularMeta.thetaStart + (s * 8 + 4) * circularMeta.dTheta;
          const lr = circularMeta.outerR + 14;
          bctx.fillText(`P${s + 1}`, Math.cos(midA) * lr, Math.sin(midA) * lr);
        }
      } else {
        bctx.fillStyle = pal.coordColor || '#cbd5e1';
        for (let s = 0; s < factions.length; s++) {
          for (let f = 0; f < 8; f++) {
            const x = s * 8 + f;
            const c = this._getTileCenter(x, 0);
            const len = Math.hypot(c.x, c.y) || 1;
            const labelDist = 34;
            bctx.fillText(String.fromCharCode(65 + (f % 8)), c.x + (c.x / len) * labelDist, c.y + (c.y / len) * labelDist);
          }
        }
      }
      bctx.restore();
    } else if (pal.insideCoords) {
      bctx.font = 'bold 11px "Inter", system-ui, sans-serif';
      for (let vx = 0; vx < width; vx++) {
        const lx = this._isFlippedView() ? width - 1 - vx : vx;
        for (let vy = height - 1; vy >= 0; vy--) {
          const ly = this._isFlippedView() ? height - 1 - vy : vy;
          if (tiles[ly][lx].active) {
            const isLight = (lx + ly) % 2 === 0;
            bctx.fillStyle = isLight ? pal.dark : pal.light;
            bctx.textAlign = 'right';
            bctx.textBaseline = 'bottom';
            bctx.fillText(String.fromCharCode(97 + lx), (vx + 1) * ts - 4, (vy + 1) * ts - 3);
            break;
          }
        }
      }
      for (let vy = 0; vy < height; vy++) {
        const ly = this._isFlippedView() ? height - 1 - vy : vy;
        for (let vx = 0; vx < width; vx++) {
          const lx = this._isFlippedView() ? width - 1 - vx : vx;
          if (tiles[ly][lx].active) {
            const isLight = (lx + ly) % 2 === 0;
            bctx.fillStyle = isLight ? pal.dark : pal.light;
            bctx.textAlign = 'left';
            bctx.textBaseline = 'top';
            bctx.fillText(String(height - ly), vx * ts + 4, vy * ts + 4);
            break;
          }
        }
      }
    } else {
      bctx.fillStyle = pal.coordColor;
      bctx.font = '600 10px monospace';
      for (let vx = 0; vx < width; vx++) {
        const lx = this._isFlippedView() ? width - 1 - vx : vx;
        for (let vy = height - 1; vy >= 0; vy--) {
          const ly = this._isFlippedView() ? height - 1 - vy : vy;
          if (tiles[ly][lx].active) {
            bctx.textAlign = 'center';
            bctx.textBaseline = 'top';
            bctx.fillText(String.fromCharCode(65 + lx), vx * ts + ts / 2, (vy + 1) * ts + 4);
            break;
          }
        }
      }
      for (let vy = 0; vy < height; vy++) {
        const ly = this._isFlippedView() ? height - 1 - vy : vy;
        for (let vx = 0; vx < width; vx++) {
          const lx = this._isFlippedView() ? width - 1 - vx : vx;
          if (tiles[ly][lx].active) {
            bctx.textAlign = 'right';
            bctx.textBaseline = 'middle';
            bctx.fillText(String(height - ly), vx * ts - 5, vy * ts + ts / 2);
            break;
          }
        }
      }
    }

    this.boardCache = c;
    this.boardCacheKey = key;
  }

  _drawTerrainTile(ctx, terrain, px, py, ts) {
    ctx.save();
    if (terrain === 'forest') {
      ctx.fillStyle = 'rgba(21, 128, 61, 0.36)';
      ctx.fillRect(px, py, ts, ts);
      ctx.fillStyle = '#15803d';
      ctx.strokeStyle = '#14532d';
      ctx.lineWidth = 1.5;
      for (const [ox, oy, r] of [[0.32, 0.62, 11], [0.68, 0.62, 11], [0.5, 0.36, 13]]) {
        ctx.beginPath();
        ctx.arc(px + ts * ox, py + ts * oy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (terrain === 'mountain') {
      ctx.fillStyle = 'rgba(51, 65, 85, 0.72)';
      ctx.fillRect(px, py, ts, ts);
      ctx.fillStyle = '#475569';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px + 8, py + ts - 10);
      ctx.lineTo(px + ts * 0.42, py + 12);
      ctx.lineTo(px + ts * 0.62, py + 30);
      ctx.lineTo(px + ts * 0.74, py + 18);
      ctx.lineTo(px + ts - 8, py + ts - 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Snow cap
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.42, py + 12);
      ctx.lineTo(px + ts * 0.33, py + 24);
      ctx.lineTo(px + ts * 0.51, py + 24);
      ctx.closePath();
      ctx.fill();
    } else if (terrain === 'river') {
      ctx.fillStyle = 'rgba(2, 132, 199, 0.58)';
      ctx.fillRect(px, py, ts, ts);
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.6)';
      ctx.lineWidth = 1.6;
      for (const ry of [0.34, 0.66]) {
        ctx.beginPath();
        ctx.moveTo(px + 8, py + ts * ry);
        ctx.quadraticCurveTo(px + ts * 0.35, py + ts * ry - 5, px + ts * 0.5, py + ts * ry);
        ctx.quadraticCurveTo(px + ts * 0.68, py + ts * ry + 5, px + ts - 8, py + ts * ry);
        ctx.stroke();
      }
    } else if (terrain === 'ford') {
      ctx.fillStyle = 'rgba(2, 132, 199, 0.36)';
      ctx.fillRect(px, py, ts, ts);
      ctx.fillStyle = '#92400e';
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 4; i++) {
        const yOff = py + 11 + i * 11;
        ctx.fillRect(px + 10, yOff, ts - 20, 7);
        ctx.strokeRect(px + 10, yOff, ts - 20, 7);
      }
    }
    ctx.restore();
  }

  _getPieceSprite(piece, faction, disguisedAsKing = false) {
    const renderType = disguisedAsKing ? 'king' : piece.type;
    const isRoyal = disguisedAsKing ? true : piece.isRoyal;
    const key = `${this.theme}_${renderType}_${faction.id}_${isRoyal ? 1 : 0}_${piece.vassalOrigin ?? -1}_${this.state?.factions?.length || 2}`;
    if (this.spriteCache.has(key)) return this.spriteCache.get(key);

    const size = 128;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const sctx = c.getContext('2d');
    const def = PIECE_DEFS[renderType];

    // Chess.com Classic Staunton rendering (pure white/black in 2P; clean faction-trimmed silhouettes in 3-8P)
    if (this.theme === 'chesscom') {
      const playerCount = this.state?.factions?.length || 2;
      const is2P = playerCount <= 2;

      // Subtle base ring for 3-8P or Vassal origin
      if (!is2P) {
        sctx.fillStyle = 'rgba(0,0,0,0.22)';
        sctx.beginPath();
        sctx.ellipse(64, 108, 42, 10, 0, 0, Math.PI * 2);
        sctx.fill();
        sctx.strokeStyle = faction.rim;
        sctx.lineWidth = 5;
        sctx.stroke();
      }

      sctx.save();
      sctx.shadowColor = 'rgba(0,0,0,0.38)';
      sctx.shadowBlur = 4;
      sctx.shadowOffsetY = 3;
      sctx.translate(8, 6);
      sctx.scale(1.12, 1.12);

      if (is2P) {
        const isWhite = faction.id === 0;
        sctx.fillStyle = isWhite ? '#ffffff' : '#252320';
        sctx.strokeStyle = isWhite ? '#23201d' : '#0f0e0d';
        sctx.lineWidth = 3.2;
      } else {
        sctx.fillStyle = faction.badge;
        sctx.strokeStyle = '#18181b';
        sctx.lineWidth = 3.6;
      }
      sctx.lineJoin = 'round';
      sctx.lineCap = 'round';

      for (const d of def.svgPaths) {
        let path = this.path2DCache.get(d);
        if (!path) {
          path = new Path2D(d);
          this.path2DCache.set(d, path);
        }
        sctx.fill(path);
        sctx.stroke(path);
      }
      sctx.restore();

      // Tiny crisp code tag only for non-classic fairy units on Chess.com theme
      const classicSet = new Set(['king', 'queen', 'rook', 'bishop', 'knight', 'pawn']);
      if (!classicSet.has(renderType)) {
        sctx.fillStyle = 'rgba(24, 24, 27, 0.85)';
        sctx.beginPath();
        sctx.roundRect(84, 92, 32, 18, 5);
        sctx.fill();
        sctx.fillStyle = '#f8fafc';
        sctx.font = 'bold 11px sans-serif';
        sctx.textAlign = 'center';
        sctx.textBaseline = 'middle';
        sctx.fillText(def.shortCode, 100, 101);
      }

      this.spriteCache.set(key, c);
      return c;
    }

    // Medallion base (Tactical Abyss & Imperial Parchment)
    const cx = 64;
    const cy = 64;
    const r = 50;

    sctx.save();
    sctx.shadowColor = 'rgba(0,0,0,0.65)';
    sctx.shadowBlur = 10;
    sctx.shadowOffsetY = 4;

    sctx.beginPath();
    if (def.branch === 'commander' || def.branch === 'siege' || def.branch === 'logistics') {
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI / 8) + (i * Math.PI) / 4;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        if (i === 0) sctx.moveTo(px, py);
        else sctx.lineTo(px, py);
      }
      sctx.closePath();
    } else {
      sctx.arc(cx, cy, r - 2, 0, Math.PI * 2);
    }

    const grad = sctx.createRadialGradient(cx - 12, cy - 16, 8, cx, cy, r);
    if (this.theme === 'parchment') {
      grad.addColorStop(0, '#443222');
      grad.addColorStop(1, faction.fill);
    } else {
      grad.addColorStop(0, '#1e293b');
      grad.addColorStop(1, faction.fill);
    }
    sctx.fillStyle = grad;
    sctx.fill();
    sctx.restore();

    // Faction border ring
    sctx.lineWidth = isRoyal ? 6 : 4.5;
    sctx.strokeStyle = isRoyal ? '#fbbf24' : faction.rim;
    sctx.stroke();

    // Vassal secondary dashed ring
    if (piece.vassalOrigin !== undefined && piece.vassalOrigin !== null && this.state?.factions[piece.vassalOrigin]) {
      sctx.save();
      sctx.setLineDash([8, 6]);
      sctx.lineWidth = 3;
      sctx.strokeStyle = this.state.factions[piece.vassalOrigin].rim;
      sctx.beginPath();
      sctx.arc(cx, cy, r - 8, 0, Math.PI * 2);
      sctx.stroke();
      sctx.restore();
    }

    // Inner SVG silhouette normalized to 100x100
    sctx.save();
    sctx.translate(22, 20);
    sctx.scale(0.84, 0.84);
    sctx.fillStyle = faction.badge;
    sctx.strokeStyle = '#090d16';
    sctx.lineWidth = 3.2;
    sctx.lineJoin = 'round';
    sctx.lineCap = 'round';

    for (const d of def.svgPaths) {
      let path = this.path2DCache.get(d);
      if (!path) {
        path = new Path2D(d);
        this.path2DCache.set(d, path);
      }
      sctx.fill(path);
      sctx.stroke(path);
    }
    sctx.restore();

    // Subtle algebraic badge bottom-left for unambiguous fairy recognition
    sctx.fillStyle = 'rgba(9, 13, 22, 0.85)';
    sctx.beginPath();
    sctx.roundRect(14, 90, 34, 20, 6);
    sctx.fill();
    sctx.strokeStyle = faction.rim;
    sctx.lineWidth = 1.5;
    sctx.stroke();
    sctx.fillStyle = '#f8fafc';
    sctx.font = 'bold 12px monospace';
    sctx.textAlign = 'center';
    sctx.textBaseline = 'middle';
    sctx.fillText(def.shortCode, 31, 100);

    this.spriteCache.set(key, c);
    return c;
  }

  render(now) {
    const ctx = this.ctx;
    const pal = this._getThemePalette();
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, this.viewWidth, this.viewHeight);

    if (!this.state) {
      ctx.restore();
      return;
    }

    this._ensureBoardCache();
    const ts = this.tileSize;

    ctx.save();
    ctx.translate(this.camera.x, this.camera.y);
    ctx.scale(this.camera.scale, this.camera.scale);

    // 1. Static Cached Board
    if (this.boardCache) {
      ctx.drawImage(this.boardCache, this.cacheOffset.x, this.cacheOffset.y);
    }

    // 2. Last move & Premove highlights
    if (this.lastMove) {
      this._drawTileOverlay(ctx, this.lastMove.fromX, this.lastMove.fromY, pal.lastFrom);
      this._drawTileOverlay(ctx, this.lastMove.toX, this.lastMove.toY, pal.lastTo);
    }

    // 2a. Queued Premove square tints
    if (this.premoveHighlights && this.premoveHighlights.length > 0) {
      for (const pm of this.premoveHighlights) {
        this._drawTileOverlay(ctx, pm.fromX, pm.fromY, 'rgba(239, 68, 68, 0.30)');
        this._drawTileOverlay(ctx, pm.toX, pm.toY, 'rgba(245, 158, 11, 0.36)');
      }
    }

    // 2aa. Right-click / long-press user square highlights
    if (this.userAnnotations.highlights.size > 0) {
      for (const [k, color] of this.userAnnotations.highlights.entries()) {
        const [hx, hy] = k.split(',').map(Number);
        ctx.save();
        this._drawTileOverlay(ctx, hx, hy, color + '55', color, 2.5);
        ctx.restore();
      }
    }

    // Live long-press touch halo
    if (this.touchState?.mode === 'annotate' && this.touchState.startTile) {
      const st = this.touchState.startTile;
      const sc = this._getTileCenter(st.x, st.y);
      const sr = this._getTileRadius(st.x, st.y);
      ctx.save();
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, sr * 0.96, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2b. Enemy Threat Heatmap overlay
    if (this.showThreats && this.threatSquares.size > 0) {
      ctx.save();
      for (const k of this.threatSquares) {
        const [tx, ty] = k.split(',').map(Number);
        if (this.state.rules.fogOfWar && this.visibleSet && !this.visibleSet.has(k)) continue;
        this._drawTileOverlay(ctx, tx, ty, 'rgba(239, 68, 68, 0.28)', 'rgba(239, 68, 68, 0.72)', 1.5);
      }
      ctx.restore();
    }

    // 3. Hover square highlight
    if (this.hoverTile) {
      this._drawTileOverlay(
        ctx,
        this.hoverTile.x,
        this.hoverTile.y,
        null,
        this.theme === 'chesscom' ? 'rgba(255, 255, 255, 0.65)' : 'rgba(148, 163, 184, 0.55)',
        2
      );
    }

    // 4. Draft / Reinforcement / Tactical Order target highlights
    if (this.orderTargetHighlight.length > 0) {
      const pulse = 0.55 + 0.35 * Math.sin(now * 0.006);
      for (const t of this.orderTargetHighlight) {
        this._drawTileOverlay(
          ctx,
          t.x,
          t.y,
          `rgba(34, 211, 238, ${0.18 * pulse})`,
          `rgba(34, 211, 238, ${0.85 * pulse})`,
          2
        );
      }
    }

    // 4b. Armed Sapper Mines (visible only to owner & allies)
    if (this.state.mines && this.state.mines.length > 0) {
      for (const m of this.state.mines) {
        if (!this.alliedViewerIds.has(m.owner)) continue;
        const mc = this._getTileCenter(m.x, m.y);
        const mr = Math.min(13, this._getTileRadius(m.x, m.y) * 0.55);
        ctx.save();
        ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(mc.x, mc.y, mr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fecaca';
        ctx.font = `bold ${Math.max(10, Math.round(mr * 1.05))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✹', mc.x, mc.y);
        ctx.restore();
      }
    }

    // 5. Check danger pulsing halos
    if (this.inCheckSquares.size > 0) {
      const pulse = 0.6 + 0.4 * Math.sin(now * 0.01);
      for (const k of this.inCheckSquares) {
        if (this.state.rules.fogOfWar && this.visibleSet && !this.visibleSet.has(k)) continue;
        const [cx, cy] = k.split(',').map(Number);
        const tc = this._getTileCenter(cx, cy);
        const tr = this._getTileRadius(cx, cy);
        const grad = ctx.createRadialGradient(tc.x, tc.y, 4, tc.x, tc.y, tr * 1.25);
        grad.addColorStop(0, `rgba(239, 68, 68, ${0.75 * pulse})`);
        grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
        this._drawTileOverlay(ctx, cx, cy, grad);
      }
    }

    // 6. Selected piece ring
    const selectedPiece = this.selectedUid
      ? this.state.pieces.find((p) => p.uid === this.selectedUid)
      : null;
    if (selectedPiece) {
      this._drawTileOverlay(ctx, selectedPiece.x, selectedPiece.y, null, '#38bdf8', 3);
    }

    // 7. Supply line visualization (behind pieces for clean clarity)
    const supplyTargetPiece = selectedPiece || (
      this.hoverTile
        ? this.state.pieces.find((p) => p.x === this.hoverTile.x && p.y === this.hoverTile.y)
        : null
    );
    if (this.selectedSupplyInfo && supplyTargetPiece && this.state.rules.logistics) {
      if (!this.state.rules.fogOfWar || this.alliedViewerIds.has(supplyTargetPiece.owner)) {
        this._drawSupplyOverlay(ctx, supplyTargetPiece, this.selectedSupplyInfo, now);
      }
    }

    // 8. Pieces (with Fog of War filtering, Decoy King disguise, and smooth world-centroid tweening)
    for (const piece of this.state.pieces) {
      const faction = this.state.factions[piece.owner];
      if (!faction) continue;

      if (
        this.state.rules.fogOfWar &&
        this.visibleSet &&
        !this.alliedViewerIds.has(piece.owner) &&
        !this.visibleSet.has(tileKey(piece.x, piece.y))
      ) {
        continue;
      }

      const targetCenter = this._getTileCenter(piece.x, piece.y);
      let cx = targetCenter.x;
      let cy = targetCenter.y;
      let liftOffset = 0;

      const activeDragUid = this.mouseDrag?.active
        ? this.mouseDrag.uid
        : (this.touchState?.mode === 'drag_piece' ? this.touchState.dragInfo?.uid : null);
      if (activeDragUid && piece.uid === activeDragUid) {
        continue;
      }

      const anim = this.animations.get(piece.uid);
      if (anim) {
        const fromC = this._getTileCenter(anim.fromX, anim.fromY);
        const toC = this._getTileCenter(anim.toX, anim.toY);
        const t = Math.min(1, (now - anim.start) / anim.duration);
        const ease = 1 - Math.pow(1 - t, 3);
        cx = fromC.x + (toC.x - fromC.x) * ease;
        cy = fromC.y + (toC.y - fromC.y) * ease;
        if (anim.isLeap) {
          liftOffset = Math.sin(t * Math.PI) * 16;
        }
        if (t >= 1) this.animations.delete(piece.uid);
      }

      const r = this._getTileRadius(piece.x, piece.y);
      const drawSize = r * 2.02;
      const px = cx - drawSize * 0.5;
      const py = cy - drawSize * 0.5 - liftOffset;
      const disguised =
        this.state.rules.fogOfWar &&
        piece.type === 'decoy_king' &&
        !this.alliedViewerIds.has(piece.owner);
      const sprite = this._getPieceSprite(piece, faction, disguised);
      ctx.drawImage(sprite, px, py, drawSize, drawSize);

      // Status micro-overlays scaled proportionally to piece radius
      if (piece.entrenched) {
        ctx.fillStyle = '#0ea5e9';
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx + r * 0.65, cy + r * 0.6, Math.max(5, r * 0.28), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      if (piece.forcedMarch) {
        ctx.fillStyle = '#facc15';
        ctx.font = `bold ${Math.max(9, Math.round(r * 0.42))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('⚡', cx + r * 0.62, cy - r * 0.48);
      }

      if (piece.type === 'prince' && !piece.isRoyal) {
        ctx.fillStyle = '#e2e8f0';
        ctx.font = `bold ${Math.max(8, Math.round(r * 0.38))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('★', cx - r * 0.58, cy - r * 0.48);
      }

      if (this.state.rules.shogi && piece.promotedFrom) {
        ctx.fillStyle = '#f97316';
        ctx.strokeStyle = '#090d16';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx - r * 0.55, cy - r * 0.55, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('+', cx - r * 0.55, cy - r * 0.55);
      }

      if (this.state.rules.logistics && this.supplyMap) {
        const sup = this.supplyMap.get(piece.uid);
        if (sup && !sup.supplied) {
          ctx.fillStyle = '#ef4444';
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx + r * 0.58, cy - r * 0.55, Math.max(4, r * 0.2), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // 8a. Neutral Duck Blocker (Duck Chess)
    if (this.state.rules.duckChess && this.state.duck) {
      const dc = this._getTileCenter(this.state.duck.x, this.state.duck.y);
      const dr = this._getTileRadius(this.state.duck.x, this.state.duck.y);
      ctx.save();
      ctx.fillStyle = 'rgba(250, 204, 21, 0.25)';
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(dc.x, dc.y, dr * 0.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = `${Math.round(dr * 1.15)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🦆', dc.x, dc.y + 2);
      ctx.restore();
    }

    // 8aa. Move Classification Badge (!!, !, ★, ?!, ?, ??) on destination square
    if (this.lastMoveBadge && this.lastMoveBadge.badge) {
      const { x, y, badge, cls } = this.lastMoveBadge;
      if (!this.state.rules.fogOfWar || !this.visibleSet || this.visibleSet.has(tileKey(x, y))) {
        const badgeColors = {
          brilliant: '#06b6d4',
          great: '#3b82f6',
          best: '#22c55e',
          good: '#65a30d',
          inaccuracy: '#eab308',
          mistake: '#f97316',
          blunder: '#ef4444'
        };
        const bc = this._getTileCenter(x, y);
        const br = this._getTileRadius(x, y);
        const bx = bc.x + br * 0.65;
        const by = bc.y - br * 0.65;
        ctx.save();
        ctx.fillStyle = badgeColors[cls] || '#22c55e';
        ctx.strokeStyle = '#090d16';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(bx, by, 10.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badge, bx, by + 0.5);
        ctx.restore();
      }
    }

    // 8b. Fog of War dark shroud over tiles outside viewer sight
    if (this.state.rules.fogOfWar && this.visibleSet) {
      for (let y = 0; y < this.state.height; y++) {
        for (let x = 0; x < this.state.width; x++) {
          if (!this.state.tiles[y][x].active) continue;
          if (!this.visibleSet.has(tileKey(x, y))) {
            this._drawTileOverlay(ctx, x, y, 'rgba(5, 8, 16, 0.72)');
          }
        }
      }
    }

    // 9. Legal Move & Premove Candidate Highlights
    if (this.legalMovesForSelected.length > 0) {
      this._drawMoveOverlays(ctx, this.legalMovesForSelected, now);
    }
    if (this.premoveCandidateMoves && this.premoveCandidateMoves.length > 0) {
      for (const m of this.premoveCandidateMoves) {
        const mc = this._getTileCenter(m.toX, m.toY);
        ctx.save();
        ctx.fillStyle = 'rgba(239, 68, 68, 0.72)';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(mc.x, mc.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 10. Queued Premove Arrows, User Tactical Arrows, Hint Arrow & WEGO Planned Arrow
    if (this.premoveHighlights && this.premoveHighlights.length > 0) {
      this.premoveHighlights.forEach((pm, idx) => {
        this._drawArrow(ctx, pm.fromX, pm.fromY, pm.toX, pm.toY, '#f59e0b', 0.85, false);
        if (this.premoveHighlights.length > 1) {
          const tc = this._getTileCenter(pm.toX, pm.toY);
          ctx.fillStyle = '#fef3c7';
          ctx.font = 'bold 10px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`#${idx + 1}`, tc.x, tc.y - 14);
        }
      });
    }

    for (const arr of this.userAnnotations.arrows) {
      this._drawArrow(ctx, arr.fromX, arr.fromY, arr.toX, arr.toY, arr.color, 0.85, false);
    }

    if (this.rightDrag && this.rightDrag.startTile && this.rightDrag.curTile) {
      const s = this.rightDrag.startTile;
      const c = this.rightDrag.curTile;
      if (s.x !== c.x || s.y !== c.y) {
        this._drawArrow(ctx, s.x, s.y, c.x, c.y, this.rightDrag.color, 0.65, true);
      }
    } else if (this.touchState?.mode === 'annotate' && this.touchState.startTile && this.touchState.curTile) {
      const s = this.touchState.startTile;
      const c = this.touchState.curTile;
      if (s.x !== c.x || s.y !== c.y) {
        this._drawArrow(ctx, s.x, s.y, c.x, c.y, '#22c55e', 0.72, true);
      }
    }

    if (this.hintMove) {
      const pulseAlpha = 0.65 + 0.3 * Math.sin(now * 0.008);
      this._drawArrow(ctx, this.hintMove.fromX, this.hintMove.fromY, this.hintMove.toX, this.hintMove.toY, '#38bdf8', pulseAlpha, false);
    }

    if (this.plannedArrow) {
      this._drawArrow(ctx, this.plannedArrow.fromX, this.plannedArrow.fromY, this.plannedArrow.toX, this.plannedArrow.toY, this.plannedArrow.color || '#38bdf8', 0.9, true);
    }

    // 10b. Floating Dragged Piece under pointer (Mouse or Single-Finger Touch)
    const activeDrag = this.mouseDrag?.active
      ? this.mouseDrag
      : (this.touchState?.mode === 'drag_piece' && this.touchState.dragInfo
        ? {
            ...this.touchState.dragInfo,
            wx: this.touchState.wx,
            wy: this.touchState.wy,
            startTile: this.touchState.startTile
          }
        : null);
    if (activeDrag) {
      const dragPiece = this.state.pieces.find((p) => p.uid === activeDrag.uid);
      const dragFaction = dragPiece
        ? this.state.factions[dragPiece.owner]
        : this.state.factions[activeDrag.owner];
      if (dragPiece && dragFaction) {
        const sprite = this._getPieceSprite(dragPiece, dragFaction, false);
        const r = this._getTileRadius(dragPiece.x, dragPiece.y);
        const drawSize = r * 2.26;
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 12;
        ctx.drawImage(sprite, activeDrag.wx - drawSize * 0.5, activeDrag.wy - drawSize * 0.5, drawSize, drawSize);
        ctx.restore();
      }
    }

    // 11. Atomic Explosion Shockwave
    if (this.blastEffect) {
      const t = (now - this.blastEffect.start) / this.blastEffect.duration;
      if (t >= 1) {
        this.blastEffect = null;
      } else {
        const bc = this._getTileCenter(this.blastEffect.x, this.blastEffect.y);
        const br = this._getTileRadius(this.blastEffect.x, this.blastEffect.y);
        const radius = br * (1.2 + t * 2.6);
        ctx.save();
        ctx.strokeStyle = `rgba(249, 115, 22, ${1 - t})`;
        ctx.fillStyle = `rgba(239, 68, 68, ${0.42 * (1 - t)})`;
        ctx.lineWidth = 4 * (1 - t);
        ctx.beginPath();
        ctx.arc(bc.x, bc.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
    ctx.restore();
  }

  _drawMoveOverlays(ctx, moves, now) {
    for (const m of moves) {
      const fc = this._getTileCenter(m.fromX, m.fromY);
      const tc = this._getTileCenter(m.toX, m.toY);
      const tr = this._getTileRadius(m.toX, m.toY);
      const fx = fc.x;
      const fy = fc.y;
      const tx = tc.x;
      const ty = tc.y;

      if (m.isRanged) {
        // Crimson firing arc + crosshair target reticle
        ctx.save();
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.85)';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        const mx = (fx + tx) / 2;
        const my = (fy + ty) / 2 - (m.arcing ? 26 : 0);
        ctx.quadraticCurveTo(mx, my, tx, ty);
        ctx.stroke();
        ctx.setLineDash([]);

        const r = tr * 0.72 + Math.sin(now * 0.008) * 2;
        ctx.beginPath();
        ctx.arc(tx, ty, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(tx - r - 5, ty);
        ctx.lineTo(tx - 6, ty);
        ctx.moveTo(tx + 6, ty);
        ctx.lineTo(tx + r + 5, ty);
        ctx.moveTo(tx, ty - r - 5);
        ctx.lineTo(tx, ty - 6);
        ctx.moveTo(tx, ty + 6);
        ctx.lineTo(tx, ty + r + 5);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (m.isLeap) {
        // Curved Bezier leap arc
        ctx.save();
        ctx.strokeStyle = m.isCapture ? 'rgba(251, 146, 60, 0.78)' : 'rgba(56, 189, 248, 0.62)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        const cx = (fx + tx) / 2;
        const cy = (fy + ty) / 2 - 22;
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.quadraticCurveTo(cx, cy, tx, ty);
        ctx.stroke();
        ctx.restore();
      }

      if (m.isCapture) {
        ctx.save();
        ctx.strokeStyle = this.theme === 'abyss' ? '#fb923c' : '#ea580c';
        ctx.lineWidth = Math.max(2.5, Math.min(4, tr * 0.12));
        ctx.beginPath();
        ctx.arc(tx, ty, tr * 0.84, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        const isLightTheme = this.theme === 'chesscom' || this.theme === 'parchment';
        ctx.fillStyle = m.promotes
          ? 'rgba(245, 158, 11, 0.88)'
          : (isLightTheme ? 'rgba(15, 23, 42, 0.28)' : 'rgba(56, 189, 248, 0.78)');
        ctx.beginPath();
        ctx.arc(tx, ty, m.promotes ? Math.min(9.5, tr * 0.36) : Math.min(8, tr * 0.32), 0, Math.PI * 2);
        ctx.fill();
        if (isLightTheme && !m.promotes) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.restore();
      }

      if (m.promotes) {
        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('▲', tx, ty - 14);
      }
    }
  }

  _drawSupplyOverlay(ctx, piece, info, now) {
    if (!piece) return;
    ctx.save();
    if (info.supplied && info.path && info.path.length > 1) {
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -(now * 0.04) % 36;
      ctx.shadowColor = 'rgba(34, 211, 238, 0.7)';
      ctx.shadowBlur = 8;

      ctx.beginPath();
      info.path.forEach((pt, idx) => {
        const pc = this._getTileCenter(pt.x, pt.y);
        if (idx === 0) ctx.moveTo(pc.x, pc.y);
        else ctx.lineTo(pc.x, pc.y);
      });
      ctx.stroke();

      // Anchor beacon ring at King / Baggage Train
      const anchor = info.path[info.path.length - 1];
      const ac = this._getTileCenter(anchor.x, anchor.y);
      const ar = this._getTileRadius(anchor.x, anchor.y);
      ctx.setLineDash([]);
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(ac.x, ac.y, ar * 0.94, 0, Math.PI * 2);
      ctx.stroke();
    } else if (!info.supplied) {
      // Encircled / Cut off pulsing alert ring
      const pulse = 0.65 + 0.35 * Math.sin(now * 0.01);
      const pc = this._getTileCenter(piece.x, piece.y);
      const pr = this._getTileRadius(piece.x, piece.y);
      ctx.strokeStyle = `rgba(239, 68, 68, ${pulse})`;
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(pc.x, pc.y, pr * 0.96, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawArrow(ctx, fromX, fromY, toX, toY, color = '#22c55e', alpha = 0.85, dashed = false) {
    const fc = this._getTileCenter(fromX, fromY);
    const tc = this._getTileCenter(toX, toY);
    const fx = fc.x;
    const fy = fc.y;
    const tx = tc.x;
    const ty = tc.y;
    const angle = Math.atan2(ty - fy, tx - fx);
    const len = Math.hypot(tx - fx, ty - fy);
    if (len < 4) return;

    const headLen = Math.min(16, Math.max(10, len * 0.35));
    const endX = tx - Math.cos(angle) * (headLen * 0.6);
    const endY = ty - Math.sin(angle) * (headLen * 0.6);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.min(8, Math.max(4, this._getTileRadius(toX, toY) * 0.25));
    ctx.lineCap = 'round';
    if (dashed) ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - headLen * Math.cos(angle - Math.PI / 6), ty - headLen * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(tx - headLen * Math.cos(angle + Math.PI / 6), ty - headLen * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
