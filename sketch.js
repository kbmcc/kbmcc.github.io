// noprotect
'use strict';

const IS_TOUCH = (() => {
  const q = new URLSearchParams(window.location.search).get('mobile');
  if (q === '1') { return true; }
  if (q === '0') { return false; }
  return ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
})();
// Look & feel: industrial-minimal — pale aqua / misty blue / slate palette, one coral accent, square corners, IBM Plex
const P0 = '#f5ffff', P1 = '#c2dfe3', P2 = '#9db4c0', P3 = '#5c6b73', P4 = '#253237';
const POP = '#e8846b', POP_HI = '#eba390', POP_LO = '#905f51', INK_HI = '#384653', SOFT_HOV = '#b1ccd3', OFF_TXT = '#7d8f99';
const SANS = 'IBM Plex Sans', MONO = 'IBM Plex Mono';
const STAGE = '#fbf9f4', STAGE_TXT = P3, STAGE_EDGE = P4;   // creamy-white canvas behind the artboard
const TOP_H = 72;                                  // header band height (desktop)
const SAFE = { t: 0, b: 0, l: 0, r: 0 };      // iPhone notch / home-indicator insets (px)
const pointer = { x: 0, y: 0 };               // last pointer position in canvas pixels
const BAR_H = 48, ROW_H = 44;                 // touch: bottom action bar + context row heights
const MOTIF_UNITS = 300;   // a motif's long side, in local units, at scale 1
const WORK_RES = IS_TOUCH ? 300 : 360;   // working resolution (long side) used for image processing
const PANEL_W = 0;       // no side panel in this version
const HEADER_H = 148;
const ARTBOARD_PAD = 40;

const DEFAULTS = { density: 2.6, weight: 0.7, cross: 0.5, outlines: 2, stipple: 0.5, tone: 0.5,
                   vignette: 0.55, cutout: 0.14, angle: 40, invert: false };
const view = { W: 1200, H: 1200, ink: '#b3203f', paper: '#fffdf8', outlineW: 1.1, dotW: 1.0, wrap: false, bg: true };


let motifs = [];
let selected = null;
let nextId = 1;
let cnv, fileInput, artCanvas;
let styleParams = { ...DEFAULTS };
let dragState = null;
let needsDraw = true;
let artDirty = true;
let dropActive = false;
let highlightMode = false, selectedRegion = null, menuOpen = false, nextRegionId = 1;
let vs = 1, vx = 0, vy = 0, PX0 = 0, lastLayoutKey = '';
const UI = { scroll: 0, contentH: 0, click: null, active: null, clip: null, y: 0, toast: null };

// On-screen error report, so a failure is visible even without a console (e.g. on a phone)
function showFatal(msg) {
  let d = document.getElementById('toile-fatal');
  if (!d) {
    d = document.createElement('div');
    d.id = 'toile-fatal';
    d.style.cssText = 'position:fixed;left:8px;right:8px;top:8px;z-index:99;background:#fff;color:#a3263c;font:12px/1.4 monospace;padding:10px;border-radius:8px;white-space:pre-wrap;max-height:60%;overflow:auto';
    document.body.appendChild(d);
  }
  d.textContent += msg + '\n';
}
window.addEventListener('error', (e) => { showFatal('Error: ' + e.message + (e.lineno ? ' (sketch line ' + e.lineno + ')' : '')); });
window.addEventListener('unhandledrejection', (e) => { showFatal('Error: ' + (e.reason && e.reason.message ? e.reason.message : e.reason)); });

