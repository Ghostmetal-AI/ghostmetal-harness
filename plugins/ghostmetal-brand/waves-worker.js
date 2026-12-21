// Off-main-thread 30-deg isometric PlateWaves renderer (OffscreenCanvas Web Worker).
// Runs entirely on a background CPU thread with baked grid+vignette cache, capped DPR,
// and automatic GPU-yield while dropdowns/popovers/dialogs are open so foreground UI stays 60-120+ fps.

const K = 0.8660254;
const STEP = 21.6;
const STEP_K = STEP * K;
const STEP_HALF = STEP * 0.5;
const DX2 = STEP_K;
const DY2 = STEP_HALF;

let canvas = null;
let g = null;
let gridCanvas = null;
let gridCtx = null;

let w = 640;
let ht = 420;
let vw = 640;
let vh = 420;
let dpr = 1;
let pal = {
  well: '#0B0B0A',
  strip: '#0E0E0D',
  carbon: '#111111',
  graphite: '#151515',
  control: '#191919',
  steel: '#262626',
  line: '#3A3A3A',
  sigEdge: '#1D5976',
  sig: '#29ADEF',
};

let visible = true;
let reduced = false;
let resizing = false;
let overlayOpen = false;
let quiet = false;
let quietAmt = 0;
let t = 2.4 + Math.random() * 48;
let raf = 0;
let last = 0;
let lastDraw = 0;
const pointer = { x: -9999, y: -9999, sx: -9999, sy: -9999, inside: false };

function hash2(x, y) {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x, y) {
  return noise2(x, y) * 0.65 + noise2(x * 2.07 + 13.7, y * 2.03 - 7.9) * 0.35;
}

function smoothstep(e0, e1, x) {
  const v = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return v * v * (3 - 2 * v);
}

function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) || 17;
  const gr = parseInt(h.slice(2, 4), 16) || 17;
  const b = parseInt(h.slice(4, 6), 16) || 17;
  return `rgba(${r},${gr},${b},${alpha})`;
}

function rebuildCaches() {
  if (!canvas) return;
  const bw = Math.max(1, Math.round(w * dpr));
  const bh = Math.max(1, Math.round(ht * dpr));
  canvas.width = bw;
  canvas.height = bh;

  if (!gridCanvas) {
    gridCanvas = new OffscreenCanvas(bw, bh);
    gridCtx = gridCanvas.getContext('2d', { alpha: false });
  } else {
    gridCanvas.width = bw;
    gridCanvas.height = bh;
  }

  if (gridCtx) {
    gridCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    gridCtx.fillStyle = pal.carbon;
    gridCtx.fillRect(0, 0, w, ht);
    const cx = w * 0.5;
    const cy = ht * 0.52;
    const span = Math.ceil(Math.max(w / STEP_K, ht / STEP) * 0.64) + 6;
    gridCtx.lineWidth = 1;
    gridCtx.strokeStyle = pal.graphite;
    gridCtx.beginPath();
    const jA = -span - 0.5;
    const jB = span + 0.5;
    for (let n = -span; n <= span; n++) {
      const p0 = n - 0.5;
      gridCtx.moveTo(cx + (p0 - jA) * STEP_K, cy + (p0 + jA) * STEP_HALF);
      gridCtx.lineTo(cx + (p0 - jB) * STEP_K, cy + (p0 + jB) * STEP_HALF);
      gridCtx.moveTo(cx + (jA - p0) * STEP_K, cy + (jA + p0) * STEP_HALF);
      gridCtx.lineTo(cx + (jB - p0) * STEP_K, cy + (jB + p0) * STEP_HALF);
    }
    gridCtx.stroke();

    // Bake radial edge fade directly into the static grid buffer (zero per-frame full-viewport vignette blit)
    const rx = Math.max(1, w * 0.54);
    const ry = Math.max(1, ht * 0.48);
    const scaleY = ry / rx;
    gridCtx.save();
    gridCtx.translate(w * 0.5, ht * 0.46);
    gridCtx.scale(1, scaleY);
    const grad = gridCtx.createRadialGradient(0, 0, rx * 0.24, 0, 0, rx);
    grad.addColorStop(0, hexToRgba(pal.carbon, 0));
    grad.addColorStop(0.55, hexToRgba(pal.carbon, 0.35));
    grad.addColorStop(1, hexToRgba(pal.carbon, 1));
    gridCtx.fillStyle = grad;
    const big = Math.max(w, ht / Math.max(0.1, scaleY)) * 2;
    gridCtx.fillRect(-big, -big, big * 2, big * 2);
    gridCtx.restore();
  }
}

