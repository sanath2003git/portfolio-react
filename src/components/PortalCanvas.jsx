import { useEffect, useRef } from "react";
import "./PortalCanvas.css";

const MAX_PORTALS = 4;
const MAX_PARTICLES = 150;
const OPENING_DURATION = 0.44;
const ACTIVE_DURATION = 5.6;
const FADING_DURATION = 1.25;
const REDUCED_HOLD_DURATION = 2.4;
const REDUCED_FADE_DURATION = 0.7;

const INTERACTIVE_SELECTOR =
  'a, button, input, textarea, select, [role="button"], .hero-buttons';

// Marching squares lookup table: edges 0=top, 1=right, 2=bottom, 3=left
const MS_CASES = [
  [],
  [[3, 2]],
  [[2, 1]],
  [[3, 1]],
  [[1, 0]],
  [
    [3, 0],
    [1, 2],
  ],
  [[2, 0]],
  [[3, 0]],
  [[0, 3]],
  [[0, 2]],
  [
    [0, 1],
    [2, 3],
  ],
  [[0, 1]],
  [[1, 3]],
  [[1, 2]],
  [[2, 3]],
  [],
];

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOutCubic(t) {
  const inv = 1 - t;
  return 1 - inv * inv * inv;
}

function easeInOutQuad(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function distSq(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-6) {
    return { d2: wx * wx + wy * wy, cx: ax, cy: ay };
  }
  const t = clamp((wx * vx + wy * vy) / lenSq, 0, 1);
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return { d2: dx * dx + dy * dy, cx, cy };
}

function resamplePolyline(points, spacing) {
  if (points.length < 2) return points.slice();
  const out = [{ x: points[0].x, y: points[0].y }];
  let carry = 0;

  for (let i = 1; i < points.length; i++) {
    let ax = points[i - 1].x;
    let ay = points[i - 1].y;
    const bx = points[i].x;
    const by = points[i].y;
    let segLen = Math.hypot(bx - ax, by - ay);
    if (segLen < 1e-4) continue;

    while (carry + segLen >= spacing) {
      const need = spacing - carry;
      const t = need / segLen;
      const nx = ax + (bx - ax) * t;
      const ny = ay + (by - ay) * t;
      out.push({ x: nx, y: ny });
      ax = nx;
      ay = ny;
      segLen -= need;
      carry = 0;
    }
    carry += segLen;
  }

  const last = points[points.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last.x - tail.x, last.y - tail.y) > 2) {
    out.push({ x: last.x, y: last.y });
  }
  return out;
}

function resampleClosedLoop(points, count) {
  if (points.length < 3) return points.slice();
  const cum = [0];
  let total = 0;

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    total += Math.hypot(b.x - a.x, b.y - a.y);
    cum.push(total);
  }
  if (total < 1e-3) return points.slice();

  const resampled = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const target = (k / count) * total;
    while (seg < points.length - 1 && cum[seg + 1] < target) {
      seg++;
    }
    const segStart = cum[seg];
    const segEnd = cum[seg + 1];
    const span = segEnd - segStart;
    const t = span > 1e-5 ? (target - segStart) / span : 0;
    const a = points[seg];
    const b = points[(seg + 1) % points.length];
    resampled.push({
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
    });
  }
  return resampled;
}

function computePolygonArea(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function ensureCCW(pts) {
  if (computePolygonArea(pts) < 0) {
    return pts.slice().reverse();
  }
  return pts;
}

function computeNormals(contour) {
  const n = contour.length;
  const normals = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = contour[(i - 1 + n) % n];
    const next = contour[(i + 1) % n];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    // For CCW polygon in screen space (y down), outward normal is (-ty, tx)
    // Wait: check direction: if x right, y down, CCW means area > 0 ->
    // Wait: bottom (0,10) -> right (10,10) -> top (10,0):
    // area = (0*10 - 10*10) + (10*0 - 10*10) + ... < 0 for visual CCW!
    // Regardless, test against centroid below so normals ALWAYS point outward.
    normals[i] = { x: ty / len, y: -tx / len };
  }
  return normals;
}