const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const wrapMod = (a, n) => ((a % n) + n) % n;
const lerpN = (a, b, t) => a + (b - a) * t;
const edgeFade = (a, b, x) => {
  const t = clampN((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const round2 = (v) => String(Math.round(v * 100) / 100);

/* ───────────────────────── image → engraving ───────────────────────── */

function imageToGray(img) {
  const iw = img.naturalWidth || img.width || 300;
  const ih = img.naturalHeight || img.height || 300;
  const s = WORK_RES / Math.max(iw, ih);
  const gw = Math.max(8, Math.round(iw * s));
  const gh = Math.max(8, Math.round(ih * s));
  const c = document.createElement('canvas');
  c.width = gw; c.height = gh;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';                 // transparent areas become paper-white
  g.fillRect(0, 0, gw, gh);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, gw, gh);
  const rgb = g.getImageData(0, 0, gw, gh).data;
  const L = new Float32Array(gw * gh);
  for (let i = 0; i < L.length; i++) { // noprotect
    L[i] = (0.299 * rgb[i * 4] + 0.587 * rgb[i * 4 + 1] + 0.114 * rgb[i * 4 + 2]) / 255;
  }
  return { gw, gh, L, rgb };
}

function boxBlur(src, w, h, r) {
  r = Math.round(r);
  if (r < 1) {
    return Float32Array.from(src);
  }
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) { // noprotect
    for (let x = 0; x < w; x++) { // noprotect
      let sum = 0;
      for (let k = -r; k <= r; k++) { // noprotect
        sum += src[y * w + clampN(x + k, 0, w - 1)];
      }
      tmp[y * w + x] = sum / n;
    }
  }
  for (let y = 0; y < h; y++) { // noprotect
    for (let x = 0; x < w; x++) { // noprotect
      let sum = 0;
      for (let k = -r; k <= r; k++) { // noprotect
        sum += tmp[clampN(y + k, 0, h - 1) * w + x];
      }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

function sampleBilinear(F, w, h, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const fx = x - x0, fy = y - y0;
  const a = F[y0 * w + x0], b = F[y0 * w + x1], c = F[y1 * w + x0], d = F[y1 * w + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Flood-fill from the image border over colours close to the dominant border colour.
function cutoutMask(gray, tol) {
  const { gw, gh, rgb } = gray;
  const n = gw * gh;
  const bins = new Map();
  const addBorder = (i) => {
    const r = rgb[i * 4], g = rgb[i * 4 + 1], b = rgb[i * 4 + 2];
    const binKey = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let e = bins.get(binKey);
    if (!e) { e = [0, 0, 0, 0]; bins.set(binKey, e); }
    e[0]++; e[1] += r; e[2] += g; e[3] += b;
  };
  for (let x = 0; x < gw; x++) { addBorder(x); addBorder((gh - 1) * gw + x); } // noprotect
  for (let y = 0; y < gh; y++) { addBorder(y * gw); addBorder(y * gw + gw - 1); } // noprotect
  let best = null;
  bins.forEach((e) => { if (!best || e[0] > best[0]) { best = e; } });
  const br = best[1] / best[0], bg = best[2] / best[0], bb = best[3] / best[0];
  const lim2 = (tol * 441.67) ** 2;
  const isBg = (i) => {
    const dr = rgb[i * 4] - br, dg = rgb[i * 4 + 1] - bg, db = rgb[i * 4 + 2] - bb;
    return dr * dr + dg * dg + db * db < lim2;
  };
  const bgMask = new Float32Array(n);
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  const pushPx = (i) => {
    if (!bgMask[i] && isBg(i)) { bgMask[i] = 1; q[qt++] = i; }
  };
  for (let x = 0; x < gw; x++) { pushPx(x); pushPx((gh - 1) * gw + x); } // noprotect
  for (let y = 0; y < gh; y++) { pushPx(y * gw); pushPx(y * gw + gw - 1); } // noprotect
  while (qh < qt) { // noprotect
    const i = q[qh++];
    const x = i % gw, y = (i / gw) | 0;
    if (x > 0) { pushPx(i - 1); }
    if (x < gw - 1) { pushPx(i + 1); }
    if (y > 0) { pushPx(i - gw); }
    if (y < gh - 1) { pushPx(i + gw); }
  }
  const soft = boxBlur(bgMask, gw, gh, 1);
  for (let i = 0; i < n; i++) { bgMask[i] = clampN(soft[i] * 1.8, 0, 1); } // noprotect
  return bgMask;
}

// gentle low-frequency wobble so lines feel hand-engraved rather than ruled
function warpPt(x, y) {
  const F = 0.045;
  return [x + 1.1 * Math.sin(y * F + 1.3 + Math.sin(x * F * 0.7) * 1.5),
          y + 1.1 * Math.sin(x * F + 0.4 + Math.sin(y * F * 0.8) * 1.5)];
}

function rdp(p, eps) {
  if (p.length < 3) { return p; }
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  while (stack.length) { // noprotect
    const [a, b] = stack.pop();
    const [ax, ay] = p[a], [bx, by] = p[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-9;
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { // noprotect
      const d = Math.abs((p[i][0] - ax) * dy - (p[i][1] - ay) * dx) / len;
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

function simplifyPoly(poly, eps) {
  if (!poly.closed) { return rdp(poly.pts, eps); }
  const p = poly.pts;
  let k = 0, best = -1;
  for (let i = 1; i < p.length; i++) { // noprotect
    const d = Math.hypot(p[i][0] - p[0][0], p[i][1] - p[0][1]);
    if (d > best) { best = d; k = i; }
  }
  const h1 = rdp(p.slice(0, k + 1), eps);
  const h2 = rdp(p.slice(k).concat([p[0]]), eps);
  return h1.concat(h2.slice(1, -1));
}

function polyLength(pts, closed) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) { // noprotect
    s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  if (closed && pts.length > 1) {
    s += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
  }
  return s;
}

// Marching squares → polylines
function traceContours(F, w, h, level) {
  const segs = [];
  const lerpT = (a, b) => (level - a) / (b - a);
  const table = {
    1: ['LT'], 2: ['TR'], 3: ['LR'], 4: ['RB'], 5: ['LT', 'RB'], 6: ['TB'], 7: ['LB'],
    8: ['LB'], 9: ['TB'], 10: ['TR', 'LB'], 11: ['RB'], 12: ['LR'], 13: ['TR'], 14: ['LT'],
  };
  for (let y = 0; y < h - 1; y++) { // noprotect
    for (let x = 0; x < w - 1; x++) { // noprotect
      const tl = F[y * w + x], tr = F[y * w + x + 1], br = F[(y + 1) * w + x + 1], bl = F[(y + 1) * w + x];
      const idx = (tl < level ? 1 : 0) | (tr < level ? 2 : 0) | (br < level ? 4 : 0) | (bl < level ? 8 : 0);
      if (idx === 0 || idx === 15) { continue; }
      const E = {
        T: () => ({ id: `h${x},${y}`, p: [x + lerpT(tl, tr), y] }),
        B: () => ({ id: `h${x},${y + 1}`, p: [x + lerpT(bl, br), y + 1] }),
        L: () => ({ id: `v${x},${y}`, p: [x, y + lerpT(tl, bl)] }),
        R: () => ({ id: `v${x + 1},${y}`, p: [x + 1, y + lerpT(tr, br)] }),
      };
      table[idx].forEach((pair) => {
        const a = E[pair[0]](), b = E[pair[1]]();
        segs.push({ a: a.id, b: b.id, pa: a.p, pb: b.p });
      });
    }
  }
  return chainSegs(segs);
}

function chainSegs(segs) {
  const byEdge = new Map();
  segs.forEach((s, i) => {
    [s.a, s.b].forEach((id) => {
      if (!byEdge.has(id)) { byEdge.set(id, []); }
      byEdge.get(id).push(i);
    });
  });
  const used = new Uint8Array(segs.length);
  const next = (id, cur) => {
    const list = byEdge.get(id);
    for (let k = 0; k < list.length; k++) { // noprotect
      if (list[k] !== cur && !used[list[k]]) { return list[k]; }
    }
    return -1;
  };
  const polys = [];
  for (let i = 0; i < segs.length; i++) { // noprotect
    if (used[i]) { continue; }
    used[i] = 1;
    const pts = [segs[i].pa, segs[i].pb];
    const startId = segs[i].a;
    let cur = i, id = segs[i].b;
    for (let guard = 0; guard <= segs.length; guard++) { // noprotect
      const j = next(id, cur);
      if (j < 0) { break; }
      used[j] = 1;
      const s = segs[j];
      if (s.a === id) { pts.push(s.pb); id = s.b; } else { pts.push(s.pa); id = s.a; }
      cur = j;
    }
    const closed = id === startId;
    if (closed) {
      pts.pop();
    } else {
      cur = i; id = startId;
      for (let guard = 0; guard <= segs.length; guard++) { // noprotect
        const j = next(id, cur);
        if (j < 0) { break; }
        used[j] = 1;
        const s = segs[j];
        if (s.a === id) { pts.unshift(s.pb); id = s.b; } else { pts.unshift(s.pa); id = s.a; }
        cur = j;
      }
    }
    polys.push({ pts, closed });
  }
  return polys;
}

// Parallel engraved lines whose thickness swells with darkness and tapers to points.
// Output polygons are all wound the same way so overlaps merge under the nonzero rule.
function engraveLayer(D, gw, gh, angleDeg, spacing, halfMax, dMin, out, tf) {
  const a = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
  const cx = gw / 2, cy = gh / 2, R = Math.hypot(gw, gh) / 2 + 1;
  const step = 1.5;
  let ts = [], ws = [];

  const emit = (o) => {
    if (ts.length >= 3) {
      let prof = [[ts[0] - step, 0]];
      for (let i = 0; i < ts.length; i++) { prof.push([ts[i], ws[i]]); } // noprotect
      prof.push([ts[ts.length - 1] + step, 0]);
      prof = rdp(prof, 0.08);
      const dense = [prof[0]];
      for (let i = 1; i < prof.length; i++) {         // keep long spans bendable by the warp // noprotect
        const p0 = prof[i - 1], p1 = prof[i];
        const parts = Math.ceil((p1[0] - p0[0]) / 8);
        for (let k = 1; k <= parts; k++) { // noprotect
          dense.push([lerpN(p0[0], p1[0], k / parts), lerpN(p0[1], p1[1], k / parts)]);
        }
      }
      const top = [], bot = [];
      for (let i = 0; i < dense.length; i++) { // noprotect
        const t = dense[i][0], w = dense[i][1];
        top.push(tf(cx + nx * (o + w) + dx * t, cy + ny * (o + w) + dy * t));
        bot.push(tf(cx + nx * (o - w) + dx * t, cy + ny * (o - w) + dy * t));
      }
      const poly = [];
      top.forEach((q) => { poly.push(q[0], q[1]); });
      for (let i = bot.length - 1; i >= 0; i--) { poly.push(bot[i][0], bot[i][1]); } // noprotect
      out.push(poly);
    }
    ts = []; ws = [];
  };

  for (let o = -R; o <= R; o += spacing) { // noprotect
    for (let t = -R; t <= R; t += step) { // noprotect
      const x = cx + nx * o + dx * t, y = cy + ny * o + dy * t;
      let w = -1;
      if (x >= 0 && x <= gw - 1 && y >= 0 && y <= gh - 1) {
        const d = sampleBilinear(D, gw, gh, x, y);
        if (d > dMin) { w = halfMax * Math.pow((d - dMin) / (1 - dMin), 0.7); }
      }
      if (w > 0.02) { ts.push(t); ws.push(w); } else { emit(o); }
    }
    emit(o);
  }
}

const OUTLINE_LEVELS = { 1: [0.5], 2: [0.35, 0.65], 3: [0.25, 0.5, 0.75], 4: [0.2, 0.4, 0.6, 0.8] };

function buildArt(gray, p) {
  const { gw, gh } = gray;
  const n = gw * gh;
  const k = MOTIF_UNITS / Math.max(gw, gh);
  const tf = (x, y) => {
    const q = warpPt(x, y);
    return [(q[0] - gw / 2) * k, (q[1] - gh / 2) * k];
  };
  const L = Float32Array.from(gray.L);

  // auto-levels
  const sorted = Float32Array.from(L).sort();
  const lo = sorted[Math.floor(n * 0.02)], hi = sorted[Math.floor(n * 0.98)];
  if (hi - lo > 0.05) {
    for (let i = 0; i < n; i++) { L[i] = clampN((L[i] - lo) / (hi - lo), 0, 1); } // noprotect
  }
  if (p.invert) {
    for (let i = 0; i < n; i++) { L[i] = 1 - L[i]; } // noprotect
  }
  // background removal
  if (p.cutout > 0.005) {
    const bgMask = cutoutMask(gray, p.cutout);
    for (let i = 0; i < n; i++) { L[i] += (1 - L[i]) * bgMask[i]; } // noprotect
  }
  // oval vignette
  if (p.vignette > 0) {
    const r0 = 1.5 - 0.95 * p.vignette, r1 = 2.0 - 1.0 * p.vignette;
    for (let y = 0; y < gh; y++) { // noprotect
      for (let x = 0; x < gw; x++) { // noprotect
        const nx = (x / (gw - 1) - 0.5) * 2, ny = (y / (gh - 1) - 0.5) * 2;
        const f = edgeFade(r0, r1, Math.hypot(nx, ny));
        L[y * gw + x] += (1 - L[y * gw + x]) * f;
      }
    }
  }

  // darkness map
  const Lh = boxBlur(boxBlur(L, gw, gh, 1), gw, gh, 1);
  const shift = (p.tone - 0.5) * 0.5;
  const D = new Float32Array(n);
  for (let i = 0; i < n; i++) { D[i] = clampN(1 - Lh[i] + shift, 0, 1); } // noprotect

  // 1. engraved hatching + cross-hatching
  const fillPolys = [];
  const sp = p.density;
  const half = sp * 0.5 * p.weight * 1.15;
  engraveLayer(D, gw, gh, p.angle, sp, half, 0.1, fillPolys, tf);
  if (p.cross > 0.01) {
    engraveLayer(D, gw, gh, p.angle + 65, sp * 1.15, half * 0.75, lerpN(0.9, 0.38, p.cross), fillPolys, tf);
  }

  // 2. stipple in the mid-tones
  const dots = [];
  if (p.stipple > 0.01) {
    const rng = mulberry32(1234);
    const st = 2.1;
    for (let y = 1; y < gh - 1; y += st) { // noprotect
      for (let x = 1; x < gw - 1; x += st) { // noprotect
        const px = x + (rng() - 0.5) * st * 0.9, py = y + (rng() - 0.5) * st * 0.9;
        if (px < 0 || py < 0 || px > gw - 1 || py > gh - 1) { continue; }
        const d = sampleBilinear(D, gw, gh, px, py);
        const pr = p.stipple * 0.9 * edgeFade(0.04, 0.22, d) * (1 - edgeFade(0.35, 0.75, d));
        if (rng() < pr) {
          const q = tf(px, py);
          dots.push(q[0], q[1]);
        }
      }
    }
  }

  // 3. fine contour outlines
  const outline = [];
  const levels = OUTLINE_LEVELS[p.outlines] || [];
  if (levels.length) {
    const Lc = boxBlur(boxBlur(L, gw, gh, 2), gw, gh, 2);
    levels.forEach((lv) => {
      traceContours(Lc, gw, gh, lv).forEach((poly) => {
        if (polyLength(poly.pts, poly.closed) < 8) { return; }
        const pts = simplifyPoly(poly, 0.2);
        if (pts.length < 2) { return; }
        const flat = [];
        pts.forEach((q) => { const t = tf(q[0], q[1]); flat.push(t[0], t[1]); });
        outline.push({ pts: flat, closed: poly.closed });
      });
    });
  }
  return { w: gw * k, h: gh * k, fill: fillPolys, outline, dots };
}

/* ───────────────────────── motifs ───────────────────────── */

function applyArt(m, art) {
  m.art = art;
  m.w = art.w; m.h = art.h;
  m.radius = Math.hypot(art.w, art.h) / 2;
  const pf = new Path2D();
  art.fill.forEach((poly) => {
    pf.moveTo(poly[0], poly[1]);
    for (let i = 2; i < poly.length; i += 2) { pf.lineTo(poly[i], poly[i + 1]); } // noprotect
    pf.closePath();
  });
  const po = new Path2D();
  art.outline.forEach((o) => {
    po.moveTo(o.pts[0], o.pts[1]);
    for (let i = 2; i < o.pts.length; i += 2) { po.lineTo(o.pts[i], o.pts[i + 1]); } // noprotect
    if (o.closed) { po.closePath(); }
  });
  const pd = new Path2D();
  for (let i = 0; i < art.dots.length; i += 2) { // noprotect
    pd.moveTo(art.dots[i], art.dots[i + 1]);
    pd.lineTo(art.dots[i] + 0.05, art.dots[i + 1]);
  }
  m.pFill = pf; m.pOutline = po; m.pDots = pd;
}

function addMotif(img, x, y, name) {
  const gray = imageToGray(img);
  const m = { id: nextId++, name, gray, params: { ...styleParams }, x, y, rot: 0, flip: false, pieces: null, regions: [],
              scale: (0.38 * Math.min(view.W, view.H)) / MOTIF_UNITS };
  applyArt(m, buildArt(gray, m.params));
  motifs.push(m);
  selectMotif(m);
  toast(`Added “${name}”`);
  artDirty = true;
}

function reprocess(m) {
  m.params = { ...styleParams };
  applyArt(m, buildArt(m.gray, m.params));
}


function selectMotif(m) {
  if (m !== selected) { highlightMode = false; menuOpen = false; selectedRegion = null; }
  selected = m;
  if (m) { styleParams = { ...m.params }; }
  needsDraw = true;
}


function duplicateSelected() {
  if (!selected) { return; }
  const c = { ...selected, id: nextId++, x: selected.x + 30, y: selected.y + 30, params: { ...selected.params },
              pieces: null, regions: [] };
  applyArt(c, c.art);                  // fresh, un-animated copy
  motifs.push(c);
  selectMotif(c);
  artDirty = true;
}

function deleteSelected() {
  if (!selected) { return; }
  selected.regions.forEach((r) => { stopVoice(r); });
  motifs = motifs.filter((m) => m !== selected);
  selectMotif(null);
  artDirty = true;
}

function wrapOffsets() {
  if (!view.wrap) { return [[0, 0]]; }
  const o = [];
  [-view.W, 0, view.W].forEach((ox) => {
    [-view.H, 0, view.H].forEach((oy) => { o.push([ox, oy]); });
  });
  return o;
}

function visibleOffsets(m) {
  return wrapOffsets().filter(([ox, oy]) => {
    const cx = m.x + ox, cy = m.y + oy, r = m.radius * m.scale;
    return cx + r > 0 && cx - r < view.W && cy + r > 0 && cy - r < view.H;
  });
}

function hitTest(px, py) {
  for (let i = motifs.length - 1; i >= 0; i--) { // noprotect
    const m = motifs[i];
    const offs = wrapOffsets();
    for (let j = 0; j < offs.length; j++) { // noprotect
      const dx = px - (m.x + offs[j][0]), dy = py - (m.y + offs[j][1]);
      const c = Math.cos(-m.rot), s = Math.sin(-m.rot);
      let lx = (dx * c - dy * s) / m.scale;
      const ly = (dx * s + dy * c) / m.scale;
      if (m.flip) { lx = -lx; }
      if (Math.abs(lx) > m.w / 2 || Math.abs(ly) > m.h / 2) { continue; }
      if (m.params.vignette > 0.3 && (lx / (m.w / 2)) ** 2 + (ly / (m.h / 2)) ** 2 > 1) { continue; }
      return m;
    }
  }
  return null;
}

/* ───────────────────────── rendering ───────────────────────── */

function paintMotifs(ctx) {
  ctx.fillStyle = view.ink;
  ctx.strokeStyle = view.ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  motifs.forEach((m) => {
    visibleOffsets(m).forEach(([ox, oy]) => {
      ctx.save();
      ctx.translate(m.x + ox, m.y + oy);
      ctx.rotate(m.rot);
      ctx.scale(m.flip ? -m.scale : m.scale, m.scale);
      ctx.fill(m.pFill);
      ctx.lineWidth = view.outlineW / m.scale;
      ctx.stroke(m.pOutline);
      ctx.lineWidth = view.dotW / m.scale;
      ctx.stroke(m.pDots);
      ctx.restore();
    });
  });
}

function paintArt(ctx) {
  ctx.fillStyle = view.paper;
  ctx.fillRect(0, 0, view.W, view.H);
  paintMotifs(ctx);
}

function renderArtCache() {
  const dpr = pixelDensity();
  if (!artCanvas) { artCanvas = document.createElement('canvas'); }
  artCanvas.width = Math.max(1, Math.round(view.W * vs * dpr));
  artCanvas.height = Math.max(1, Math.round(view.H * vs * dpr));
  const ctx = artCanvas.getContext('2d');
  ctx.setTransform(artCanvas.width / view.W, 0, 0, artCanvas.height / view.H, 0, 0);
  paintArt(ctx);
}

function layoutView() {
  const padX = IS_TOUCH ? 12 : ARTBOARD_PAD;
  const padT = IS_TOUCH ? SAFE.t + 42 + 28 : TOP_H + 34;
  const padB = IS_TOUCH ? SAFE.b + BAR_H + ROW_H + 30 : ARTBOARD_PAD;
  const availW = width - PANEL_W - 2 * padX, availH = height - padT - padB;
  vs = clampN(Math.min(availW / view.W, availH / view.H), 0.05, 2);
  vx = padX + (availW - view.W * vs) / 2;
  vy = padT + (availH - view.H * vs) / 2;
  PX0 = width - PANEL_W;
  const layoutKey = [vs, view.W, view.H, pixelDensity()].join('|');
  if (layoutKey !== lastLayoutKey) { lastLayoutKey = layoutKey; artDirty = true; }
}

const toArt = (sx, sy) => [(sx - vx) / vs, (sy - vy) / vs];

function toScreen(m, lx, ly) {
  const fx = m.flip ? -lx : lx;
  const c = Math.cos(m.rot), s = Math.sin(m.rot);
  return [vx + (m.x + (fx * c - ly * s) * m.scale) * vs, vy + (m.y + (fx * s + ly * c) * m.scale) * vs];
}

function handlePoints(m) {
  const hw = m.w / 2, hh = m.h / 2;
  const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map((c) => toScreen(m, c[0], c[1]));
  const center = toScreen(m, 0, 0);
  const tm = toScreen(m, 0, -hh);
  let ux = tm[0] - center[0], uy = tm[1] - center[1];
  const l = Math.hypot(ux, uy) || 1;
  ux /= l; uy /= l;
  return { corners, center, tm, rot: [tm[0] + ux * (IS_TOUCH ? 50 : 32), tm[1] + uy * (IS_TOUCH ? 50 : 32)] };
}

function handleAt(mx, my) {
  if (!selected) { return null; }
  const h = handlePoints(selected);
  if (Math.hypot(mx - h.rot[0], my - h.rot[1]) <= (IS_TOUCH ? 28 : 12)) { return { kind: 'rot' }; }
  for (let i = 0; i < 4; i++) { // noprotect
    const HIT = IS_TOUCH ? 24 : 10;
    if (Math.abs(mx - h.corners[i][0]) <= HIT && Math.abs(my - h.corners[i][1]) <= HIT) {
      return { kind: 'scale', i };
    }
  }
  return null;
}

function drawStage() {
  background(STAGE);
  const ctx = drawingContext;
  const bw = view.W * vs, bh = view.H * vs;
  ctx.fillStyle = view.paper;
  ctx.fillRect(vx, vy, bw, bh);
  if (artCanvas) { ctx.drawImage(artCanvas, vx, vy, bw, bh); }
  ctx.strokeStyle = STAGE_EDGE; ctx.lineWidth = 1;
  ctx.strokeRect(vx - 0.5, vy - 0.5, bw + 1, bh + 1);

  if (!IS_TOUCH) {
    noStroke(); fill(STAGE_TXT); textFont(MONO); textStyle(NORMAL); textSize(11); textAlign(LEFT, BOTTOM);
    text(`${view.W} × ${view.H} PX${view.wrap ? '  ·  SEAMLESS TILE' : ''}`, vx, vy - 8);
  }

  if (!motifs.length) {
    textAlign(CENTER, CENTER);
    fill(37, 50, 55, 150);
    textFont(SANS); textStyle(BOLD); textSize(24);
    text(IS_TOUCH ? 'Tap to add a photo' : 'Drop an image here', vx + bw / 2, vy + bh / 2 - 8);
    textFont(MONO); textStyle(NORMAL); textSize(11);
    text(IS_TOUCH ? 'IT WILL BE RE-ENGRAVED AS TOILE LINE ART' : '(OR DOUBLE-CLICK TO BROWSE) · RE-ENGRAVED AS TOILE LINE ART', vx + bw / 2, vy + bh / 2 + 20);
  }
  if (dropActive) {
    ctx.save();
    ctx.setLineDash([10, 7]);
    ctx.strokeStyle = POP;
    ctx.lineWidth = 3;
    ctx.strokeRect(vx + 4, vy + 4, bw - 8, bh - 8);
    ctx.restore();
  }
}

function drawSelection() {
  if (!selected) { return; }
  const ctx = drawingContext;
  const h = handlePoints(selected);
  ctx.save();
  ctx.strokeStyle = POP;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  h.corners.forEach((c, i) => { if (i === 0) { ctx.moveTo(c[0], c[1]); } else { ctx.lineTo(c[0], c[1]); } });
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(h.tm[0], h.tm[1]); ctx.lineTo(h.rot[0], h.rot[1]);
  ctx.stroke();
  ctx.fillStyle = P0; ctx.strokeStyle = P4; ctx.lineWidth = 1.2;
  const hs = IS_TOUCH ? 9 : 5;
  h.corners.forEach((c) => { ctx.fillRect(c[0] - hs, c[1] - hs, hs * 2, hs * 2); ctx.strokeRect(c[0] - hs, c[1] - hs, hs * 2, hs * 2); });
  ctx.beginPath(); ctx.arc(h.rot[0], h.rot[1], IS_TOUCH ? 12 : 6, 0, Math.PI * 2); ctx.fillStyle = POP; ctx.fill(); ctx.stroke();
  ctx.restore();
}

function toast(msg) { UI.toast = { msg, t: millis() }; needsDraw = true; }

function drawToast() {
  if (!UI.toast) { return; }
  const age = millis() - UI.toast.t;
  if (age > 3500) { UI.toast = null; return; }
  needsDraw = true;
  textFont(SANS); textSize(13); textAlign(CENTER, CENTER); textStyle(NORMAL);
  const w = textWidth(UI.toast.msg) + 36;
  const cx = (width - PANEL_W) / 2, cy = IS_TOUCH ? SAFE.t + 70 : height - 68;
  const a = age > 3000 ? 255 * (1 - (age - 3000) / 500) : 255;
  noStroke(); fill(37, 50, 55, a); rect(cx - w / 2, cy - 17, w, 34);
  fill(232, 132, 107, a); rect(cx - w / 2, cy - 17, 4, 34);
  fill(245, 255, 255, a); text(UI.toast.msg, cx + 2, cy + 1);
}

/* ───────────────────────── pieces, highlighted regions & animation ───────────────────────── */

const EFFECTS = [
  { id: 'fall', label: 'Simulate falling' },
  { id: 'rise', label: 'Simulate floating' },
  { id: 'dissolve', label: 'Simulate dissolve' },
];
const CLUMP_SIZE = { fall: 16, rise: 11, dissolve: 7 };   // local units: bigger = leaf-like clumps

function pathsFromPieces(list) {
  const pf = new Path2D(), po = new Path2D(), pd = new Path2D();
  let nF = 0, nL = 0, nD = 0;
  list.forEach((p) => {
    const q = p.pts;
    if (p.k === 'fill') {
      pf.moveTo(q[0], q[1]);
      for (let i = 2; i < q.length; i += 2) { pf.lineTo(q[i], q[i + 1]); } // noprotect
      pf.closePath(); nF++;
    } else if (p.k === 'line') {
      po.moveTo(q[0], q[1]);
      for (let i = 2; i < q.length; i += 2) { po.lineTo(q[i], q[i + 1]); } // noprotect
      nL++;
    } else {
      pd.moveTo(q[0], q[1]); pd.lineTo(q[0] + 0.05, q[1]); nD++;
    }
  });
  return { pFill: pf, pOutline: po, pDots: pd, nF, nL, nD };
}

// Chop the engraving into small pieces (hatch-line stretches, outline runs, stipple dots)
function buildPieces(m) {
  const pcs = [];
  const TARGET = 7;
  const mk = (k, pts) => {
    let sx = 0, sy = 0;
    for (let i = 0; i < pts.length; i += 2) { sx += pts[i]; sy += pts[i + 1]; } // noprotect
    const n = pts.length / 2;
    return { k, pts, cx: sx / n, cy: sy / n, region: null };
  };
  m.art.fill.forEach((poly) => {
    const n = poly.length / 4;                 // knots per side (top side, then bottom reversed)
    let start = 0, acc = 0;
    for (let i = 1; i < n; i++) { // noprotect
      acc += Math.hypot(poly[2 * i] - poly[2 * (i - 1)], poly[2 * i + 1] - poly[2 * (i - 1) + 1]);
      if (acc >= TARGET || i === n - 1) {
        const pts = [];
        for (let k = start; k <= i; k++) { pts.push(poly[2 * k], poly[2 * k + 1]); } // noprotect
        for (let k = i; k >= start; k--) { // noprotect
          const b = 2 * n - 1 - k;
          pts.push(poly[2 * b], poly[2 * b + 1]);
        }
        pcs.push(mk('fill', pts));
        start = i; acc = 0;
      }
    }
  });
  m.art.outline.forEach((o) => {
    const pts = o.pts.slice();
    if (o.closed) { pts.push(pts[0], pts[1]); }
    const count = pts.length / 2;
    for (let i = 0; i < count - 1; i += 7) { // noprotect
      pcs.push(mk('line', pts.slice(i * 2, Math.min(i + 8, count) * 2)));
    }
  });
  for (let i = 0; i < m.art.dots.length; i += 2) { // noprotect
    pcs.push(mk('dot', [m.art.dots[i], m.art.dots[i + 1]]));
  }
  return pcs;
}

function ensurePieces(m) { if (!m.pieces) { m.pieces = buildPieces(m); } }

function rebuildBase(m) {
  if (!m.pieces) { return; }
  Object.assign(m, pathsFromPieces(m.pieces.filter((p) => !p.region || !p.region.effect)));
}

function pointInPoly(poly, x, y) {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) { // noprotect
    const xi = poly[2 * i], yi = poly[2 * i + 1], xj = poly[2 * j], yj = poly[2 * j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) { inside = !inside; }
  }
  return inside;
}

function screenToLocal(m, sx, sy) {
  const a = toArt(sx, sy);
  const dx = a[0] - m.x, dy = a[1] - m.y;
  const c = Math.cos(-m.rot), s = Math.sin(-m.rot);
  let lx = (dx * c - dy * s) / m.scale;
  const ly = (dx * s + dy * c) / m.scale;
  if (m.flip) { lx = -lx; }
  return [lx, ly];
}

function motifWorld(m, lx, ly) {
  const fx = m.flip ? -lx : lx;
  const c = Math.cos(m.rot), s = Math.sin(m.rot);
  return [m.x + (fx * c - ly * s) * m.scale, m.y + (fx * s + ly * c) * m.scale];
}

function regionAt(m, lx, ly) {
  for (let i = m.regions.length - 1; i >= 0; i--) { // noprotect
    if (pointInPoly(m.regions[i].lasso, lx, ly)) { return m.regions[i]; }
  }
  return null;
}

function createRegion(m, lassoLocal) {
  ensurePieces(m);
  const inside = m.pieces.filter((p) => !p.region && pointInPoly(lassoLocal, p.cx, p.cy));
  if (!inside.length) { toast('Nothing highlighted — draw a loop around part of the image'); return null; }
  const lc = lassoCenter(lassoLocal);
  const r = { id: nextRegionId++, lasso: lassoLocal, pieces: inside, effect: null, clumps: [], t0: 0,
              sound: true, activity: 0, voice: null, cxl: lc[0], cyl: lc[1] };
  inside.forEach((p) => { p.region = r; });
  m.regions.push(r);
  return r;
}

function removeRegion(m, r) {
  stopVoice(r);
  r.pieces.forEach((p) => { p.region = null; });
  r.effect = null;
  m.regions = m.regions.filter((x) => x !== r);
  rebuildBase(m);
}

// Group a region's pieces into clumps (leaf-sized chunks that move together)
function buildClumps(r) {
  const C = CLUMP_SIZE[r.effect] || 12;
  const rng = mulberry32(r.id * 7919 + 13);
  const cells = new Map();
  r.pieces.forEach((p) => {
    const key2 = Math.floor(p.cx / C) + ',' + Math.floor(p.cy / C);
    let list = cells.get(key2);
    if (!list) { list = []; cells.set(key2, list); }
    list.push(p);
  });
  const ang = rng() * Math.PI * 2, ddx = Math.cos(ang), ddy = Math.sin(ang);
  const clumps = [];
  cells.forEach((list) => {
    let sx = 0, sy = 0;
    list.forEach((p) => { sx += p.cx; sy += p.cy; });
    const cx = sx / list.length, cy = sy / list.length;
    clumps.push({ cx, cy, ...pathsFromPieces(list), r1: rng(), r2: rng(), r3: rng(), r4: rng(),
                  proj: cx * ddx + cy * ddy, th: 0 });
  });
  let lo = Infinity, hi = -Infinity;
  clumps.forEach((c) => { lo = Math.min(lo, c.proj); hi = Math.max(hi, c.proj); });
  clumps.forEach((c) => { c.th = 0.7 * ((c.proj - lo) / ((hi - lo) || 1)) + 0.3 * c.r2; });
  r.clumps = clumps;
}

function applyEffect(id) {
  const m = selected, r = selectedRegion;
  menuOpen = false;
  needsDraw = true;
  if (!m || !r) { return; }
  if (id === 'clear') {
    removeRegion(m, r);
    selectedRegion = null;
  } else {
    r.effect = id;
    r.t0 = millis() / 1000;
    buildClumps(r);
    rebuildBase(m);
    if (r.sound) { ensureAudio(); }
    syncVoice(r);
  }
  artDirty = true;
}

function isAnimating() {
  return motifs.some((m) => m.regions.some((r) => r.effect));
}

// Closed-form state of one clump at time t (seconds since the effect started); null = not drawn
function clumpState(kind, c, t, w) {
  const REST = { dx: 0, dy: 0, ang: 0, alpha: 1, sc: 1 };
  if (kind === 'fall') {
    const delay = c.r1 * 7, v = 170 + c.r2 * 140;
    const tFall = (view.H * 1.25) / v, hold = 0.6 + c.r3 * 1.8, fade = 0.9;
    const P = delay + tFall + hold + fade;
    const tau = t % P;
    if (tau < delay) { return REST; }
    if (tau < delay + tFall) {
      const u = tau - delay;
      const dy = v * u - v * 0.5 * (1 - Math.exp(-u * 2));
      if (w[1] + dy > view.H + 80) { return null; }
      const grow = 1 - Math.exp(-u * 1.5);
      const dx = (25 + c.r1 * 45) * Math.sin(u * (1.2 + c.r2 * 1.2) + c.r3 * 6.283) * grow + (c.r4 - 0.5) * 20 * u;
      const ang = (c.r3 - 0.5) * 2.2 * u + 0.6 * Math.sin(u * 2.3 + c.r1 * 6);
      return { dx, dy, ang, alpha: 1, sc: 1 };
    }
    if (tau < P - fade) { return null; }
    return { dx: 0, dy: 0, ang: 0, alpha: (tau - (P - fade)) / fade, sc: 1 };
  }
  if (kind === 'rise') {
    const delay = c.r1 * 5, life = 4.5 + c.r2 * 4, hold = 0.4 + c.r3 * 1.5, fade = 1;
    const P = delay + life + hold + fade;
    const tau = t % P;
    if (tau < delay) { return REST; }
    if (tau < delay + life) {
      const u = tau - delay, f = u / life;
      const dy = -(22 + c.r4 * 38) * u;
      const dx = (18 + c.r1 * 30) * Math.sin(u * (0.8 + c.r2 * 0.8) + c.r3 * 6.283) + 6 * u;
      const ang = 0.25 * Math.sin(u * 1.1 + c.r4 * 6);
      const alpha = f < 0.25 ? 1 : Math.max(0, 1 - (f - 0.25) / 0.75);
      return { dx, dy, ang, alpha, sc: 1 - 0.15 * f };
    }
    if (tau < P - fade) { return null; }
    return { dx: 0, dy: 0, ang: 0, alpha: (tau - (P - fade)) / fade, sc: 1 };
  }
  // dissolve: sweeps across the region, then reforms
  const P = 9, tau = t % P;
  let p = 0;
  if (tau < 3.8) { p = tau / 3.8; } else if (tau < 4.8) { p = 1; } else if (tau < 8) { p = 1 - (tau - 4.8) / 3.2; }
  const u = clampN((p - c.th * 0.72) / 0.28, 0, 1);
  const e = u * u * (3 - 2 * u);
  if (e > 0.995) { return null; }
  return { dx: e * (c.r1 - 0.3) * 60, dy: -e * (8 + c.r2 * 40), ang: e * (c.r3 - 0.5) * 1.6, alpha: 1 - e, sc: 1 - 0.5 * e };
}


// Draws every animated clump in artboard coordinates. timeOf(region) = seconds into its effect.
function paintClumps(ctx, timeOf, track) {
  ctx.fillStyle = view.ink; ctx.strokeStyle = view.ink;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  motifs.forEach((m) => {
    m.regions.forEach((r) => {
      if (!r.effect) { return; }
      const t = timeOf(r);
      let moving = 0;
      r.clumps.forEach((c) => {
        const w = motifWorld(m, c.cx, c.cy);
        const st = clumpState(r.effect, c, t, w);
        if (st && (st.dx || st.dy || st.ang || st.alpha < 1)) { moving++; }
        if (!st || st.alpha <= 0.01) { return; }
        const s = m.scale * st.sc;
        ctx.save();
        ctx.globalAlpha = Math.min(1, st.alpha);
        ctx.translate(w[0] + st.dx, w[1] + st.dy);
        ctx.rotate(m.rot + st.ang);
        ctx.scale(m.flip ? -s : s, s);
        ctx.translate(-c.cx, -c.cy);
        if (c.nF) { ctx.fill(c.pFill); }
        ctx.lineWidth = view.outlineW / s;
        if (c.nL) { ctx.stroke(c.pOutline); }
        ctx.lineWidth = view.dotW / s;
        if (c.nD) { ctx.stroke(c.pDots); }
        ctx.restore();
      });
      if (track) { r.activity = moving / Math.max(1, r.clumps.length); }
    });
  });
}

function drawAnimated() {
  if (!isAnimating()) { return; }
  const ctx = drawingContext;
  const now = millis() / 1000;
  ctx.save();
  ctx.translate(vx, vy);
  ctx.scale(vs, vs);
  ctx.beginPath(); ctx.rect(0, 0, view.W, view.H); ctx.clip();
  paintClumps(ctx, (r) => now - r.t0, true);
  ctx.restore();
}

function drawRegions() {
  const ctx = drawingContext;
  const trace = (pts) => {
    ctx.beginPath();
    pts.forEach((q, i) => { if (i === 0) { ctx.moveTo(q[0], q[1]); } else { ctx.lineTo(q[0], q[1]); } });
    ctx.closePath();
  };
  if (selected) {
    selected.regions.forEach((r) => {
      const pts = [];
      for (let i = 0; i < r.lasso.length; i += 2) { pts.push(toScreen(selected, r.lasso[i], r.lasso[i + 1])); } // noprotect
      const isSel = r === selectedRegion;
      ctx.save();
      trace(pts);
      ctx.fillStyle = isSel ? 'rgba(232,132,107,.18)' : 'rgba(232,132,107,.07)';
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = isSel ? POP : 'rgba(232,132,107,.6)';
      ctx.lineWidth = isSel ? 1.8 : 1.2;
      ctx.stroke();
      ctx.restore();
    });
  }
  if (dragState && dragState.type === 'lasso') {
    ctx.save();
    trace(dragState.pts);
    ctx.fillStyle = 'rgba(232,132,107,.22)'; ctx.fill();
    ctx.strokeStyle = POP; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  }
}

/* ── dropdown toolbar beside the selected image ── */

const hitR = (px, py, r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;



function toolbarRects() {
  if (!selected) { return null; }
  if (IS_TOUCH) {
    const x0 = 8 + SAFE.l, W = width - 16 - SAFE.l - SAFE.r, gap = 6;
    const bw = (W - 2 * gap) / 3;
    const y = height - SAFE.b - BAR_H - 6 - 8 - ROW_H;
    const none = { x: -99, y: -99, w: 0, h: 0 };
    const tb = { hl: { x: x0, y, w: bw, h: ROW_H }, fx: { x: x0 + bw + gap, y, w: bw, h: ROW_H },
                 snd: { x: x0 + 2 * (bw + gap), y, w: bw, h: ROW_H }, gif: none, items: [], all: { x: x0, y, w: W, h: ROW_H } };
    if (menuOpen) {
      const n = EFFECTS.length + 1;
      for (let i = 0; i < n; i++) { tb.items.push({ x: x0, y: y - 8 - (n - i) * 46, w: W, h: 42 }); } // noprotect
      tb.all = { x: x0, y: tb.items[0].y, w: W, h: y + ROW_H - tb.items[0].y };
    }
    return tb;
  }
  const h = handlePoints(selected);
  let minX = Infinity, maxX = -Infinity, minY = Infinity;
  h.corners.concat([h.rot]).forEach((c) => {
    minX = Math.min(minX, c[0]); maxX = Math.max(maxX, c[0]); minY = Math.min(minY, c[1]);
  });
  const W = 190;
  let x = maxX + 20;
  if (x + W > width - 8) { x = minX - 20 - W; }
  x = clampN(x, 8, width - W - 8);
  const y = clampN(minY, 8, Math.max(8, height - 250));
  const tb = { hl: { x, y, w: W, h: 32 }, fx: { x, y: y + 38, w: W, h: 32 }, snd: { x, y: y + 76, w: W, h: 32 },
               gif: { x, y: y + 114, w: W, h: 32 }, items: [], all: { x, y, w: W, h: 146 } };
  if (menuOpen) {
    for (let i = 0; i < EFFECTS.length + 1; i++) { tb.items.push({ x, y: y + 74 + i * 30, w: W, h: 28 }); } // noprotect
    tb.all.h = 74 + (EFFECTS.length + 1) * 30;
  }
  return tb;
}

function effectName(r) {
  const e = EFFECTS.find((x) => x.id === r.effect);
  return e ? e.label.replace('Simulate ', '') : 'none';
}

function tbButton(r, label, active, enabled, kind) {
  const ov = !IS_TOUCH && enabled && hitR(pointer.x, pointer.y, r);
  const k = !enabled ? 'off' : (kind || (active ? 'dark' : 'sec'));
  let bg, fg, st = null;
  if (k === 'pri') { bg = ov ? POP_HI : POP; fg = P4; }
  else if (k === 'dark') { bg = ov ? INK_HI : P4; fg = P0; }
  else if (k === 'off') { bg = SOFT_HOV; fg = OFF_TXT; }
  else { bg = ov ? P1 : P0; fg = P4; st = P4; }
  strokeWeight(1);
  if (st) { stroke(st); } else { noStroke(); }
  fill(bg);
  rect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  noStroke(); fill(fg);
  textFont(MONO); textStyle(NORMAL); textSize(r.w < 80 ? 10.5 : (IS_TOUCH ? 12 : 11));
  textAlign(IS_TOUCH ? CENTER : LEFT, CENTER);
  text(String(label).toUpperCase(), IS_TOUCH ? r.x + r.w / 2 : r.x + 12, r.y + r.h / 2 + 1);
}

function drawToolbar() {
  const tb = toolbarRects();
  if (!tb) { return; }
  textFont(MONO); textStyle(NORMAL); textSize(IS_TOUCH ? 12 : 11);
  if (!IS_TOUCH) {
    stroke(P4); strokeWeight(1); fill(P0);
    rect(tb.all.x - 6.5, tb.all.y - 6.5, tb.all.w + 13, tb.all.h + 13);
  }
  tbButton(tb.hl, IS_TOUCH ? (highlightMode ? '✎ Draw loop…' : '✎ Highlight') : (highlightMode ? '✎  Drag around a section…' : '✎  Highlight a section'), highlightMode, true);
  const has = !!selectedRegion;
  tbButton(tb.fx, has ? (IS_TOUCH ? `${effectName(selectedRegion)} ▾` : `Animation: ${effectName(selectedRegion)}  ▾`) : 'Animation ▾', menuOpen, has);
  const canSnd = has && !!selectedRegion.effect;
  tbButton(tb.snd, `♪ Sound ${canSnd && selectedRegion.sound ? 'on' : 'off'}`, canSnd && selectedRegion.sound, canSnd);
  if (!IS_TOUCH) { tbButton(tb.gif, gifBusy ? '↓ Rendering GIF…' : '↓ Export GIF', false, isAnimating() && !gifBusy); }
  if (menuOpen) {
    const labels = EFFECTS.map((e) => e.label).concat(['Stop & remove highlight']);
    tb.items.forEach((r, i) => {
      const cur = i < EFFECTS.length && selectedRegion && selectedRegion.effect === EFFECTS[i].id;
      const hov = !IS_TOUCH && hitR(pointer.x, pointer.y, r);
      stroke(P4); strokeWeight(1); fill(hov ? P1 : P0); rect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      noStroke(); fill(i === EFFECTS.length ? POP_LO : P4); textAlign(IS_TOUCH ? CENTER : LEFT, CENTER);
      textFont(MONO); textSize(IS_TOUCH ? 12 : 11);
      text(((cur ? '✓ ' : '') + labels[i]).toUpperCase(), IS_TOUCH ? r.x + r.w / 2 : r.x + 12, r.y + r.h / 2 + 1);
    });
  }
}

/* ───────────────────────── generated sound (Web Audio — no audio files, nothing to license) ───────────────────────── */

let audio = null;
let muted = false;
let lastTickT = 0;
const PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];

function ensureAudio() {
  if (!audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { return null; }
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp);
    comp.connect(ctx.destination);
    // 3 s of pink-ish noise, the raw material for rustle, wind and shimmer
    const len = Math.floor(ctx.sampleRate * 3);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) { // noprotect
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    audio = { ctx, master, noise: buf };
  }
  if (audio.ctx.state === 'suspended') { audio.ctx.resume(); }
  return audio;
}

function toggleMute() {
  muted = !muted;
  if (audio) { audio.master.gain.setTargetAtTime(muted ? 0 : 0.8, audio.ctx.currentTime, 0.05); }
  toast(muted ? 'All sound muted (M to unmute)' : 'Sound unmuted');
}

function lassoCenter(l) {
  let sx = 0, sy = 0;
  const n = l.length / 2;
  for (let i = 0; i < l.length; i += 2) { sx += l[i]; sy += l[i + 1]; } // noprotect
  return [sx / n, sy / n];
}

function stopVoice(r) {
  const v = r.voice;
  r.voice = null;
  if (!v || !audio) { return; }
  const t = audio.ctx.currentTime;
  v.gain.gain.cancelScheduledValues(t);
  v.gain.gain.setTargetAtTime(0, t, 0.05);
  setTimeout(() => {
    try { v.src.stop(); if (v.lfo) { v.lfo.stop(); } } catch (err) { /* already stopped */ }
  }, 500);
}

// continuous "bed" for the region: leaves = airy crackle, floating = wind, dissolve = high hiss
function syncVoice(r) {
  stopVoice(r);
  if (!r.effect || !r.sound) { return; }
  const a = ensureAudio();
  if (!a) { return; }
  const ctx = a.ctx;
  const src = ctx.createBufferSource();
  src.buffer = a.noise; src.loop = true;
  const filt = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  let lfo = null;
  if (r.effect === 'fall') {
    filt.type = 'bandpass'; filt.frequency.value = 3800; filt.Q.value = 0.5;
  } else if (r.effect === 'rise') {
    filt.type = 'lowpass'; filt.frequency.value = 650; filt.Q.value = 0.7;
    lfo = ctx.createOscillator();
    lfo.frequency.value = 0.23;
    const lg = ctx.createGain();
    lg.gain.value = 300;
    lfo.connect(lg); lg.connect(filt.frequency);
    lfo.start();
  } else {
    filt.type = 'highpass'; filt.frequency.value = 6500; filt.Q.value = 0.7;
  }
  src.connect(filt); filt.connect(gain);
  let panner = null;
  if (ctx.createStereoPanner) {
    panner = ctx.createStereoPanner();
    gain.connect(panner); panner.connect(a.master);
  } else {
    gain.connect(a.master);
  }
  src.start(0, Math.random() * 2);
  r.voice = { src, gain, lfo, panner };
}

function outNode(a, panner) {
  if (a.ctx.createStereoPanner) {
    const p = a.ctx.createStereoPanner();
    p.pan.value = panner;
    p.connect(a.master);
    return p;
  }
  return a.master;
}

function crinkle(a, panner, level) {            // one dry-leaf crackle
  const ctx = a.ctx, t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = a.noise;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = 2500 + Math.random() * 5000; f.Q.value = 1.5 + Math.random() * 2;
  const g = ctx.createGain();
  const dur = 0.03 + Math.random() * 0.07;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(level, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(outNode(a, panner));
  src.start(t, Math.random() * 2);
  src.stop(t + dur + 0.02);
}

function chime(a, panner, level) {              // soft bell from a pentatonic scale
  const ctx = a.ctx, t = ctx.currentTime;
  const base = PENTA[Math.floor(Math.random() * PENTA.length)];
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(level, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
  g.connect(outNode(a, panner));
  [[1, 1], [2.01, 0.25], [3.97, 0.08]].forEach((pr) => {
    const o = ctx.createOscillator();
    o.type = 'sine'; o.frequency.value = base * pr[0];
    const og = ctx.createGain();
    og.gain.value = pr[1];
    o.connect(og); og.connect(g);
    o.start(t); o.stop(t + 2.3);
  });
}

function ping(a, panner, level) {               // tiny glassy sparkle
  const ctx = a.ctx, t = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = 'sine'; o.frequency.value = 2200 + Math.random() * 4800;
  const g = ctx.createGain();
  const dur = 0.08 + Math.random() * 0.1;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(level, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(outNode(a, panner));
  o.start(t); o.stop(t + dur + 0.02);
}

function poisson(lambda) {
  const lim = Math.exp(-lambda);
  let k = 0, prod = Math.random();
  while (prod > lim && k < 6) { k++; prod *= Math.random(); } // noprotect
  return k;
}

function tickAudio() {
  const now = millis() / 1000;
  const dt = Math.min(0.1, now - lastTickT);
  lastTickT = now;
  if (!audio) { return; }
  motifs.forEach((m) => {
    m.regions.forEach((r) => {
      if (!r.effect || !r.sound || !r.voice) { return; }
      const act = Math.min(1, (r.activity || 0) * (r.effect === 'fall' ? 2.2 : 1.6));
      const t = audio.ctx.currentTime;
      const bed = r.effect === 'fall' ? 0.22 : r.effect === 'rise' ? 0.3 : 0.09;
      r.voice.gain.gain.setTargetAtTime(act * bed, t, 0.08);
      const w = motifWorld(m, r.cxl, r.cyl);
      const panX = clampN((w[0] / view.W) * 2 - 1, -0.8, 0.8);
      if (r.voice.panner) { r.voice.panner.pan.value = panX; }
      if (r.effect === 'fall') {
        const n = poisson(act * 28 * dt);
        for (let i = 0; i < n; i++) { crinkle(audio, panX, 0.15 + 0.25 * Math.random() * act); } // noprotect
      } else if (r.effect === 'rise') {
        const n = poisson(act * 0.9 * dt);
        for (let i = 0; i < n; i++) { chime(audio, panX, 0.16); } // noprotect
      } else {
        const n = poisson(act * 40 * dt);
        for (let i = 0; i < n; i++) { ping(audio, panX, 0.08); } // noprotect
      }
    });
  });
}

function toggleSound() {
  const r = selectedRegion;
  if (!r || !r.effect) { toast('Choose an animation first'); return; }
  r.sound = !r.sound;
  if (r.sound) { ensureAudio(); }
  syncVoice(r);
  toast(r.sound ? 'Sound on' : 'Sound off');
}

/* ───────────────────────── GIF export ───────────────────────── */

let gifBusy = false;
let gifProgress = 0;
const GIF_SECONDS = 9, GIF_FPS = IS_TOUCH ? 10 : 15, GIF_MAX_PX = IS_TOUCH ? 320 : 480, GIF_COLORS = 64;

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Standard variable-width GIF LZW
function lzwEncode(px, minCode) {
  const clear = 1 << minCode, eoi = clear + 1;
  const out = [];
  let cur = 0, nbits = 0;
  let codeSize = minCode + 1, maxcode = (1 << codeSize) - 1, next = eoi + 1;
  const dict = new Map();
  const emit = (code, isClear) => {
    cur |= code << nbits;
    nbits += codeSize;
    while (nbits >= 8) { out.push(cur & 255); cur >>>= 8; nbits -= 8; } // noprotect
    if (isClear) {
      codeSize = minCode + 1; maxcode = (1 << codeSize) - 1; next = eoi + 1; dict.clear();
    } else if (next > maxcode && codeSize < 12) {
      codeSize++;
      maxcode = codeSize === 12 ? 4096 : (1 << codeSize) - 1;
    }
  };
  emit(clear, true);
  let prefix = px[0];
  for (let i = 1; i < px.length; i++) { // noprotect
    const k = px[i], key = prefix * 256 + k, found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
    } else {
      emit(prefix, false);
      if (next < 4096) { dict.set(key, next++); } else { emit(clear, true); }
      prefix = k;
    }
  }
  emit(prefix, false);
  emit(eoi, false);
  if (nbits > 0) { out.push(cur & 255); }
  return out;
}

function gifHeader(w, h, palette) {
  const b = [];
  const put16 = (v) => { b.push(v & 255, (v >> 8) & 255); };
  const putStr = (txt) => { for (let i = 0; i < txt.length; i++) { b.push(txt.charCodeAt(i)); } }; // noprotect
  putStr('GIF89a');
  put16(w); put16(h);
  b.push(0xF0 | (Math.log2(GIF_COLORS) - 1), 0, 0);       // global colour table
  palette.forEach((c) => { b.push(c[0], c[1], c[2]); });
  b.push(0x21, 0xFF, 0x0B);                                // loop forever
  putStr('NETSCAPE2.0');
  b.push(3, 1, 0, 0, 0);
  return new Uint8Array(b);
}

function gifFrame(px, w, h, delayCs) {
  const b = [];
  const put16 = (v) => { b.push(v & 255, (v >> 8) & 255); };
  b.push(0x21, 0xF9, 4, 0x04); put16(delayCs); b.push(0, 0);
  b.push(0x2C); put16(0); put16(0); put16(w); put16(h); b.push(0);
  const minCode = Math.log2(GIF_COLORS);
  b.push(minCode);
  const data = lzwEncode(px, minCode);
  for (let i = 0; i < data.length; i += 255) { // noprotect
    const n = Math.min(255, data.length - i);
    b.push(n);
    for (let k = 0; k < n; k++) { b.push(data[i + k]); } // noprotect
  }
  b.push(0);
  return new Uint8Array(b);
}

async function exportGIF() {
  if (gifBusy) { return; }
  if (!isAnimating()) { toast('Add an animation first (Highlight a section → pick an animation)'); return; }
  gifBusy = true; gifProgress = 0; needsDraw = true;
  try {
    const scale = Math.min(1, GIF_MAX_PX / Math.max(view.W, view.H));
    const w = Math.max(2, Math.round(view.W * scale)), h = Math.max(2, Math.round(view.H * scale));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    // everything is paper, ink, or a blend of the two → a 64-step paper→ink ramp is the whole palette
    const paper = hexToRgb(view.paper), ink = hexToRgb(view.ink);
    const palette = [];
    for (let i = 0; i < GIF_COLORS; i++) { // noprotect
      const t = i / (GIF_COLORS - 1);
      palette.push([0, 1, 2].map((c) => Math.round(paper[c] + (ink[c] - paper[c]) * t)));
    }
    const dr = ink[0] - paper[0], dg = ink[1] - paper[1], db = ink[2] - paper[2];
    const den = dr * dr + dg * dg + db * db || 1;
    const total = GIF_SECONDS * GIF_FPS;
    const parts = [gifHeader(w, h, palette)];
    const px = new Uint8Array(w * h);
    // One frame per timer tick (no loop at all, so the editor's loop protection can't cut the export short)
    const renderFrame = (f) => {
      const tt = f / GIF_FPS;
      ctx.setTransform(w / view.W, 0, 0, h / view.H, 0, 0);
      paintArt(ctx);
      paintClumps(ctx, () => tt, false);
      const d = ctx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < px.length; i++) { // noprotect
        const o = i * 4;
        const t = ((d[o] - paper[0]) * dr + (d[o + 1] - paper[1]) * dg + (d[o + 2] - paper[2]) * db) / den;
        px[i] = Math.round(clampN(t, 0, 1) * (GIF_COLORS - 1));
      }
      parts.push(gifFrame(px, w, h, Math.round(100 / GIF_FPS)));
      gifProgress = (f + 1) / total;
      needsDraw = true;
    };
    let frames = 0;
    await new Promise((resolve, reject) => {
      const step = () => {
        try {
          renderFrame(frames);
          frames++;
          if (frames >= total) { resolve(); } else { setTimeout(step, 0); }
        } catch (e) { reject(e); }
      };
      step();
    });
    parts.push(new Uint8Array([0x3B]));
    const blob = new Blob(parts, { type: 'image/gif' });
    saveBlob(blob, 'toile-animation.gif');
    console.log('GIF frames:', frames, 'bytes:', blob.size);
    toast(`Exported toile-animation.gif (${frames} frames, ${w}×${h}, ${Math.round(blob.size / 1024)} KB)`);
  } catch (err) {
    console.error(err);
    toast('GIF export failed: ' + err.message);
  } finally {
    gifBusy = false;
    needsDraw = true;
  }
}

function drawGifProgress() {
  if (!gifBusy) { return; }
  noStroke(); fill(37, 50, 55, 170); rect(0, 0, width, height);
  const w = Math.min(320, width - 80), x = (width - w) / 2, y = height / 2;
  stroke(P4); strokeWeight(1); fill(P0); rect(x - 20.5, y - 46.5, w + 41, 98);
  noStroke(); fill(P4); textFont(MONO); textStyle(NORMAL); textSize(12); textAlign(CENTER, CENTER);
  text(`RENDERING GIF…  ${Math.round(gifProgress * 100)}%`, width / 2, y - 20);
  fill(P1); rect(x, y + 6, w, 10);
  fill(POP); rect(x, y + 6, Math.max(4, w * gifProgress), 10);
}

/* ───────────────────────── always-visible export buttons (top-right) ───────────────────────── */

function topButtons() {
  const w = 132, h = 34, y = (TOP_H - h) / 2;
  return { gif: { x: width - w - 32, y, w, h }, svg: { x: width - 2 * w - 40, y, w, h } };
}

function drawTopButtons() {
  if (IS_TOUCH) { drawActionBar(); return; }
  const tb = topButtons();
  tbButton(tb.svg, '↓ Export SVG', false, motifs.length > 0, 'sec');
  tbButton(tb.gif, gifBusy ? '↓ Rendering…' : '↓ Export GIF', false, isAnimating() && !gifBusy, 'pri');
}

/* ───────────────────────── hint text (not a control) ───────────────────────── */

function drawHeader() {
  const h = IS_TOUCH ? SAFE.t + 42 : TOP_H;
  noStroke(); fill(P1); rect(0, 0, width, h);
  stroke(P4); strokeWeight(1); line(0, h - 0.5, width, h - 0.5);
  const x = IS_TOUCH ? 16 : 32;
  noStroke(); fill(POP);
  if (IS_TOUCH) {
    rect(x, SAFE.t + 15, 10, 10);
    textFont(SANS); textStyle(BOLD); textSize(17); fill(P4); textAlign(LEFT, CENTER);
    text('Toile wallpaper maker', x + 18, SAFE.t + 21);
  } else {
    rect(x, 20, 12, 12);
    textFont(SANS); textStyle(BOLD); textSize(24); fill(P4); textAlign(LEFT, CENTER);
    text('Toile wallpaper maker', x + 22, 26);
    textFont(MONO); textStyle(NORMAL); textSize(11); fill(P3);
    text('DROP IMAGES · ENGRAVE AS TOILE · ANIMATE · EXPORT SVG / GIF', x, 54);
  }
}

function drawHint() {
  if (IS_TOUCH) { return; }
  noStroke(); fill(STAGE_TXT); textFont(MONO); textStyle(NORMAL); textSize(11); textAlign(CENTER, CENTER);
  text('DROP IMAGES · CLICK ONE, THEN DRAG · CORNERS RESIZE · ROUND HANDLE ROTATES', width / 2, height - 30);
  text('HIGHLIGHT → ANIMATE · M MUTE · S SVG · G GIF · D COPY · DELETE REMOVE', width / 2, height - 14);
}

/* ───────────────────────── p5 lifecycle & input ───────────────────────── */

function setup() {
  try { setupMain(); } catch (err) { showFatal('setup: ' + err.message + '\n' + (err.stack || '')); }
}

function setupMain() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;600;700&display=swap';
  link.onload = () => {
    Promise.all(['400 16px "IBM Plex Sans"', '700 16px "IBM Plex Sans"', '400 16px "IBM Plex Mono"'].map((f) => document.fonts.load(f)))
      .then(() => { needsDraw = true; }).catch(() => {});
  };
  document.head.appendChild(link);
  document.body.style.background = STAGE;
  readSafeArea();
  cnv = createCanvas(window.innerWidth, window.innerHeight);
  attachPointerEvents();
  pixelDensity(Math.min(2, window.devicePixelRatio || 1));
  frameRate(60);

  fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'image/*'; fileInput.multiple = true;
  fileInput.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.appendChild(fileInput);
  fileInput.addEventListener('change', () => {
    handleFiles(fileInput.files, view.W / 2, view.H / 2);
    fileInput.value = '';
  });

  window.addEventListener('orientationchange', () => { setTimeout(windowResized, 250); });

  window.addEventListener('dragenter', (e) => { e.preventDefault(); dropActive = true; needsDraw = true; });
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('dragleave', (e) => { if (e.relatedTarget === null) { dropActive = false; needsDraw = true; } });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dropActive = false; needsDraw = true;
    let [ax, ay] = toArt(e.clientX, e.clientY);
    if (e.clientX >= PX0 && PX0 > 0) { ax = view.W / 2; ay = view.H / 2; }
    handleFiles(e.dataTransfer.files, clampN(ax, 0, view.W), clampN(ay, 0, view.H));
  });

  document.addEventListener('visibilitychange', () => {
    if (!audio) { return; }
    if (document.hidden) { audio.ctx.suspend(); } else if (!muted) { audio.ctx.resume(); }
  });

  cnv.elt.addEventListener('dblclick', () => { if (IS_TOUCH) { return; } if (!hitTest(...toArt(pointer.x, pointer.y))) { fileInput.click(); } });

  cnv.elt.addEventListener('wheel', (e) => {
    e.preventDefault();
    const d = e.deltaY || e.deltaX;
    if (selected) {
      if (e.shiftKey) {
        selected.rot += d * 0.003;
      } else {
        selected.scale = clampN(selected.scale * Math.exp(-d * 0.0015), 0.05, (3 * Math.max(view.W, view.H)) / MOTIF_UNITS);
      }
      artDirty = true;
    }
    needsDraw = true;
  }, { passive: false });
}

function windowResized() {
  readSafeArea();
  resizeCanvas(window.innerWidth, window.innerHeight);
  needsDraw = true;
}

function draw() {
  try { drawMain(); } catch (err) { showFatal('draw: ' + err.message + '\n' + (err.stack || '').split('\n').slice(0, 3).join('\n')); noLoop(); }
}

function drawMain() {
  if (!needsDraw) { return; }
  needsDraw = false;
  layoutView();
  if (artDirty) { renderArtCache(); artDirty = false; }
  drawStage();
  drawHeader();
  drawAnimated();
  tickAudio();
  drawSelection();
  drawRegions();
  drawToolbar();
  drawTopButtons();
  drawHint();
  drawToast();
  drawGifProgress();
  drawShareSheet();
  if (artDirty || isAnimating() || gifBusy || (dragState && dragState.type === 'lasso')) { needsDraw = true; }
}


/* ───────────────────────── touch + mouse input (pointer events) ───────────────────────── */

const pointers = new Map();     // active pointers: id → {x, y}
let pending = null;             // touch: button pressed, fires when the finger lifts on it
let pinch = null;               // two-finger gesture on the selected motif
let skipSingle = false;         // after a pinch, ignore the remaining finger until it lifts
let downIsTouch = false;
let shareFile = null;           // {blob, name, type} waiting for the Save / Share button (touch)

const NO_RECT = { x: -99, y: -99, w: 0, h: 0 };

function actionBar() {
  const n = 6, gap = 6;
  const x0 = 8 + SAFE.l, W = width - 16 - SAFE.l - SAFE.r;
  const bw = (W - gap * (n - 1)) / n;
  const y = height - SAFE.b - BAR_H - 6;
  const defs = [
    { id: 'add', label: '+ Photo', kind: 'pri', on: true, run: () => { fileInput.click(); } },
    { id: 'dup', label: 'Copy', on: !!selected, run: () => { duplicateSelected(); artDirty = true; needsDraw = true; } },
    { id: 'del', label: 'Delete', on: !!selected, run: () => { deleteSelected(); artDirty = true; needsDraw = true; } },
    { id: 'snd', label: muted ? '♪ Muted' : '♪ Sound', on: true, run: () => { toggleMute(); } },
    { id: 'svg', label: 'SVG', on: motifs.length > 0, run: () => { exportSVG(); } },
    { id: 'gif', label: gifBusy ? '…' : 'GIF', on: isAnimating() && !gifBusy, run: () => { exportGIF(); } }
  ];
  return defs.map((d, i) => ({ ...d, r: { x: x0 + i * (bw + gap), y, w: bw, h: BAR_H } }));
}

function drawActionBar() {
  const bar = actionBar();
  bar.forEach((b) => { tbButton(b.r, b.label, false, b.on, b.kind); });
}

function shareRects() {
  const w = Math.min(320, width - 48), h = 190;
  const x = (width - w) / 2, y = (height - h) / 2;
  return { card: { x, y, w, h }, go: { x: x + 20, y: y + h - 112, w: w - 40, h: 46 }, close: { x: x + 20, y: y + h - 56, w: w - 40, h: 40 } };
}

function drawShareSheet() {
  if (!shareFile) { return; }
  const r = shareRects();
  noStroke(); fill(37, 50, 55, 170); rect(0, 0, width, height);
  stroke(P4); strokeWeight(1); fill(P0); rect(r.card.x + 0.5, r.card.y + 0.5, r.card.w - 1, r.card.h - 1);
  noStroke(); fill(POP); rect(r.card.x, r.card.y, 5, r.card.h);
  fill(P4); textFont(SANS); textStyle(BOLD); textSize(17); textAlign(CENTER, CENTER);
  text(shareFile.name.endsWith('.gif') ? 'Your GIF is ready' : 'Your SVG is ready', width / 2, r.card.y + 28);
  textFont(MONO); textStyle(NORMAL); textSize(10.5); fill(P3);
  text(shareFile.name.endsWith('.gif') ? 'CHOOSE “SAVE IMAGE” TO ADD TO PHOTOS' : 'CHOOSE “SAVE TO FILES” TO KEEP IT', width / 2, r.card.y + 54);
  tbButton(r.go, 'Save / Share', false, true, 'pri');
  tbButton(r.close, 'Close', false, true, 'sec');
}

function deliverFile() {
  const f = shareFile;
  if (!f) { return; }
  const file = new File([f.blob], f.name, { type: f.type });
  const fallback = () => {
    const url = URL.createObjectURL(f.blob);
    const w = window.open(url, '_blank');
    if (!w) {
      const a = document.createElement('a');
      a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    }
    shareFile = null; needsDraw = true;
    setTimeout(() => { URL.revokeObjectURL(url); }, 60000);
  };
  if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: f.name }).then(() => { shareFile = null; needsDraw = true; }).catch((err) => {
      if (!err || err.name !== 'AbortError') { fallback(); }
    });
  } else {
    fallback();
  }
}

// Every pressable thing, in priority order. Returns { rect, run } or null.
function uiActionAt(mx, my) {
  if (shareFile) {
    const s = shareRects();
    if (hitR(mx, my, s.go)) { return { rect: s.go, run: deliverFile }; }
    if (hitR(mx, my, s.close)) { return { rect: s.close, run: () => { shareFile = null; } }; }
    return { rect: NO_RECT, run: () => {} };
  }
  if (IS_TOUCH) {
    const bar = actionBar();
    for (let i = 0; i < bar.length; i++) { // noprotect
      if (hitR(mx, my, bar[i].r)) { return { rect: bar[i].r, run: bar[i].on ? bar[i].run : () => {} }; }
    }
  } else {
    const topB = topButtons();
    if (hitR(mx, my, topB.svg)) { return { rect: topB.svg, run: exportSVG }; }
    if (hitR(mx, my, topB.gif)) { return { rect: topB.gif, run: exportGIF }; }
  }
  const tb = toolbarRects();
  if (tb) {
    if (menuOpen) {
      for (let i = 0; i < tb.items.length; i++) { // noprotect
        if (hitR(mx, my, tb.items[i])) { return { rect: tb.items[i], run: () => { applyEffect(i < EFFECTS.length ? EFFECTS[i].id : 'clear'); } }; }
      }
    }
    if (hitR(mx, my, tb.hl)) {
      return { rect: tb.hl, run: () => {
        highlightMode = !highlightMode; menuOpen = false;
        if (highlightMode && IS_TOUCH) { toast('Draw a loop around a section with your finger'); }
      } };
    }
    if (hitR(mx, my, tb.fx)) {
      return { rect: tb.fx, run: () => { if (selectedRegion) { menuOpen = !menuOpen; } else { toast('Highlight a section first'); } } };
    }
    if (hitR(mx, my, tb.snd)) { return { rect: tb.snd, run: toggleSound }; }
    if (hitR(mx, my, tb.gif)) { return { rect: tb.gif, run: exportGIF }; }
  }
  if (IS_TOUCH && !motifs.length) {
    const r = { x: vx, y: vy, w: view.W * vs, h: view.H * vs };
    if (hitR(mx, my, r)) { return { rect: r, run: () => { fileInput.click(); } }; }
  }
  return null;
}

function onDown(mx, my) {
  if (gifBusy) { return; }
  needsDraw = true;
  const act = uiActionAt(mx, my);
  if (act) {
    if (downIsTouch) { pending = act; } else { act.run(); }
    return;
  }
  const tb = toolbarRects();
  if (menuOpen) { menuOpen = false; }
  if (tb && hitR(mx, my, tb.all)) { return; }

  if (highlightMode && selected) {
    dragState = { type: 'lasso', pts: [[mx, my]] };
    return;
  }
  const hnd = handleAt(mx, my);
  if (hnd && selected) {
    const c = handlePoints(selected).center;
    if (hnd.kind === 'scale') {
      dragState = { type: 'scale', m: selected, c, d0: Math.max(4, Math.hypot(mx - c[0], my - c[1])), s0: selected.scale };
    } else {
      dragState = { type: 'rot', m: selected, c };
    }
    return;
  }
  const a = toArt(mx, my);
  const m = hitTest(a[0], a[1]);
  if (m) {
    if (m !== selected) { selectMotif(m); }
    dragState = { type: 'move', m, gx: m.x - a[0], gy: m.y - a[1] };
    const lp = screenToLocal(m, mx, my);
    selectedRegion = regionAt(m, lp[0], lp[1]);
  } else {
    selectMotif(null);
    dragState = null;
  }
}

function onDrag(mx, my, shift) {
  needsDraw = true;
  if (!dragState) { return; }
  if (dragState.type === 'lasso') {
    const last = dragState.pts[dragState.pts.length - 1];
    if (Math.hypot(mx - last[0], my - last[1]) > 3) { dragState.pts.push([mx, my]); }
    return;
  }
  const m = dragState.m;
  if (dragState.type === 'move') {
    const a = toArt(mx, my);
    m.x = a[0] + dragState.gx;
    m.y = a[1] + dragState.gy;
  } else if (dragState.type === 'scale') {
    const d = Math.hypot(mx - dragState.c[0], my - dragState.c[1]);
    m.scale = clampN(dragState.s0 * d / dragState.d0, 0.05, (3 * Math.max(view.W, view.H)) / MOTIF_UNITS);
  } else if (dragState.type === 'rot') {
    let r = Math.atan2(my - dragState.c[1], mx - dragState.c[0]) + Math.PI / 2;
    if (shift) { r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12); }
    m.rot = r;
  }
  artDirty = true;
}

function onUp(mx, my) {
  if (pending) {
    const p = pending;
    pending = null;
    if (hitR(mx, my, p.rect)) { p.run(); }
    dragState = null;
    needsDraw = true;
    return;
  }
  if (dragState && dragState.type === 'lasso' && selected) {
    const pts = dragState.pts;
    dragState = null;
    if (pts.length >= 4) {
      const local = [];
      pts.forEach((q) => { const l = screenToLocal(selected, q[0], q[1]); local.push(l[0], l[1]); });
      const r = createRegion(selected, local);
      if (r) {
        selectedRegion = r;
        menuOpen = true;
        highlightMode = false;
        toast('Section highlighted — choose an animation');
      }
    } else {
      toast('Drag a loop around the part you want to animate');
    }
  }
  dragState = null;
  needsDraw = true;
}

function startPinch() {
  pending = null;
  dragState = null;
  pinch = null;
  if (!selected) { return; }
  const p = Array.from(pointers.values());
  const a = p[0], b = p[1];
  const am = toArt((a.x + b.x) / 2, (a.y + b.y) / 2);
  pinch = {
    m: selected, d0: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)), a0: Math.atan2(b.y - a.y, b.x - a.x),
    s0: selected.scale, r0: selected.rot, gx: selected.x - am[0], gy: selected.y - am[1]
  };
}