function render() {
  if (!g || !canvas) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (gridCanvas && gridCanvas.width === canvas.width && gridCanvas.height === canvas.height) {
    g.drawImage(gridCanvas, 0, 0, w, ht);
  } else {
    g.fillStyle = pal.carbon;
    g.fillRect(0, 0, w, ht);
  }

  const maxLift = 13.5 * (1 - quietAmt * 0.55);
  const cx = w * 0.5;
  const cy = ht * 0.52;
  const halfW = w * 0.5;
  const halfH = ht * 0.5;
  const visW = Math.max(120, Math.min(w, vw || w));
  const visH = Math.max(120, Math.min(ht, vh || ht));
  const invW = 1 / (visW * 0.62);
  const invH = 1 / (visH * 0.56);
  const span = Math.ceil(Math.max(visW / STEP_K, visH / STEP) * 0.64) + 6;
  const padX = Math.max(0, (w - visW) * 0.5);
  const padY = Math.max(0, (ht - visH) * 0.5);
  const minX = padX - STEP * 2;
  const maxX = w - padX + STEP * 2;
  const minY = padY - STEP * 2;
  const maxY = ht - padY + STEP * 2;
  const t49 = t * 0.49;
  const t37 = t * 0.37;
  const t112 = t * 1.12;
  const t73 = t * 0.73 - 2.1;
  const t57 = t * 0.57 - 1.3;
  const t14 = t * 0.14;
  const t11 = t * 0.11;
  const t10 = t * 0.10;
  const t12 = t * 0.12;
  const t08 = t * 0.08;
  const t09 = t * 0.09;
  const usePointer = pointer.inside && quietAmt < 0.85;
  const oneMinusQuiet = 1 - quietAmt;
  const sigThreshold = 0.88 + quietAmt * 0.08;
  const sigEdgeThreshold = 0.80 + quietAmt * 0.1;

  const pWell = pal.well;
  const pStrip = pal.strip;
  const pCarbon = pal.carbon;
  const pGraphite = pal.graphite;
  const pSteel = pal.steel;
  const pLine = pal.line;
  const pSigEdge = pal.sigEdge;
  const pSig = pal.sig;

  g.lineWidth = 1;
  let curFill = '';
  let curStroke = '';

  for (let sum = -span * 2; sum <= span * 2; sum++) {
    const iMin = Math.max(-span, sum - span);
    const iMax = Math.min(span, sum + span);
    for (let i = iMin; i <= iMax; i++) {
      const j = sum - i;
      const bx = cx + (i - j) * STEP_K;
      const by = cy + (i + j) * STEP_HALF;
      if (bx < minX || bx > maxX || by < minY || by > maxY) continue;

      const ex = (bx - cx) * invW;
      const ey = (by - cy) * invH;
      const ellip = Math.sqrt(ex * ex * 0.75 + ey * ey * 0.85);
      const box = Math.max(Math.abs(ex), Math.abs(ey));
      const rEdge = ellip * 0.55 + box * 0.45;
      if (rEdge >= 1.0) continue;
      const edge = 1 - smoothstep(0.55, 1.0, rEdge);
      if (edge <= 0.04) continue;

      const dx = bx - halfW;
      const dy = by - halfH;
      const nWarp = fbm2(dx * 0.0029 + t14, dy * 0.0029 - t11) - 0.5;
      const nWarp2 = fbm2(dx * 0.0022 - t10 + 23.1, dy * 0.0024 + t12 - 14.7) - 0.5;
      const nAmp = fbm2(dx * 0.0023 - t08 + 7.4, dy * 0.0021 + t09 + 19.2);

      const q1 = dx * 0.0081 - dy * 0.0063;
      const p1 = dx * 0.0092 + dy * 0.0131;
      const bend1 = nWarp * 4.4 + 1.15 * Math.sin(q1 * 0.78 - t49);
      const wave1 = Math.pow(0.5 + 0.5 * Math.sin(p1 + bend1 - t112), 1.8);

      const p2 = -dx * 0.0071 + dy * 0.0109;
      const bend2 = nWarp2 * 3.8 + 0.95 * Math.cos(q1 * 0.61 + t37);
      const wave2 = Math.pow(0.5 + 0.5 * Math.sin(p2 + bend2 - t73), 1.7);

      const p3 = dx * 0.0124 - dy * 0.0053;
      const wave3 = Math.pow(0.5 + 0.5 * Math.sin(p3 + nWarp * 2.6 + t57), 2.0);

      const swell = (wave1 * 0.52 + wave2 * 0.31 + wave3 * 0.17) * (0.64 + 0.54 * nAmp);
      let raw = smoothstep(0.24, 0.86, swell);
      if (usePointer) {
        const pdx = bx - pointer.sx;
        const pdy = by - pointer.sy;
        const d2 = pdx * pdx + pdy * pdy;
        if (d2 < 65000) {
          const wake = Math.exp(-d2 / 10368) * oneMinusQuiet;
          raw = Math.max(raw, Math.min(0.88, raw + wake * 0.34)) + wake * 0.06;
        }
      }
      const grit = (hash2(i, j) - 0.5) * 0.095;
      const v = Math.max(0, Math.min(1, raw + grit)) * edge;
      if (v <= 0.22) continue;
      const lift = ((v - 0.22) / 0.78) * maxLift;
      if (lift < 0.55) continue;

      const ty = by - lift;
      const pick = hash2(i + 19, j - 37);
      const isSig = v >= sigThreshold && pick > 0.78;
      const isSigEdge = !isSig && v >= sigEdgeThreshold && pick > 0.68;
      const sideStroke = isSig || isSigEdge ? pSigEdge : pSteel;

      if (curFill !== pWell) { g.fillStyle = pWell; curFill = pWell; }
      if (curStroke !== sideStroke) { g.strokeStyle = sideStroke; curStroke = sideStroke; }
      g.beginPath();
      g.moveTo(bx - DX2, ty);
      g.lineTo(bx, ty + DY2);
      g.lineTo(bx, by + DY2);
      g.lineTo(bx - DX2, by);
      g.closePath();
      g.fill();
      g.stroke();

      if (curFill !== pStrip) { g.fillStyle = pStrip; curFill = pStrip; }
      g.beginPath();
      g.moveTo(bx, ty + DY2);
      g.lineTo(bx + DX2, ty);
      g.lineTo(bx + DX2, by);
      g.lineTo(bx, by + DY2);
      g.closePath();
      g.fill();
      g.stroke();

      const topFill = v > 0.54 ? pGraphite : pCarbon;
      const topStroke = isSig ? pSig : isSigEdge ? pSigEdge : v > 0.5 ? pLine : pSteel;
      if (curFill !== topFill) { g.fillStyle = topFill; curFill = topFill; }
      if (curStroke !== topStroke) { g.strokeStyle = topStroke; curStroke = topStroke; }
      g.beginPath();
      g.moveTo(bx, ty - DY2);
      g.lineTo(bx + DX2, ty);
      g.lineTo(bx, ty + DY2);
      g.lineTo(bx - DX2, ty);
      g.closePath();
      g.fill();
      g.stroke();
    }
  }
}