function extractMarchingSquaresLoop(points, minX, minY, maxX, maxY, expandR) {
  const pad = expandR + 14;
  const x0 = minX - pad;
  const y0 = minY - pad;
  const width = maxX - minX + pad * 2;
  const height = maxY - minY + pad * 2;
  const cols = 42;
  const rows = 42;
  const dx = width / cols;
  const dy = height / rows;

  const grid = new Float32Array((cols + 1) * (rows + 1));
  const segCount = points.length - 1;

  for (let iy = 0; iy <= rows; iy++) {
    const py = y0 + iy * dy;
    for (let ix = 0; ix <= cols; ix++) {
      const px = x0 + ix * dx;
      let bestD2 = Infinity;
      for (let s = 0; s < segCount; s++) {
        const a = points[s];
        const b = points[s + 1];
        const { d2 } = pointToSegmentDistSq(px, py, a.x, a.y, b.x, b.y);
        if (d2 < bestD2) bestD2 = d2;
      }
      grid[iy * (cols + 1) + ix] = expandR - Math.sqrt(bestD2);
    }
  }

  const edgePoints = new Map();
  const adjacency = new Map();

  function addEdgeLink(keyA, ptA, keyB, ptB) {
    if (!edgePoints.has(keyA)) edgePoints.set(keyA, ptA);
    if (!edgePoints.has(keyB)) edgePoints.set(keyB, ptB);
    if (!adjacency.has(keyA)) adjacency.set(keyA, []);
    if (!adjacency.has(keyB)) adjacency.set(keyB, []);
    adjacency.get(keyA).push(keyB);
    adjacency.get(keyB).push(keyA);
  }

  function interpEdge(ix, iy, edge) {
    const stride = cols + 1;
    const vTL = grid[iy * stride + ix];
    const vTR = grid[iy * stride + (ix + 1)];
    const vBR = grid[(iy + 1) * stride + (ix + 1)];
    const vBL = grid[(iy + 1) * stride + ix];

    const cx = x0 + ix * dx;
    const cy = y0 + iy * dy;

    if (edge === 0) {
      const denom = vTR - vTL;
      const t = Math.abs(denom) > 1e-5 ? clamp(-vTL / denom, 0.02, 0.98) : 0.5;
      return { key: `${ix},${iy},h`, pt: { x: cx + t * dx, y: cy } };
    }
    if (edge === 1) {
      const denom = vBR - vTR;
      const t = Math.abs(denom) > 1e-5 ? clamp(-vTR / denom, 0.02, 0.98) : 0.5;
      return { key: `${ix + 1},${iy},v`, pt: { x: cx + dx, y: cy + t * dy } };
    }
    if (edge === 2) {
      const denom = vBL - vBR;
      const t = Math.abs(denom) > 1e-5 ? clamp(-vBR / denom, 0.02, 0.98) : 0.5;
      return { key: `${ix},${iy + 1},h`, pt: { x: cx + (1 - t) * dx, y: cy + dy } };
    }
    const denom = vTL - vBL;
    const t = Math.abs(denom) > 1e-5 ? clamp(-vBL / denom, 0.02, 0.98) : 0.5;
    return { key: `${ix},${iy},v`, pt: { x: cx, y: cy + (1 - t) * dy } };
  }

  for (let iy = 0; iy < rows; iy++) {
    const stride = cols + 1;
    for (let ix = 0; ix < cols; ix++) {
      const vTL = grid[iy * stride + ix];
      const vTR = grid[iy * stride + (ix + 1)];
      const vBR = grid[(iy + 1) * stride + (ix + 1)];
      const vBL = grid[(iy + 1) * stride + ix];

      const mask =
        (vTL > 0 ? 8 : 0) |
        (vTR > 0 ? 4 : 0) |
        (vBR > 0 ? 2 : 0) |
        (vBL > 0 ? 1 : 0);

      const pairs = MS_CASES[mask];
      if (!pairs.length) continue;

      for (let p = 0; p < pairs.length; p++) {
        const [eA, eB] = pairs[p];
        const a = interpEdge(ix, iy, eA);
        const b = interpEdge(ix, iy, eB);
        addEdgeLink(a.key, a.pt, b.key, b.pt);
      }
    }
  }

  const visited = new Set();
  let bestLoop = null;

  for (const startKey of adjacency.keys()) {
    if (visited.has(startKey)) continue;
    const loop = [];
    let current = startKey;
    let prev = null;

    while (current && !visited.has(current)) {
      visited.add(current);
      loop.push(edgePoints.get(current));
      const neighbors = adjacency.get(current) || [];
      let next = null;
      for (let i = 0; i < neighbors.length; i++) {
        const cand = neighbors[i];
        if (cand !== prev && !visited.has(cand)) {
          next = cand;
          break;
        }
      }
      prev = current;
      current = next;
    }

    if (loop.length >= 6 && (!bestLoop || loop.length > bestLoop.length)) {
      bestLoop = loop;
    }
  }

  return bestLoop;
}