function updatePinch() {
  if (!pinch) { return; }
  const p = Array.from(pointers.values());
  const a = p[0], b = p[1];
  const m = pinch.m;
  m.scale = clampN(pinch.s0 * Math.hypot(b.x - a.x, b.y - a.y) / pinch.d0, 0.05, (3 * Math.max(view.W, view.H)) / MOTIF_UNITS);
  m.rot = pinch.r0 + (Math.atan2(b.y - a.y, b.x - a.x) - pinch.a0);
  const am = toArt((a.x + b.x) / 2, (a.y + b.y) / 2);
  m.x = am[0] + pinch.gx;
  m.y = am[1] + pinch.gy;
  artDirty = true; needsDraw = true;
}

function onHover() {          // desktop mouse only
  needsDraw = true;
  let c = 'default';
  const tb = toolbarRects();
  const topB = topButtons();
  if ((tb && hitR(pointer.x, pointer.y, tb.all)) || hitR(pointer.x, pointer.y, topB.svg) || hitR(pointer.x, pointer.y, topB.gif)) {
    c = 'pointer';
  } else if (highlightMode) {
    c = 'crosshair';
  } else {
    const h = handleAt(pointer.x, pointer.y);
    if (h) {
      c = h.kind === 'rot' ? 'grab' : 'nwse-resize';
    } else {
      const a = toArt(pointer.x, pointer.y);
      if (hitTest(a[0], a[1])) { c = 'move'; }
    }
  }
  cnv.elt.style.cursor = c;
}