function stop() {
  if (raf) {
    cancelAnimationFrame(raf);
    raf = 0;
  }
}

function canRun() {
  return Boolean(visible && !reduced && !resizing && !overlayOpen && g && (!quiet || quietAmt < 0.995));
}

function loop(now) {
  raf = 0;
  if (!canRun()) return;
  // Calm 30fps ambient on Hero; eases smoothly down to a static quiet frame on active chats (0% idle overhead)
  const minFrameMs = 33;
  if (now - lastDraw < minFrameMs) {
    raf = requestAnimationFrame(loop);
    return;
  }
  const dt = Math.min(0.05, Math.max(0, (now - (last || now)) * 0.001));
  last = now;
  lastDraw = now;
  const targetQuiet = quiet ? 1 : 0;
  quietAmt += (targetQuiet - quietAmt) * Math.min(1, dt * 4.2);
  if (quiet && quietAmt >= 0.995) {
    quietAmt = 1;
    render();
    stop();
    return;
  }
  if (!quiet && quietAmt <= 0.005) quietAmt = 0;
  t += dt * 0.58 * (1 - quietAmt * 0.85);
  pointer.sx += (pointer.x - pointer.sx) * Math.min(1, dt * 10);
  pointer.sy += (pointer.y - pointer.sy) * Math.min(1, dt * 10);
  render();
  if (canRun()) raf = requestAnimationFrame(loop);
}