function buildPortalGeometry(rawPoints) {
  const simplified = resamplePolyline(rawPoints, 11);
  if (simplified.length < 3) return null;

  let totalLength = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < simplified.length; i++) {
    const p = simplified[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      totalLength += Math.hypot(
        p.x - simplified[i - 1].x,
        p.y - simplified[i - 1].y
      );
    }
  }

  if (totalLength < 34) return null;

  const bboxW = maxX - minX;
  const bboxH = maxY - minY;
  const bboxDiag = Math.hypot(bboxW, bboxH) || 1;
  const first = simplified[0];
  const last = simplified[simplified.length - 1];
  const startToEnd = Math.hypot(last.x - first.x, last.y - first.y);

  // Detect whether the user drew an open slash/arc vs a closed/star/zigzag shape
  const isComplex =
    startToEnd < totalLength * 0.48 || totalLength > bboxDiag * 1.48;

  let contour;
  let origins;
  let isRift = false;
  let uParams = null;

  if (!isComplex) {
    // Mode A: Pointed dimensional rift expanding perpendicular to the drawn stroke
    isRift = true;
    const spine = resamplePolyline(simplified, Math.max(8, totalLength / 32));
    const m = spine.length;
    const maxHalfW = clamp(totalLength * 0.23, 34, 112);

    const upper = [];
    const lower = [];
    const upperOrigin = [];
    const lowerOrigin = [];
    const upperU = [];
    const lowerU = [];

    for (let i = 0; i < m; i++) {
      const u = m > 1 ? i / (m - 1) : 0.5;
      const pPrev = spine[Math.max(0, i - 1)];
      const pNext = spine[Math.min(m - 1, i + 1)];
      const tx = pNext.x - pPrev.x;
      const ty = pNext.y - pPrev.y;
      const len = Math.hypot(tx, ty) || 1;
      const nx = -ty / len;
      const ny = tx / len;

      const halfW = maxHalfW * Math.pow(Math.sin(Math.PI * u), 0.78);
      upper.push({
        x: spine[i].x + nx * halfW,
        y: spine[i].y + ny * halfW,
      });
      lower.push({
        x: spine[i].x - nx * halfW,
        y: spine[i].y - ny * halfW,
      });
      upperOrigin.push({ x: spine[i].x, y: spine[i].y });
      lowerOrigin.push({ x: spine[i].x, y: spine[i].y });
      upperU.push(u);
      lowerU.push(u);
    }

    contour = [...upper, ...lower.slice(1, -1).reverse()];
    origins = [...upperOrigin, ...lowerOrigin.slice(1, -1).reverse()];
    uParams = [...upperU, ...lowerU.slice(1, -1).reverse()];
  } else {
    // Mode B: Arbitrary irregular hull via local distance field + Marching Squares
    const strokeForField =
      simplified.length > 36
        ? resamplePolyline(simplified, totalLength / 34)
        : simplified;
    const expandR = clamp(bboxDiag * 0.17, 24, 56);
    const loop = extractMarchingSquaresLoop(
      strokeForField,
      minX,
      minY,
      maxX,
      maxY,
      expandR
    );

    if (loop && loop.length >= 10) {
      contour = ensureCCW(resampleClosedLoop(loop, 72));
    } else {
      // Safe fallback ellipse around bounding box center
      const cx0 = (minX + maxX) * 0.5;
      const cy0 = (minY + maxY) * 0.5;
      const rx0 = Math.max(bboxW * 0.5 + 24, 42);
      const ry0 = Math.max(bboxH * 0.5 + 24, 42);
      contour = [];
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        contour.push({
          x: cx0 + Math.cos(a) * rx0,
          y: cy0 + Math.sin(a) * ry0,
        });
      }
    }

    origins = contour.map((pt) => {
      let bestD2 = Infinity;
      let bestX = pt.x;
      let bestY = pt.y;
      for (let s = 0; s < strokeForField.length - 1; s++) {
        const a = strokeForField[s];
        const b = strokeForField[s + 1];
        const hit = pointToSegmentDistSq(pt.x, pt.y, a.x, a.y, b.x, b.y);
        if (hit.d2 < bestD2) {
          bestD2 = hit.d2;
          bestX = hit.cx;
          bestY = hit.cy;
        }
      }
      return { x: bestX, y: bestY };
    });
  }

  // Compute centroid and principal axes for swirling vortex orientation
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < contour.length; i++) {
    cx += contour[i].x;
    cy += contour[i].y;
  }
  cx /= contour.length;
  cy /= contour.length;

  let avgRadius = 0;
  let maxRadius = 0;
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;

  for (let i = 0; i < contour.length; i++) {
    const dx = contour[i].x - cx;
    const dy = contour[i].y - cy;
    const r = Math.hypot(dx, dy);
    avgRadius += r;
    if (r > maxRadius) maxRadius = r;
    sumXX += dx * dx;
    sumYY += dy * dy;
    sumXY += dx * dy;
  }
  avgRadius /= contour.length;

  const axisAngle = 0.5 * Math.atan2(2 * sumXY, sumXX - sumYY);
  const cosA = Math.cos(axisAngle);
  const sinA = Math.sin(axisAngle);
  let majorExtent = 0;
  let minorExtent = 0;
  for (let i = 0; i < contour.length; i++) {
    const dx = contour[i].x - cx;
    const dy = contour[i].y - cy;
    const u = Math.abs(dx * cosA + dy * sinA);
    const v = Math.abs(-dx * sinA + dy * cosA);
    if (u > majorExtent) majorExtent = u;
    if (v > minorExtent) minorExtent = v;
  }

  const normals = computeNormals(contour);
  // Verify normals point outward relative to centroid
  let outwardDot = 0;
  for (let i = 0; i < contour.length; i++) {
    outwardDot +=
      (contour[i].x - cx) * normals[i].x + (contour[i].y - cy) * normals[i].y;
  }
  if (outwardDot < 0) {
    for (let i = 0; i < normals.length; i++) {
      normals[i].x = -normals[i].x;
      normals[i].y = -normals[i].y;
    }
  }

  // Edge jitter amplitudes (tapered at pointed tips for rifts)
  const amps = contour.map((_, i) => {
    if (isRift && uParams) {
      const tipFade = Math.pow(Math.sin(Math.PI * uParams[i]), 0.5);
      return clamp(avgRadius * 0.085, 3.5, 9) * tipFade;
    }
    return clamp(avgRadius * 0.095, 4, 10.5);
  });

  // Pre-seed interior swirling wisps
  const interiorMotes = Array.from({ length: 18 }, (_, i) => ({
    angle: (i / 18) * Math.PI * 2 + Math.random() * 0.4,
    radiusFrac: 0.18 + Math.random() * 0.72,
    speed: (0.7 + Math.random() * 0.85) * (Math.random() > 0.15 ? 1 : -0.6),
    size: 1 + Math.random() * 1.8,
    alpha: 0.35 + Math.random() * 0.5,
  }));

  // Pre-seed inner nebula cloud offsets
  const clouds = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2 + Math.random() * 0.4;
    return {
      angle: a,
      distFrac: 0.46 + Math.random() * 0.25,
      sizeFrac: 0.34 + Math.random() * 0.18,
      speed: (i % 2 === 0 ? 1 : -1) * (0.18 + Math.random() * 0.16),
      tint: i % 2 === 0 ? "13, 110, 253" : "59, 130, 246",
    };
  });

  return {
    id: Math.random().toString(36).slice(2),
    contour,
    origins,
    normals,
    amps,
    cx,
    cy,
    avgRadius: Math.max(avgRadius, 28),
    maxRadius: Math.max(maxRadius, 36),
    axisAngle,
    majorExtent: Math.max(majorExtent, 32),
    minorExtent: Math.max(minorExtent, 22),
    seed: Math.random() * 100,
    rotation: Math.random() * Math.PI * 2,
    age: 0,
    phase: "opening", // opening -> active -> fading
    fadeStartAge: null,
    sparkAccum: 0,
    interiorMotes,
    clouds,
  };
}