function attachPointerEvents() {
  const el = cnv.elt;
  const local = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) { return; }
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const p = local(e);
    pointers.set(e.pointerId, p);
    pointer.x = p.x; pointer.y = p.y;
    downIsTouch = e.pointerType !== 'mouse';
    if (pointers.size === 1) {
      skipSingle = false;
      onDown(p.x, p.y);
    } else if (pointers.size === 2) {
      startPinch();
      skipSingle = true;
    }
  });
  el.addEventListener('pointermove', (e) => {
    const p = local(e);
    pointer.x = p.x; pointer.y = p.y;
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse') { onHover(); }
      return;
    }
    pointers.set(e.pointerId, p);
    if (pointers.size >= 2) { updatePinch(); } else if (!skipSingle) { onDrag(p.x, p.y, e.shiftKey); }
  });
  const end = (e) => {
    if (!pointers.has(e.pointerId)) { return; }
    const p = local(e);
    pointers.delete(e.pointerId);
    pointer.x = p.x; pointer.y = p.y;
    if (pointers.size === 0) {
      pinch = null;
      if (skipSingle) { skipSingle = false; dragState = null; pending = null; needsDraw = true; } else { onUp(p.x, p.y); }
    } else if (pointers.size === 1) {
      pinch = null; dragState = null; pending = null; needsDraw = true;
    }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', (e) => { pending = null; end(e); });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); });
  // iOS Safari: stop page pinch-zoom / rubber-band scrolling
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((n) => { document.addEventListener(n, (e) => { e.preventDefault(); }); });
  document.addEventListener('touchmove', (e) => { e.preventDefault(); }, { passive: false });
}