function schedule() {
  if (canRun() && !raf) {
    last = 0;
    lastDraw = 0;
    raf = requestAnimationFrame(loop);
  }
}

self.onmessage = (e) => {
  const msg = e.data;
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'init':
      canvas = msg.canvas;
      g = canvas.getContext('2d', { alpha: false });
      w = Math.max(120, msg.w || 640);
      ht = Math.max(120, msg.h || 420);
      vw = Math.max(120, msg.vw || w);
      vh = Math.max(120, msg.vh || ht);
      dpr = Math.min(msg.dpr || 1, 1.25);
      if (msg.pal) pal = msg.pal;
      quiet = Boolean(msg.quiet);
      quietAmt = quiet ? 1 : 0;
      reduced = Boolean(msg.reduced);
      overlayOpen = Boolean(msg.overlay);
      rebuildCaches();
      render();
      schedule();
      break;
    case 'resize': {
      const nextW = Math.max(120, msg.w || 640);
      const nextH = Math.max(120, msg.h || 420);
      vw = Math.max(120, msg.vw || nextW);
      vh = Math.max(120, msg.vh || nextH);
      const nextDpr = Math.min(msg.dpr || 1, 1.25);
      const palChanged = Boolean(msg.pal && (
        msg.pal.carbon !== pal.carbon
        || msg.pal.graphite !== pal.graphite
        || msg.pal.line !== pal.line
        || msg.pal.sig !== pal.sig
      ));
      const sameSize = Math.abs(nextW - w) < 2 && Math.abs(nextH - ht) < 2 && nextDpr === dpr;
      resizing = false;
      if (sameSize && !palChanged) {
        render();
        schedule();
        break;
      }
      w = nextW;
      ht = nextH;
      dpr = nextDpr;
      if (msg.pal) pal = msg.pal;
      rebuildCaches();
      render();
      schedule();
      break;
    }
    case 'viewport':
      vw = Math.max(120, msg.vw || w);
      vh = Math.max(120, msg.vh || ht);
      resizing = false;
      render();
      schedule();
      break;
    case 'resizing':
      resizing = Boolean(msg.value);
      if (resizing) stop();
      else schedule();
      break;
    case 'overlay':
      overlayOpen = Boolean(msg.value);
      if (overlayOpen) stop();
      else schedule();
      break;
    case 'palette':
      if (msg.pal) pal = msg.pal;
      rebuildCaches();
      render();
      break;
    case 'quiet': {
      const next = Boolean(msg.value);
      if (next === quiet) break;
      quiet = next;
      if (quiet) pointer.inside = false;
      if (reduced) {
        quietAmt = quiet ? 1 : 0;
        stop();
        render();
      } else {
        schedule();
      }
      break;
    }
    case 'pointer':
      if (msg.inside) {
        pointer.x = msg.x;
        pointer.y = msg.y;
        if (!pointer.inside) {
          pointer.sx = msg.x;
          pointer.sy = msg.y;
        }
        pointer.inside = true;
      } else {
        pointer.inside = false;
      }
      break;
    case 'visibility':
      visible = Boolean(msg.value);
      if (visible) schedule();
      else stop();
      break;
  }
};