function getJaggedRimPoints(portal, openT, scale, time, reducedMotion) {
  const { contour, origins, normals, amps, cx, cy, seed } = portal;
  const n = contour.length;
  const pts = new Array(n);
  const tick = reducedMotion ? 0 : Math.floor(time * 22) * 0.48 + time * 1.6;
  const jitterScale = reducedMotion ? 0.28 : 1;

  for (let i = 0; i < n; i++) {
    const baseX = lerp(origins[i].x, contour[i].x, openT);
    const baseY = lerp(origins[i].y, contour[i].y, openT);
    const sx = cx + (baseX - cx) * scale;
    const sy = cy + (baseY - cy) * scale;

    const wave =
      0.52 * Math.sin(i * 1.85 + tick * 1.9 + seed) +
      0.32 * Math.cos(i * 4.1 - tick * 2.8 + seed * 1.7) +
      0.16 * Math.sin(i * 7.9 + tick * 3.7);
    const disp = amps[i] * (0.35 + 0.65 * openT) * jitterScale * wave;

    pts[i] = {
      x: sx + normals[i].x * disp,
      y: sy + normals[i].y * disp,
    };
  }
  return pts;
}

function traceClosedPath(ctx, pts) {
  if (!pts.length) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();
}

function drawActiveStroke(ctx, points, time) {
  if (points.length < 2) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalCompositeOperation = "lighter";

  const buildSmoothStroke = () => {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length - 1; i++) {
      const mx = (points[i].x + points[i + 1].x) * 0.5;
      const my = (points[i].y + points[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(points[i].x, points[i].y, mx, my);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
  };

  // Outer blue energy bloom
  buildSmoothStroke();
  ctx.strokeStyle = "rgba(13, 110, 253, 0.24)";
  ctx.lineWidth = 18;
  ctx.stroke();

  // Mid electric halo
  buildSmoothStroke();
  ctx.strokeStyle = "rgba(59, 130, 246, 0.62)";
  ctx.lineWidth = 7;
  ctx.stroke();

  // Crisp white-hot core
  buildSmoothStroke();
  ctx.strokeStyle = "rgba(248, 250, 252, 0.96)";
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Subtle flare at pointer tip
  const tip = points[points.length - 1];
  const pulse = 1 + 0.14 * Math.sin(time * 18);
  const tipGrad = ctx.createRadialGradient(
    tip.x,
    tip.y,
    0,
    tip.x,
    tip.y,
    22 * pulse
  );
  tipGrad.addColorStop(0, "rgba(248, 250, 252, 0.85)");
  tipGrad.addColorStop(0.35, "rgba(59, 130, 246, 0.45)");
  tipGrad.addColorStop(1, "rgba(13, 110, 253, 0)");
  ctx.fillStyle = tipGrad;
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 22 * pulse, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawPortal(ctx, portal, time, reducedMotion) {
  let openT = 1;
  let alpha = 1;
  let scale = 1;

  if (portal.phase === "opening") {
    const raw = clamp(portal.age / OPENING_DURATION, 0, 1);
    openT = easeOutCubic(raw);
    alpha = clamp(0.45 + 0.55 * openT, 0, 1);
  } else if (portal.phase === "fading") {
    const fadeDur = reducedMotion ? REDUCED_FADE_DURATION : FADING_DURATION;
    const fadeAge = portal.age - (portal.fadeStartAge ?? portal.age);
    const raw = clamp(fadeAge / fadeDur, 0, 1);
    const eased = easeInOutQuad(raw);
    alpha = 1 - eased;
    scale = 1 - 0.16 * eased;
  }

  if (alpha <= 0.01) return;

  const rimPts = getJaggedRimPoints(portal, openT, scale, time, reducedMotion);
  const { cx, cy, maxRadius, axisAngle, majorExtent, minorExtent } = portal;

  // 1. Clipped Dimensional Interior (Void + Nebula Clouds + Swirling Vortex)
  ctx.save();
  traceClosedPath(ctx, rimPts);
  ctx.clip();

  const effectiveMaxR = Math.max(maxRadius * scale, 24);
  const voidGrad = ctx.createRadialGradient(
    cx,
    cy,
    effectiveMaxR * 0.05,
    cx,
    cy,
    effectiveMaxR
  );
  voidGrad.addColorStop(0, `rgba(2, 4, 10, ${0.95 * alpha})`);
  voidGrad.addColorStop(0.48, `rgba(7, 16, 31, ${0.9 * alpha})`);
  voidGrad.addColorStop(0.84, `rgba(13, 110, 253, ${0.34 * alpha})`);
  voidGrad.addColorStop(1, `rgba(59, 130, 246, ${0.46 * alpha})`);

  ctx.fillStyle = voidGrad;
  ctx.fillRect(
    cx - effectiveMaxR - 20,
    cy - effectiveMaxR - 20,
    (effectiveMaxR + 20) * 2,
    (effectiveMaxR + 20) * 2
  );

  ctx.globalCompositeOperation = "lighter";

  // Soft nebula clouds hugging inner rim
  for (let i = 0; i < portal.clouds.length; i++) {
    const cloud = portal.clouds[i];
    const a = cloud.angle + (reducedMotion ? 0 : time * cloud.speed);
    const rx = majorExtent * scale * cloud.distFrac;
    const ry = minorExtent * scale * cloud.distFrac;
    const localX = Math.cos(a) * rx;
    const localY = Math.sin(a) * ry;
    const worldX =
      cx + localX * Math.cos(axisAngle) - localY * Math.sin(axisAngle);
    const worldY =
      cy + localX * Math.sin(axisAngle) + localY * Math.cos(axisAngle);
    const cr = effectiveMaxR * cloud.sizeFrac;

    const cGrad = ctx.createRadialGradient(worldX, worldY, 0, worldX, worldY, cr);
    cGrad.addColorStop(0, `rgba(${cloud.tint}, ${0.24 * alpha * openT})`);
    cGrad.addColorStop(1, `rgba(${cloud.tint}, 0)`);
    ctx.fillStyle = cGrad;
    ctx.beginPath();
    ctx.arc(worldX, worldY, cr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Swirling multi-arm spiral vortex (aligned with portal aspect ratio)
  if (openT > 0.14) {
    const vortexAlpha = alpha * clamp((openT - 0.14) / 0.86, 0, 1);
    const ratioY = clamp(minorExtent / majorExtent, 0.42, 1);
    const swirlRadius = majorExtent * scale * 0.92;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(axisAngle);
    ctx.scale(1, ratioY);

    // Spiral arms
    const arms = 5;
    const steps = 22;
    for (let arm = 0; arm < arms; arm++) {
      const baseTheta =
        portal.rotation + (arm / arms) * Math.PI * 2;
      ctx.beginPath();
      for (let s = 0; s <= steps; s++) {
        const frac = s / steps;
        const r = swirlRadius * (1 - frac * 0.94);
        const theta = baseTheta + frac * Math.PI * 2.55;
        const px = Math.cos(theta) * r;
        const py = Math.sin(theta) * r;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle =
        arm % 2 === 0
          ? `rgba(59, 130, 246, ${0.32 * vortexAlpha})`
          : `rgba(147, 197, 253, ${0.22 * vortexAlpha})`;
      ctx.lineWidth = 3.2;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Tighter inner highlight spiral
    for (let arm = 0; arm < 3; arm++) {
      const baseTheta =
        portal.rotation * 1.45 + (arm / 3) * Math.PI * 2 + 0.4;
      ctx.beginPath();
      for (let s = 0; s <= 14; s++) {
        const frac = s / 14;
        const r = swirlRadius * 0.46 * (1 - frac * 0.92);
        const theta = baseTheta + frac * Math.PI * 2.2;
        const px = Math.cos(theta) * r;
        const py = Math.sin(theta) * r;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = `rgba(248, 250, 252, ${0.28 * vortexAlpha})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Interior swirling streaks/motes
    for (let i = 0; i < portal.interiorMotes.length; i++) {
      const mote = portal.interiorMotes[i];
      const theta =
        mote.angle + (reducedMotion ? 0 : portal.rotation * mote.speed);
      const r = swirlRadius * mote.radiusFrac;
      const mx = Math.cos(theta) * r;
      const my = Math.sin(theta) * r;
      const tailTheta = theta - 0.22 * Math.sign(mote.speed);
      const tx = Math.cos(tailTheta) * (r * 1.04);
      const ty = Math.sin(tailTheta) * (r * 1.04);

      ctx.strokeStyle = `rgba(147, 197, 253, ${mote.alpha * vortexAlpha})`;
      ctx.lineWidth = mote.size;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(mx, my);
      ctx.stroke();
    }

    // Central luminous vortex eye
    const eyeR = clamp(swirlRadius * 0.24, 12, 34);
    const eyeGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, eyeR);
    eyeGrad.addColorStop(0, `rgba(248, 250, 252, ${0.65 * vortexAlpha})`);
    eyeGrad.addColorStop(0.35, `rgba(96, 165, 250, ${0.42 * vortexAlpha})`);
    eyeGrad.addColorStop(1, "rgba(13, 110, 253, 0)");
    ctx.fillStyle = eyeGrad;
    ctx.beginPath();
    ctx.arc(0, 0, eyeR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  ctx.restore(); // End clip

  // 2. Irregular Jagged Lightning Rim (3 additive glow passes)
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  traceClosedPath(ctx, rimPts);
  ctx.strokeStyle = `rgba(13, 110, 253, ${0.28 * alpha})`;
  ctx.lineWidth = 15;
  ctx.stroke();

  traceClosedPath(ctx, rimPts);
  ctx.strokeStyle = `rgba(59, 130, 246, ${0.68 * alpha})`;
  ctx.lineWidth = 5.2;
  ctx.stroke();

  traceClosedPath(ctx, rimPts);
  ctx.strokeStyle = `rgba(248, 250, 252, ${0.95 * alpha})`;
  ctx.lineWidth = 1.75;
  ctx.stroke();

  // Secondary electric arcs hugging outer edge
  if (!reducedMotion && openT > 0.35) {
    const arcSeed = Math.floor(time * 16 + portal.seed);
    const arcCount = 3;
    const n = rimPts.length;

    for (let a = 0; a < arcCount; a++) {
      const startIdx = (arcSeed * 13 + a * 23) % n;
      const span = 5 + ((arcSeed + a) % 5);
      ctx.beginPath();
      for (let k = 0; k <= span; k++) {
        const idx = (startIdx + k) % n;
        const arch = Math.sin((k / span) * Math.PI) * 9;
        const px = rimPts[idx].x + portal.normals[idx].x * arch;
        const py = rimPts[idx].y + portal.normals[idx].y * arch;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = `rgba(147, 197, 253, ${0.52 * alpha})`;
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  }

  ctx.restore();
}

function spawnSpark(particles, x, y, vx, vy, life, size, isBright) {
  if (particles.length >= MAX_PARTICLES) {
    particles.shift();
  }
  particles.push({
    x,
    y,
    prevX: x,
    prevY: y,
    vx,
    vy,
    life,
    maxLife: life,
    size,
    isBright,
  });
}

function PortalCanvas() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const host = canvas.parentElement;
    if (!host) return undefined;

    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery.matches;

    const state = {
      width: host.clientWidth || 1,
      height: host.clientHeight || 1,
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      activeStroke: null,
      portals: [],
      particles: [],
      rafId: null,
      lastTimestamp: 0,
      elapsed: 0,
    };

    const resizeCanvas = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      state.width = w;
      state.height = h;
      state.dpr = dpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resizeCanvas();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(resizeCanvas)
        : null;
    if (resizeObserver) {
      resizeObserver.observe(host);
    }
    window.addEventListener("resize", resizeCanvas);

    const handleMotionChange = (e) => {
      reducedMotion = e.matches;
    };
    motionQuery.addEventListener("change", handleMotionChange);

    const toLocalCoords = (clientX, clientY) => {
      const rect = host.getBoundingClientRect();
      return {
        x: clientX - rect.left,
        y: clientY - rect.top,
      };
    };

    const startLoop = () => {
      if (state.rafId !== null) return;
      state.lastTimestamp = performance.now();
      state.rafId = requestAnimationFrame(tick);
    };

    const tick = (now) => {
      const dt = clamp((now - state.lastTimestamp) / 1000, 0.001, 0.05);
      state.lastTimestamp = now;
      state.elapsed += dt;

      // Update portals
      const nextPortals = [];
      for (let i = 0; i < state.portals.length; i++) {
        const portal = state.portals[i];
        portal.age += dt;
        if (!reducedMotion) {
          portal.rotation += dt * 0.92;
        }

        const holdDuration = reducedMotion
          ? REDUCED_HOLD_DURATION
          : ACTIVE_DURATION;
        const fadeDuration = reducedMotion
          ? REDUCED_FADE_DURATION
          : FADING_DURATION;

        if (portal.phase === "opening" && portal.age >= OPENING_DURATION) {
          portal.phase = "active";
        }
        if (
          portal.phase === "active" &&
          portal.age >= OPENING_DURATION + holdDuration
        ) {
          portal.phase = "fading";
          portal.fadeStartAge = portal.age;
        }
        if (
          portal.phase === "fading" &&
          portal.age - (portal.fadeStartAge ?? portal.age) >= fadeDuration
        ) {
          continue; // Portal completed fade-out
        }

        // Emit subtle rim sparks while active/opening
        if (!reducedMotion && portal.phase !== "fading") {
          portal.sparkAccum += dt * 15;
          while (portal.sparkAccum >= 1) {
            portal.sparkAccum -= 1;
            const idx = Math.floor(Math.random() * portal.contour.length);
            const openT =
              portal.phase === "opening"
                ? easeOutCubic(clamp(portal.age / OPENING_DURATION, 0, 1))
                : 1;
            const px = lerp(
              portal.origins[idx].x,
              portal.contour[idx].x,
              openT
            );
            const py = lerp(
              portal.origins[idx].y,
              portal.contour[idx].y,
              openT
            );
            const nx = portal.normals[idx].x;
            const ny = portal.normals[idx].y;
            const tangX = -ny;
            const tangY = nx;
            const outSpeed = 16 + Math.random() * 44;
            const tangSpeed = (Math.random() - 0.5) * 42;
            spawnSpark(
              state.particles,
              px,
              py,
              nx * outSpeed + tangX * tangSpeed,
              ny * outSpeed + tangY * tangSpeed,
              0.45 + Math.random() * 0.55,
              1.1 + Math.random() * 1.6,
              Math.random() > 0.4
            );
          }
        }

        nextPortals.push(portal);
      }
      state.portals = nextPortals;

      // Update particles
      const nextParticles = [];
      for (let i = 0; i < state.particles.length; i++) {
        const p = state.particles[i];
        p.life -= dt;
        if (p.life <= 0) continue;
        p.prevX = p.x;
        p.prevY = p.y;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.96;
        p.vy *= 0.96;
        nextParticles.push(p);
      }
      state.particles = nextParticles;

      // Render frame
      ctx.clearRect(0, 0, state.width, state.height);

      for (let i = 0; i < state.portals.length; i++) {
        drawPortal(ctx, state.portals[i], state.elapsed, reducedMotion);
      }

      if (state.activeStroke && state.activeStroke.engaged) {
        drawActiveStroke(ctx, state.activeStroke.points, state.elapsed);
      }

      // Render particles & sparks
      if (state.particles.length) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        for (let i = 0; i < state.particles.length; i++) {
          const p = state.particles[i];
          const a = clamp(p.life / p.maxLife, 0, 1);
          ctx.strokeStyle = p.isBright
            ? `rgba(248, 250, 252, ${0.85 * a})`
            : `rgba(59, 130, 246, ${0.78 * a})`;
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.prevX, p.prevY);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Stop animation loop when nothing is active to save battery/CPU
      const hasActiveWork =
        state.portals.length > 0 ||
        state.particles.length > 0 ||
        Boolean(state.activeStroke);

      if (hasActiveWork) {
        state.rafId = requestAnimationFrame(tick);
      } else {
        state.rafId = null;
      }
    };

    const handlePointerDown = (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.target && e.target.closest(INTERACTIVE_SELECTOR)) return;

      const pt = toLocalCoords(e.clientX, e.clientY);
      state.activeStroke = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: pt.x,
        startY: pt.y,
        engaged: false,
        ignored: false,
        points: [pt],
      };
    };

    const handlePointerMove = (e) => {
      const stroke = state.activeStroke;
      if (!stroke || stroke.pointerId !== e.pointerId || stroke.ignored) {
        return;
      }

      const pt = toLocalCoords(e.clientX, e.clientY);

      if (!stroke.engaged) {
        const dx = pt.x - stroke.startX;
        const dy = pt.y - stroke.startY;
        const dist = Math.hypot(dx, dy);

        if (stroke.pointerType === "touch") {
          if (dist < 10) return;
          // Distinguish intentional horizontal/diagonal stroke from vertical scrolling
          if (Math.abs(dy) > Math.abs(dx) * 1.3) {
            stroke.ignored = true;
            state.activeStroke = null;
            return;
          }
        } else if (dist < 4) {
          return;
        }

        stroke.engaged = true;
        host.classList.add("portal-drawing");
        try {
          host.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unavailable
        }
        startLoop();
      }

      const prev = stroke.points[stroke.points.length - 1];
      if (distSq(prev.x, prev.y, pt.x, pt.y) >= 16) {
        stroke.points.push(pt);
        if (!reducedMotion && Math.random() > 0.35) {
          const angle = Math.random() * Math.PI * 2;
          const speed = 20 + Math.random() * 45;
          spawnSpark(
            state.particles,
            pt.x,
            pt.y,
            Math.cos(angle) * speed,
            Math.sin(angle) * speed,
            0.3 + Math.random() * 0.3,
            1.2 + Math.random() * 1.2,
            Math.random() > 0.5
          );
        }
      }
    };

    const finishStroke = (e, cancelled) => {
      const stroke = state.activeStroke;
      if (!stroke || stroke.pointerId !== e.pointerId) return;

      if (stroke.engaged) {
        host.classList.remove("portal-drawing");
        try {
          if (host.hasPointerCapture(e.pointerId)) {
            host.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore if release fails
        }
      }

      const wasEngaged = stroke.engaged && !stroke.ignored && !cancelled;
      const pts = stroke.points;
      state.activeStroke = null;

      if (!wasEngaged || pts.length < 3) return;

      const portal = buildPortalGeometry(pts);
      if (!portal) return;

      // Enforce portal cap by fading oldest non-fading portal early
      const activeCount = state.portals.filter((p) => p.phase !== "fading").length;
      if (activeCount >= MAX_PORTALS) {
        const oldest = state.portals.find((p) => p.phase !== "fading");
        if (oldest) {
          oldest.phase = "fading";
          oldest.fadeStartAge = oldest.age;
        }
      }

      state.portals.push(portal);

      // Burst of initial opening sparks along the stroke
      if (!reducedMotion) {
        const burstCount = 24;
        for (let i = 0; i < burstCount; i++) {
          const idx = Math.floor((i / burstCount) * portal.contour.length);
          const ox = portal.origins[idx].x;
          const oy = portal.origins[idx].y;
          const nx = portal.normals[idx].x;
          const ny = portal.normals[idx].y;
          const speed = 35 + Math.random() * 75;
          spawnSpark(
            state.particles,
            ox,
            oy,
            nx * speed + (Math.random() - 0.5) * 40,
            ny * speed + (Math.random() - 0.5) * 40,
            0.4 + Math.random() * 0.45,
            1.4 + Math.random() * 1.5,
            i % 2 === 0
          );
        }
      }

      startLoop();
    };

    const handlePointerUp = (e) => finishStroke(e, false);
    const handlePointerCancel = (e) => finishStroke(e, true);

    host.addEventListener("pointerdown", handlePointerDown);
    host.addEventListener("pointermove", handlePointerMove);
    host.addEventListener("pointerup", handlePointerUp);
    host.addEventListener("pointercancel", handlePointerCancel);

    return () => {
      host.classList.remove("portal-drawing");
      if (state.rafId !== null) {
        cancelAnimationFrame(state.rafId);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      window.removeEventListener("resize", resizeCanvas);
      motionQuery.removeEventListener("change", handleMotionChange);
      host.removeEventListener("pointerdown", handlePointerDown);
      host.removeEventListener("pointermove", handlePointerMove);
      host.removeEventListener("pointerup", handlePointerUp);
      host.removeEventListener("pointercancel", handlePointerCancel);
    };
  }, []);

  return <canvas ref={canvasRef} className="portal-canvas" aria-hidden="true" />;
}

export default PortalCanvas;