function readSafeArea() {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;' +
    'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(d);
  const cs = getComputedStyle(d);
  SAFE.t = parseFloat(cs.paddingTop) || 0; SAFE.r = parseFloat(cs.paddingRight) || 0;
  SAFE.b = parseFloat(cs.paddingBottom) || 0; SAFE.l = parseFloat(cs.paddingLeft) || 0;
  d.remove();
}

function keyPressed(e) {
  if (e && (e.metaKey || e.ctrlKey)) { return; }
  if (key === 's' || key === 'S') { exportSVG(); return false; }
  if (key === 'm' || key === 'M') { toggleMute(); return false; }
  if (key === 'g' || key === 'G') { exportGIF(); return false; }
  if (!selected) { return; }
  let handled = true;
  switch (key) {
    case 'h': case 'H': highlightMode = !highlightMode; menuOpen = false; break;
    case 'd': case 'D': duplicateSelected(); break;
    case 'Delete': case 'Backspace': deleteSelected(); break;
    case 'Escape':
      if (highlightMode || menuOpen) { highlightMode = false; menuOpen = false; } else { selectMotif(null); }
      break;
    default: handled = false;
  }
  if (handled) {
    artDirty = true; needsDraw = true;
    return false;
  }
}

/* ───────────────────────── files & export ───────────────────────── */

function handleFiles(files, x, y) {
  const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
  if (!list.length) { toast('That doesn’t look like an image file'); return; }
  list.forEach((f, i) => {
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => { addMotif(img, x + i * 40, y + i * 40, f.name); URL.revokeObjectURL(url); };
    img.onerror = () => { toast(`Couldn’t read “${f.name}” (try PNG, JPG, GIF, WebP or SVG)`); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

function saveBlob(blob, filename) {
  if (IS_TOUCH) { shareFile = { blob, name: filename, type: blob.type || 'application/octet-stream' }; needsDraw = true; return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function buildSVG() {
  const f = (n) => String(Math.round(n * 100) / 100);
  const { W, H } = view;
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  out.push('<title>Toile wallpaper</title>');
  out.push(`<defs><clipPath id="artboard"><rect width="${W}" height="${H}"/></clipPath></defs>`);
  if (view.bg) { out.push(`<rect id="paper" width="${W}" height="${H}" fill="${view.paper}"/>`); }
  out.push('<g id="motifs" clip-path="url(#artboard)">');

  motifs.forEach((m) => {
    const cosR = Math.cos(m.rot), sinR = Math.sin(m.rot);
    visibleOffsets(m).forEach(([ox, oy]) => {
      const xf = (x, y) => {
        const lx = (m.flip ? -x : x) * m.scale, ly = y * m.scale;
        return `${f(lx * cosR - ly * sinR + m.x + ox)} ${f(lx * sinR + ly * cosR + m.y + oy)}`;
      };
      const sfx = (ox || oy ? `-wrap${ox / W + 1}${oy / H + 1}` : '');
      const id = `${m.id}${sfx}`;
      let fd = '';
      m.art.fill.forEach((p) => {
        fd += 'M' + xf(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) { fd += 'L' + xf(p[i], p[i + 1]); } // noprotect
        fd += 'Z';
      });
      let od = '';
      m.art.outline.forEach((o) => {
        od += 'M' + xf(o.pts[0], o.pts[1]);
        for (let i = 2; i < o.pts.length; i += 2) { od += 'L' + xf(o.pts[i], o.pts[i + 1]); } // noprotect
        if (o.closed) { od += 'Z'; }
      });
      let dd = '';
      for (let i = 0; i < m.art.dots.length; i += 2) { dd += 'M' + xf(m.art.dots[i], m.art.dots[i + 1]) + 'h.05'; } // noprotect
      out.push(`<g id="motif-${id}">`);
      if (fd) { out.push(`<path id="engraving-${id}" fill="${view.ink}" stroke="none" d="${fd}"/>`); }
      if (od) { out.push(`<path id="outlines-${id}" fill="none" stroke="${view.ink}" stroke-width="${view.outlineW}" stroke-linecap="round" stroke-linejoin="round" d="${od}"/>`); }
      if (dd) { out.push(`<path id="stipple-${id}" fill="none" stroke="${view.ink}" stroke-width="${view.dotW}" stroke-linecap="round" d="${dd}"/>`); }
      out.push('</g>');
    });
  });
  out.push('</g>', '</svg>');
  return out.join('\n');
}

function exportSVG() {
  if (!motifs.length) { toast('Nothing to export yet — drop an image first'); return; }
  const svg = buildSVG();
  saveBlob(new Blob([svg], { type: 'image/svg+xml' }), 'toile-wallpaper.svg');
  toast(`Exported toile-wallpaper.svg (${Math.round(svg.length / 1024)} KB)`);
}
