import { MODULE_ID } from "../props/props-data.mjs";
import { clampActionScale, computeActionStandeeSize, getActiveDioramaActionState } from "./diorama-action-sprites.mjs";

const SVG_NS = "http://www.w3.org/2000/svg";
const STAGE_CLASS = "xjzl-diorama-ult-stage";
const STAGE_VISIBLE_CLASS = "xjzl-diorama-ult-stage--visible";
const STAGE_REDUCED_CLASS = "xjzl-diorama-ult-stage--reduced";
const ROOT_CINEMATIC_CLASS = "xjzl-diorama-ult-cinematic";
const ROOT_GRADE_ATTR = "data-xjzl-ult-grade";
const GRADE_SVG_CLASS = "xjzl-diorama-ult-grade-svg";
const GRADE_STYLE_CLASS = "xjzl-diorama-ult-grade-style";
const STAGE_BANNER_CLASS = "xjzl-diorama-ult-banner";
const STAGE_EXIT_MS = 280;
const STAGE_MAX_GUARD_MS = 3600000;
const DEG_TO_RAD = Math.PI / 180;

function clampStageGuardDurationMs(durationMs) {
  const num = Number(durationMs);
  if (!Number.isFinite(num) || num <= 0) return 2000;
  return Math.max(400, Math.min(STAGE_MAX_GUARD_MS, Math.round(num)));
}
const TAU = Math.PI * 2;

const ULTIMATE_CASTER_PITCH = 20;
const ULTIMATE_YAW_OFFSET_DEG = 12;
const ULTIMATE_ZOOM_MIN = 0.86;
const BURST_DURATION_MS = 460;

/**
 * 绝招电影舞台四套东方武侠意境主题（冷玄墨阴影 + 高对比通透高光，零发黄）：
 * - ink：玄墨剑意（冷青暗部 + 霜白冷金高光）
 * - stars：星流剑气（深靛夜蓝暗部 + 冰蓝月白高光）
 * - sakura：残樱绯月（黛紫幽蓝暗部 + 绯白月光高光）
 * - thunder：沧溟惊雷（玄溟青黑暗部 + 苍青电白高光）
 */
export const ULTIMATE_STAGE_THEMES = Object.freeze({
  ink: Object.freeze({
    id: "ink",
    accent: "#dfe8f2",
    accentRgb: "223, 232, 242",
    streakRgb: "232, 242, 255",
    sat: 0.74,
    curves: Object.freeze({
      R: "0.008 0.054 0.204 0.525 0.873 1",
      G: "0.014 0.082 0.257 0.566 0.886 1",
      B: "0.024 0.104 0.286 0.593 0.902 1"
    })
  }),
  stars: Object.freeze({
    id: "stars",
    accent: "#b8d7ff",
    accentRgb: "184, 215, 255",
    streakRgb: "198, 226, 255",
    sat: 0.82,
    curves: Object.freeze({
      R: "0.006 0.058 0.195 0.445 0.765 0.978",
      G: "0.014 0.086 0.250 0.520 0.828 0.996",
      B: "0.032 0.140 0.348 0.635 0.905 1"
    })
  }),
  sakura: Object.freeze({
    id: "sakura",
    accent: "#f2c6d4",
    accentRgb: "242, 198, 212",
    streakRgb: "250, 218, 230",
    sat: 0.88,
    curves: Object.freeze({
      R: "0.021 0.101 0.318 0.617 0.918 1",
      G: "0.010 0.070 0.215 0.465 0.770 0.962",
      B: "0.046 0.146 0.330 0.568 0.821 0.992"
    })
  }),
  thunder: Object.freeze({
    id: "thunder",
    accent: "#a9dcff",
    accentRgb: "169, 220, 255",
    streakRgb: "190, 236, 255",
    sat: 0.79,
    curves: Object.freeze({
      R: "0.004 0.050 0.180 0.425 0.755 0.972",
      G: "0.018 0.109 0.307 0.615 0.929 1",
      B: "0.027 0.132 0.332 0.628 0.945 1"
    })
  })
});

let activeStage = null;
let exitingStage = null;
let gradeSeq = 0;

/**
 * 解析绝招舞台配色主题；兼容旧 `"qi"` 映射至 `"stars"`，未知值回退 `"ink"`。
 */
export function resolveUltimateStageTheme(presetId) {
  const normalized = presetId === "qi" ? "stars" : String(presetId || "").trim().toLowerCase();
  return ULTIMATE_STAGE_THEMES[normalized] ?? ULTIMATE_STAGE_THEMES.ink;
}

function createAtmosphereParticles() {
  let seed = 79193;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const streams = Array.from({ length: 28 }, (_, i) => ({
    x: rnd(),
    y: 0.14 + rnd() * 0.72,
    vx: (0.14 + rnd() * 0.22) * (i % 5 === 0 ? -1 : 1),
    vy: -(0.04 + rnd() * 0.09),
    len: 26 + rnd() * 44,
    width: 0.9 + rnd() * 1.4,
    phase: rnd() * TAU,
    alpha: 0.42 + rnd() * 0.45,
    primary: rnd() > 0.35
  }));
  const petals = Array.from({ length: 20 }, () => ({
    x: rnd(),
    y: 0.14 + rnd() * 0.72,
    vx: 0.08 + rnd() * 0.14,
    vy: 0.02 + rnd() * 0.055,
    size: 4.2 + rnd() * 5.2,
    phase: rnd() * TAU,
    spin: 1.8 + rnd() * 2.4,
    flipFreq: 2.2 + rnd() * 2.6,
    alpha: 0.48 + rnd() * 0.42
  }));
  const strokes = Array.from({ length: 14 }, () => ({
    x: rnd(),
    y: 0.16 + rnd() * 0.68,
    vx: 0.11 + rnd() * 0.16,
    vy: -(0.02 + rnd() * 0.05),
    len: 20 + rnd() * 34,
    arch: (rnd() - 0.5) * 14,
    width: 1.6 + rnd() * 2.2,
    phase: rnd() * TAU,
    alpha: 0.38 + rnd() * 0.38,
    inkDark: rnd() > 0.52
  }));
  const starMotes = Array.from({ length: 22 }, () => ({
    x: rnd(),
    y: 0.15 + rnd() * 0.7,
    vx: 0.03 + rnd() * 0.06,
    vy: -(0.02 + rnd() * 0.05),
    size: 2.5 + rnd() * 4.0,
    phase: rnd() * TAU,
    alpha: 0.45 + rnd() * 0.45
  }));
  const depthBokeh = Array.from({ length: 7 }, (_, i) => ({
    x: (i / 7 + rnd() * 0.08) % 1,
    y: (i % 2 === 0 ? 0.18 + rnd() * 0.18 : 0.64 + rnd() * 0.18),
    vx: 0.04 + rnd() * 0.05,
    vy: -(0.015 + rnd() * 0.025),
    radius: 10 + rnd() * 14,
    phase: rnd() * TAU,
    alpha: 0.12 + rnd() * 0.12
  }));
  const burstLines = Array.from({ length: 22 }, (_, i) => ({
    angle: (i / 22) * TAU + (rnd() - 0.5) * 0.14,
    inner: 0.56 + rnd() * 0.14,
    outer: 0.9 + rnd() * 0.14,
    width: 1.0 + rnd() * 1.4,
    alpha: 0.42 + rnd() * 0.4
  }));
  // 雷电主题外圈分叉折线骨架（仅沿屏幕边缘/角落闪劈，不进中央人物区）
  const bolts = Array.from({ length: 6 }, (_, i) => {
    const startAngle = (i / 6) * TAU + 0.32;
    const pts = [];
    const segs = 7;
    for (let s = 0; s <= segs; s++) {
      const q = s / segs;
      const r = 0.44 + q * 0.34;
      const jitter = s === 0 || s === segs ? 0 : (rnd() - 0.5) * 0.14;
      pts.push({ angle: startAngle + jitter, r });
    }
    return { pts, periodMs: 640 + rnd() * 380, offsetMs: rnd() * 500 };
  });
  return { streams, petals, strokes, starMotes, depthBokeh, burstLines, bolts };
}

const ATMOSPHERE_SET = createAtmosphereParticles();

function centerClearanceAlpha(px, py, width, height) {
  const rx = Math.max(1, width * 0.24);
  const ry = Math.max(1, height * 0.28);
  const dx = (px - width * 0.5) / rx;
  const dy = (py - height * 0.5) / ry;
  const d2 = dx * dx + dy * dy;
  if (d2 >= 1.65) return 1;
  if (d2 <= 0.38) return 0;
  const t = (d2 - 0.38) / (1.65 - 0.38);
  return t * t * (3 - 2 * t);
}

function drawTaperedStreak(ctx, x0, y0, x1, y1, width, colorStops) {
  if (typeof ctx.createLinearGradient === "function") {
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const [stop, color] of colorStops) grad.addColorStop(stop, color);
    ctx.strokeStyle = grad;
  } else {
    ctx.strokeStyle = colorStops[colorStops.length - 1][1];
  }
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function drawFourPointStar(ctx, cx, cy, r, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 1.9);
  ctx.lineTo(cx + r * 0.28, cy - r * 0.28);
  ctx.lineTo(cx + r * 1.9, cy);
  ctx.lineTo(cx + r * 0.28, cy + r * 0.28);
  ctx.lineTo(cx, cy + r * 1.9);
  ctx.lineTo(cx - r * 0.28, cy + r * 0.28);
  ctx.lineTo(cx - r * 1.9, cy);
  ctx.lineTo(cx - r * 0.28, cy - r * 0.28);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * 绘制绝招四层电影级氛围特效：
 * 1. 起手 460ms 宽银幕水平光刀耀斑（Anamorphic Streak）+ 外圈高速破空线；
 * 2. 由下而上的金箔碎屑；
 * 3. 按主题定制的中景意境粒子（飞白剑意 / 流星四芒 / 3D 翻飞残樱 / 边缘裂雷）；
 * 4. 边缘大尺寸景深虚化光斑；全程严格避让画面中央主角区域。
 */
function drawUltimateAtmosphere(ctx, width, height, elapsedMs, theme = ULTIMATE_STAGE_THEMES.ink) {
  ctx.clearRect(0, 0, width, height);
  const t = Math.max(0, elapsedMs) / 1000;
  const fadeIn = Math.min(1, elapsedMs / 180);
  const scale = Math.max(0.75, Math.min(width, height) / 720);
  const streakRgb = theme.streakRgb || theme.accentRgb || "223, 232, 242";
  const accentRgb = theme.accentRgb || "223, 232, 242";

  // 1. 起手 460ms：变形宽银幕水平光刀耀斑 + 外圈破空速度线
  if (elapsedMs >= 0 && elapsedMs <= BURST_DURATION_MS) {
    const q = elapsedMs / BURST_DURATION_MS;
    const ease = 1 - Math.pow(1 - q, 3);
    // 等舞台淡入后再让锋芒达到峰值，避免起手亮点都落在透明帧里。
    const fade = Math.min(1, q / 0.28) * Math.pow(Math.min(1, (1 - q) / 0.72), 2);
    const cy = height * 0.5;
    const halfSpan = width * (0.18 + 0.44 * ease);

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    // 水平宽银幕外晕光刀
    drawTaperedStreak(
      ctx,
      width * 0.5 - halfSpan,
      cy,
      width * 0.5 + halfSpan,
      cy,
      Math.max(1.5, (10 - 7.5 * ease) * scale),
      [
        [0, `rgba(${streakRgb}, 0)`],
        [0.5, `rgba(${streakRgb}, ${(0.42 * fade).toFixed(3)})`],
        [1, `rgba(${streakRgb}, 0)`]
      ]
    );
    // 水平锐白核心锋芒
    drawTaperedStreak(
      ctx,
      width * 0.5 - halfSpan * 0.82,
      cy,
      width * 0.5 + halfSpan * 0.82,
      cy,
      Math.max(1, (2.8 - 2.0 * ease) * scale),
      [
        [0, "rgba(255, 255, 255, 0)"],
        [0.5, `rgba(255, 255, 255, ${(0.82 * fade).toFixed(3)})`],
        [1, "rgba(255, 255, 255, 0)"]
      ]
    );

    // 破空线沿画幅向外掠过，保留脚下地格和角色轮廓。
    for (const s of ATMOSPHERE_SET.burstLines) {
      const cos = Math.cos(s.angle);
      const sin = Math.sin(s.angle);
      const edge = 0.5 / Math.max(Math.abs(cos) / width, Math.abs(sin) / height);
      const r0 = edge * (s.inner + 0.21 * ease);
      const r1 = edge * (s.outer + 0.13 * ease);
      ctx.strokeStyle = `rgba(${streakRgb}, ${(s.alpha * fade).toFixed(3)})`;
      ctx.lineWidth = s.width * scale;
      ctx.beginPath();
      ctx.moveTo(width * 0.5 + cos * r0, cy + sin * r0);
      ctx.lineTo(width * 0.5 + cos * r1, cy + sin * r1);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 金箔从两侧升起，避开素材自身的光环。
  ctx.save();
  ctx.fillStyle = "#ffdc90";
  for (const p of ATMOSPHERE_SET.starMotes) {
    const x = (p.x + Math.sin(p.phase + t) * 0.035) * width;
    const y = ((p.y + t * p.vy * 1.8) % 1 + 1) % 1 * height;
    ctx.globalAlpha = fadeIn * centerClearanceAlpha(x, y, width, height) * (0.56 + 0.38 * Math.sin(p.phase + t * 3));
    ctx.beginPath();
    ctx.ellipse(x, y, scale * 0.85, p.size * scale * 0.75, 0.8 + Math.sin(p.phase + t), 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // 3. 主题中景动态粒子
  if (theme.id === "sakura") {
    ctx.save();
    for (const p of ATMOSPHERE_SET.petals) {
      const u = ((p.x + t * p.vx) % 1.16 + 1.16) % 1.16 - 0.08;
      const v = ((p.y + t * p.vy + Math.sin(t * 1.9 + p.phase) * 0.03) % 1.14 + 1.14) % 1.14 - 0.07;
      const px = u * width;
      const py = v * height;
      const clear = centerClearanceAlpha(px, py, width, height);
      if (clear <= 0.02) continue;
      const flip = 0.32 + 0.68 * Math.abs(Math.cos(t * p.flipFreq + p.phase));
      const sz = p.size * scale;
      const rot = t * p.spin + p.phase;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.scale(1, flip);
      ctx.globalAlpha = fadeIn * clear * p.alpha;
      ctx.fillStyle = "#f4bfd1";
      ctx.beginPath();
      ctx.moveTo(0, -sz);
      if (typeof ctx.bezierCurveTo === "function") {
        ctx.bezierCurveTo(sz * 0.9, -sz * 0.4, sz * 0.8, sz * 0.8, 0, sz);
        ctx.bezierCurveTo(-sz * 0.8, sz * 0.8, -sz * 0.9, -sz * 0.4, 0, -sz);
      } else {
        ctx.ellipse(0, 0, sz * 0.65, sz, 0, 0, TAU);
      }
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  } else if (theme.id === "stars") {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const s of ATMOSPHERE_SET.streams) {
      const u = ((s.x + t * s.vx) % 1.24 + 1.24) % 1.24 - 0.12;
      const v = ((s.y + t * s.vy) % 1.2 + 1.2) % 1.2 - 0.1;
      const px = u * width;
      const py = v * height;
      const clear = centerClearanceAlpha(px, py, width, height);
      if (clear <= 0.02) continue;
      const dirLen = Math.hypot(s.vx, s.vy) || 1;
      const dx = (s.vx / dirLen) * s.len * scale;
      const dy = (s.vy / dirLen) * s.len * scale;
      const a = fadeIn * clear * s.alpha;
      drawTaperedStreak(ctx, px - dx, py - dy, px, py, s.width * scale, [
        [0, `rgba(${accentRgb}, 0)`],
        [0.65, `rgba(${accentRgb}, ${(a * 0.65).toFixed(3)})`],
        [1, `rgba(255, 255, 255, ${a.toFixed(3)})`]
      ]);
    }
    for (const m of ATMOSPHERE_SET.starMotes) {
      const u = (m.x + t * m.vx) % 1;
      const v = ((m.y + t * m.vy) % 1 + 1) % 1;
      const px = u * width;
      const py = v * height;
      const clear = centerClearanceAlpha(px, py, width, height);
      if (clear <= 0.02) continue;
      const twinkle = 0.4 + 0.6 * Math.abs(Math.sin(t * 3.2 + m.phase));
      drawFourPointStar(ctx, px, py, m.size * scale, "#eef6ff", fadeIn * clear * m.alpha * twinkle);
    }
    ctx.restore();
  } else if (theme.id === "thunder") {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const maxR = Math.hypot(width, height) * 0.52;
    for (const bolt of ATMOSPHERE_SET.bolts) {
      const cycle = ((elapsedMs + bolt.offsetMs) % bolt.periodMs) / bolt.periodMs;
      if (cycle > 0.24) continue;
      const flash = Math.sin((cycle / 0.24) * Math.PI);
      ctx.strokeStyle = `rgba(${streakRgb}, ${(0.72 * flash * fadeIn).toFixed(3)})`;
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      bolt.pts.forEach((pt, idx) => {
        const bx = width * 0.5 + Math.cos(pt.angle) * maxR * pt.r;
        const by = height * 0.5 + Math.sin(pt.angle) * maxR * pt.r;
        if (idx === 0) ctx.moveTo(bx, by);
        else ctx.lineTo(bx, by);
      });
      ctx.stroke();
    }
    for (const s of ATMOSPHERE_SET.streams) {
      const u = ((s.x + t * s.vx * 1.4) % 1.24 + 1.24) % 1.24 - 0.12;
      const v = ((s.y + t * s.vy * 1.4) % 1.2 + 1.2) % 1.2 - 0.1;
      const px = u * width;
      const py = v * height;
      const clear = centerClearanceAlpha(px, py, width, height);
      if (clear <= 0.02) continue;
      const dirLen = Math.hypot(s.vx, s.vy) || 1;
      const dx = (s.vx / dirLen) * s.len * 0.85 * scale;
      const dy = (s.vy / dirLen) * s.len * 0.85 * scale;
      const a = fadeIn * clear * s.alpha;
      drawTaperedStreak(ctx, px - dx, py - dy, px, py, s.width * scale, [
        [0, `rgba(${accentRgb}, 0)`],
        [1, `rgba(225, 248, 255, ${a.toFixed(3)})`]
      ]);
    }
    ctx.restore();
  } else {
    // ink（玄墨剑意）：斜掠飞白墨迹弧 + 霜白剑意光丝
    ctx.save();
    for (const k of ATMOSPHERE_SET.strokes) {
      const u = ((k.x + t * k.vx) % 1.2 + 1.2) % 1.2 - 0.1;
      const v = ((k.y + t * k.vy) % 1.16 + 1.16) % 1.16 - 0.08;
      const px = u * width;
      const py = v * height;
      const clear = centerClearanceAlpha(px, py, width, height);
      if (clear <= 0.02) continue;
      ctx.globalAlpha = fadeIn * clear * k.alpha;
      ctx.strokeStyle = k.inkDark ? "rgba(18, 22, 30, 0.85)" : `rgba(${accentRgb}, 0.82)`;
      ctx.lineWidth = k.width * scale;
      ctx.beginPath();
      ctx.moveTo(px - k.len * 0.5 * scale, py + k.len * 0.16 * scale);
      if (typeof ctx.quadraticCurveTo === "function") {
        ctx.quadraticCurveTo(px, py + k.arch * scale, px + k.len * 0.5 * scale, py - k.len * 0.18 * scale);
      } else {
        ctx.lineTo(px + k.len * 0.5 * scale, py - k.len * 0.18 * scale);
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "lighter";
    for (const s of ATMOSPHERE_SET.streams.slice(0, 16)) {
      const u = ((s.x + t * s.vx) % 1.24 + 1.24) % 1.24 - 0.12;
      const v = ((s.y + t * s.vy) % 1.2 + 1.2) % 1.2 - 0.1;
      const px = u * width;
      const py = v * height;
      const clear = centerClearanceAlpha(px, py, width, height);
      if (clear <= 0.02) continue;
      const dirLen = Math.hypot(s.vx, s.vy) || 1;
      const dx = (s.vx / dirLen) * s.len * scale;
      const dy = (s.vy / dirLen) * s.len * scale;
      const a = fadeIn * clear * s.alpha * 0.85;
      drawTaperedStreak(ctx, px - dx, py - dy, px, py, s.width * scale, [
        [0, `rgba(${accentRgb}, 0)`],
        [1, `rgba(244, 248, 255, ${a.toFixed(3)})`]
      ]);
    }
    ctx.restore();
  }

  // 4. 前景微虚景深层：边缘缓掠大光斑，拉出电影浅景深层次
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const b of ATMOSPHERE_SET.depthBokeh) {
    const u = ((b.x + t * b.vx) % 1.2 + 1.2) % 1.2 - 0.1;
    const v = ((b.y + t * b.vy) % 1.16 + 1.16) % 1.16 - 0.08;
    const px = u * width;
    const py = v * height;
    const clear = centerClearanceAlpha(px, py, width, height);
    if (clear <= 0.05) continue;
    const r = b.radius * scale;
    const a = fadeIn * clear * b.alpha;
    if (typeof ctx.createRadialGradient === "function") {
      const rg = ctx.createRadialGradient(px, py, 0, px, py, r);
      rg.addColorStop(0, `rgba(${accentRgb}, ${a.toFixed(3)})`);
      rg.addColorStop(1, `rgba(${accentRgb}, 0)`);
      ctx.fillStyle = rg;
    } else {
      ctx.globalAlpha = a * 0.45;
      ctx.fillStyle = `rgb(${accentRgb})`;
    }
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function startUltimateAtmosphereLoop(canvasEl, view, { reduced = false, theme = ULTIMATE_STAGE_THEMES.ink, onFrame } = {}) {
  if (
    reduced
    || !canvasEl
    || typeof canvasEl.getContext !== "function"
    || typeof globalThis.requestAnimationFrame !== "function"
  ) {
    return () => {};
  }
  const ctx = canvasEl.getContext("2d");
  if (!ctx) return () => {};

  let active = true;
  let rafId = 0;
  const startedAt = performance.now();

  const frame = now => {
    if (!active) return;
    const hostEl = view?.canvas ?? canvasEl;
    const width = Number(hostEl?.clientWidth) || Number(canvasEl?.clientWidth) || 0;
    const height = Number(hostEl?.clientHeight) || Number(canvasEl?.clientHeight) || 0;
    if (width > 0 && height > 0) {
      const dpr = Math.min(Number(globalThis.devicePixelRatio) || 1, 1.5);
      const bw = Math.ceil(width * dpr);
      const bh = Math.ceil(height * dpr);
      if (canvasEl.width !== bw || canvasEl.height !== bh) {
        canvasEl.width = bw;
        canvasEl.height = bh;
      }
      ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
      const elapsed = Math.max(0, (Number(now) || performance.now()) - startedAt);
      onFrame?.(elapsed);
      drawUltimateAtmosphere(ctx, width, height, elapsed, theme);
    }
    if (active) {
      rafId = globalThis.requestAnimationFrame(frame);
    }
  };

  rafId = globalThis.requestAnimationFrame(frame);
  return () => {
    if (!active) return;
    active = false;
    if (rafId) {
      globalThis.cancelAnimationFrame?.(rafId);
      rafId = 0;
    }
  };
}

function createColorGradeArtifacts(root, theme) {
  const doc = globalThis.document;
  if (!root || typeof doc?.createElementNS !== "function" || typeof doc?.createElement !== "function") {
    return () => {};
  }

  const gradeId = `xjzl-ult-grade-${++gradeSeq}`;
  const svgEl = doc.createElementNS(SVG_NS, "svg");
  svgEl.setAttribute?.("class", GRADE_SVG_CLASS);
  svgEl.setAttribute?.("aria-hidden", "true");
  svgEl.setAttribute?.("width", "0");
  svgEl.setAttribute?.("height", "0");
  if (svgEl.style) svgEl.style.position = "absolute";

  const filterEl = doc.createElementNS(SVG_NS, "filter");
  filterEl.setAttribute?.("id", gradeId);
  filterEl.setAttribute?.("color-interpolation-filters", "sRGB");

  const satEl = doc.createElementNS(SVG_NS, "feColorMatrix");
  satEl.setAttribute?.("type", "saturate");
  satEl.setAttribute?.("values", String(theme.sat));

  const transferEl = doc.createElementNS(SVG_NS, "feComponentTransfer");
  for (const channel of ["R", "G", "B"]) {
    const funcEl = doc.createElementNS(SVG_NS, `feFunc${channel}`);
    funcEl.setAttribute?.("type", "table");
    funcEl.setAttribute?.("tableValues", theme.curves[channel]);
    appendNodes(transferEl, funcEl);
  }
  appendNodes(filterEl, satEl, transferEl);
  appendNodes(svgEl, filterEl);

  const styleEl = doc.createElement("style");
  styleEl.className = GRADE_STYLE_CLASS;
  styleEl.textContent = `
    .rdio-root[${ROOT_GRADE_ATTR}="${gradeId}"].${ROOT_CINEMATIC_CLASS} > .rdio-canvas {
      filter: url(#${gradeId}) !important;
    }
  `;

  root.setAttribute?.(ROOT_GRADE_ATTR, gradeId);
  appendNodes(root, svgEl, styleEl);

  return () => {
    svgEl.remove?.();
    styleEl.remove?.();
    if (root.getAttribute?.(ROOT_GRADE_ATTR) === gradeId) {
      root.removeAttribute?.(ROOT_GRADE_ATTR);
    } else if (!root.getAttribute) {
      root.removeAttribute?.(ROOT_GRADE_ATTR);
    }
  };
}

function flushExitingStage() {
  const prev = exitingStage;
  if (!prev) return;
  exitingStage = null;
  if (prev.timerId) {
    globalThis.clearTimeout?.(prev.timerId);
    prev.timerId = 0;
  }
  prev.stopFx?.();
  prev.removeGrade?.();
  prev.root?.classList?.remove?.(ROOT_CINEMATIC_CLASS);
  prev.stageEl?.remove?.();
}

function findTokenLayoutEntry(renderer, token) {
  const tokenId = String(token?.document?.id ?? token?.id ?? "");
  if (!renderer || !tokenId) return null;
  if (typeof renderer._layoutOf === "function") {
    return renderer._layoutOf(tokenId) ?? null;
  }
  if (Array.isArray(renderer._layout)) {
    return renderer._layout.find(item => String(item?.t?.id ?? "") === tokenId) ?? null;
  }
  return null;
}

function readTokenCellCenter(view, token, layoutEntry = null) {
  const entry = layoutEntry ?? findTokenLayoutEntry(view?.renderer, token);
  if (entry && Array.isArray(entry.base) && entry.base.length >= 3) {
    const x = Number(entry.base[0]);
    const z = Number(entry.base[2]);
    if (Number.isFinite(x) && Number.isFinite(z)) return { x, z };
  }

  const dims = globalThis.canvas?.dimensions;
  const size = Number(dims?.size) || 0;
  if (size > 0 && Number.isFinite(token?.center?.x) && Number.isFinite(token?.center?.y)) {
    const sceneX = Number(dims?.sceneX) || 0;
    const sceneY = Number(dims?.sceneY) || 0;
    return {
      x: (token.center.x - sceneX) / size,
      z: (token.center.y - sceneY) / size
    };
  }
  return null;
}

/**
 * 判断渲染器当前是否允许绝招舞台调整相机。
 * 遵循安全规则：`camLock`（玩家跟随 GM 镜头）或俯视模式不触碰相机。
 */
export function canAdjustUltimateCamera(renderer, { reduced = false } = {}) {
  if (reduced || !renderer?.camTarget) return false;
  if (renderer.camLock) return false;
  if (renderer.topDown || renderer.flatTokens === true) return false;
  const pitch = Number(renderer.cam?.pitch);
  if (Number.isFinite(pitch) && pitch >= 80) return false;
  return true;
}

function applyVerticalCameraFocus(center, { layoutEntry = null, baseY = NaN, focusOffsetY = 0, renderer = null, savedCamera = null, pitch = undefined, yaw = undefined } = {}) {
  let x = center?.x;
  let z = center?.z;
  const effBaseY = Number.isFinite(baseY) ? baseY : Number(layoutEntry?.base?.[1]);
  const maxH = Number(renderer?.maxH);
  const effPitch = Number.isFinite(pitch) ? pitch : Number(renderer?.cam?.pitch);
  const effYaw = Number.isFinite(yaw)
    ? yaw
    : Number(savedCamera?.yaw ?? renderer?.camTarget?.yaw ?? renderer?.cam?.yaw);
  if (
    center
    && Number.isFinite(effBaseY)
    && Number.isFinite(maxH)
    && Number.isFinite(effPitch) && effPitch > 5 && effPitch < 80
    && Number.isFinite(effYaw)
  ) {
    const focusY = effBaseY + focusOffsetY;
    const targetY = maxH * 0.35;
    const dy = focusY - targetY;
    const shift = dy / Math.tan(effPitch * DEG_TO_RAD);
    const yawRad = effYaw * DEG_TO_RAD;
    x = center.x - shift * Math.sin(yawRad);
    z = center.z - shift * Math.cos(yawRad);
  }
  return { x, z };
}

/** Rutz 会将焦点限制在地图内；按限位后的焦点估算投影包络所需的正交半屏高度。 */
function fitCameraZoomToPoints(points, { x, z, renderer, pitch, yaw, aspect, margin = 0.82 } = {}) {
  if (!points.length || !Number.isFinite(x) || !Number.isFinite(z)
    || !Number.isFinite(pitch) || !Number.isFinite(yaw) || !(aspect > 0)) return 0;
  const pitchRad = pitch * DEG_TO_RAD;
  const yawRad = yaw * DEG_TO_RAD;
  const right = [Math.cos(yawRad), 0, -Math.sin(yawRad)];
  const up = [-Math.sin(pitchRad) * Math.sin(yawRad), Math.cos(pitchRad), -Math.sin(pitchRad) * Math.cos(yawRad)];
  const targetY = Number(renderer?.maxH) * 0.35;
  if (!Number.isFinite(targetY)) return 0;

  let halfRight = 0;
  let halfUp = 0;
  for (const point of points) {
    const dx = point.x - x;
    const dy = point.y - targetY;
    const dz = point.z - z;
    halfRight = Math.max(halfRight, Math.abs(dx * right[0] + dz * right[2]) + (point.radiusRight || 0));
    halfUp = Math.max(halfUp, Math.abs(dx * up[0] + dy * up[1] + dz * up[2]) + (point.radiusUp || 0));
  }
  return Math.max(halfUp, halfRight / aspect) / margin;
}

function clampCameraFocus(renderer, x, z) {
  const cols = Number(renderer?.cols);
  const rows = Number(renderer?.rows);
  return {
    x: Number.isFinite(cols) ? Math.max(0, Math.min(cols, x)) : x,
    z: Number.isFinite(rows) ? Math.max(0, Math.min(rows, z)) : z
  };
}

function getUltimateStandeeMetrics(renderer, token, layoutEntry, actionScale) {
  const stretch = typeof renderer?.standeeStretch === "function"
    ? Math.max(0.2, Number(renderer.standeeStretch()) || 1)
    : 1;
  const rawDrawH = Number(layoutEntry?.hDraw ?? layoutEntry?.h);
  const hasHeight = Number.isFinite(rawDrawH) && rawDrawH > 0;
  const action = getActiveDioramaActionState(token?.document?.id ?? token?.id);
  const media = action?.slot === "ultimate" ? action.entry : null;
  // 视频确认播放时这一帧可能已经换装，避免再次叠加槽位缩放。
  const drawn = media?.tex && layoutEntry?.rec?.tex === media.tex;
  const scale = drawn ? 1 : clampActionScale(actionScale);
  const baseH = hasHeight ? rawDrawH / stretch : 1.35;
  const standeeH = baseH * scale;
  const standeeW = !drawn && media?.w > 0 && media?.h > 0
    ? computeActionStandeeSize(baseH, media.w / (action.sheet?.cols || 1), media.h / (action.sheet?.rows || 1), scale).w
    : (Number(layoutEntry?.w) || baseH * 0.85) * scale;
  return { hasHeight, standeeH, standeeW };
}

/**
 * 计算绝招特写镜头目标参数 `{ x, z, zoom, pitch, yaw }`。
 * 根据立牌身高/宽幅与绝招槽缩放深度拉近焦距、压低机位并轻微斜切偏航；
 * 当渲染器提供完整的 3D 高度基准（`maxH`、立牌底面高度 `base[1]` 与相机航向/俯仰角）时，
 * 沿新视线方向对 Rutz 正交焦点的 `maxH * 0.35` 做垂直投影补偿，使动作画幅略高于中心，为底部战斗面板留白。
 */
export function computeUltimateCameraGoal(view, token, { savedCamera = null, actionScale = 1 } = {}) {
  const renderer = view?.renderer ?? null;
  const layoutEntry = findTokenLayoutEntry(renderer, token);
  const center = readTokenCellCenter(view, token, layoutEntry);

  const rawBasePitch = savedCamera?.pitch ?? renderer?.camTarget?.pitch;
  const pitch = Number.isFinite(rawBasePitch)
    ? Math.max(18, Math.min(Number(rawBasePitch), ULTIMATE_CASTER_PITCH))
    : undefined;

  const rawBaseYaw = savedCamera?.yaw ?? renderer?.camTarget?.yaw;
  const yaw = Number.isFinite(rawBaseYaw)
    ? Number(rawBaseYaw) + ULTIMATE_YAW_OFFSET_DEG
    : undefined;

  const { hasHeight, standeeH, standeeW } = getUltimateStandeeMetrics(renderer, token, layoutEntry, actionScale);

  const rawBaseZoom = savedCamera?.zoom ?? renderer?.camTarget?.zoom;
  const canvasEl = view?.canvas ?? renderer?.canvas;
  const cw = Number(canvasEl?.clientWidth);
  const ch = Number(canvasEl?.clientHeight);
  const aspect = cw > 0 && ch > 0 ? cw / ch : 16 / 9;
  let zoom;
  if (Number.isFinite(rawBaseZoom) && rawBaseZoom > 0) {
    // 正交 zoom 为半屏高度。给上下黑边和后续绕拍留白，宽幅动作优先保证横向完整。
    zoom = Math.max(ULTIMATE_ZOOM_MIN, standeeH * 0.83, standeeW * 0.63 / aspect);
  }

  const focus = applyVerticalCameraFocus(center, {
    layoutEntry,
    focusOffsetY: hasHeight ? standeeH * 0.40 : NaN,
    renderer,
    savedCamera,
    pitch,
    yaw
  });
  const { x, z } = clampCameraFocus(renderer, focus.x, focus.z);
  if (Number.isFinite(zoom) && hasHeight && Number.isFinite(layoutEntry?.base?.[1])) {
    const width = standeeW * 0.5;
    const fitZoom = fitCameraZoomToPoints([
      { x: center.x, y: Number(layoutEntry.base[1]), z: center.z, radiusRight: width },
      { x: center.x, y: Number(layoutEntry.base[1]) + standeeH, z: center.z, radiusRight: width }
    ], { x, z, renderer, pitch, yaw, aspect });
    zoom = Math.max(zoom, fitZoom);
  }

  return { x, z, zoom, pitch, yaw };
}

/**
 * 计算绝招阶段二（切换至受击目标群）时的镜头目标 `{ x, z, zoom, pitch, yaw }`。
 * 单目标采用反打微拉近镜头，多目标则自动按目标分布包络调整缩放以同框囊括所有爆发特效。
 */
export function computeUltimateTargetsCameraGoal(
  view,
  targetTokens,
  { savedCamera = null, fxSize = 2.5, fxMode = "upright" } = {}
) {
  const renderer = view?.renderer ?? null;
  const stretch = typeof renderer?.standeeStretch === "function"
    ? Math.max(0.2, Number(renderer.standeeStretch()) || 1)
    : 1;
  const rawBasePitch = savedCamera?.pitch ?? renderer?.camTarget?.pitch;
  // Rutz 以 1/cos(pitch) 拉伸立牌，切镜目标的包络需按目标俯角换算。
  const pitch = Number.isFinite(rawBasePitch)
    ? (fxMode === "ground" ? 42 : 24)
    : undefined;
  const targetStretch = Number.isFinite(pitch)
    ? Math.min(1.6, 1 / Math.max(0.2, Math.cos(pitch * DEG_TO_RAD)))
    : stretch;
  const resolved = [];
  for (const tok of Array.isArray(targetTokens) ? targetTokens : []) {
    if (!tok || tok.destroyed) continue;
    const layoutEntry = findTokenLayoutEntry(renderer, tok);
    const center = readTokenCellCenter(view, tok, layoutEntry);
    if (center && Number.isFinite(center.x) && Number.isFinite(center.z)) {
      const rawDrawH = Number(layoutEntry?.hDraw ?? layoutEntry?.h);
      const baseHeight = Number.isFinite(rawDrawH) && rawDrawH > 0 ? rawDrawH / stretch : 1.35;
      const height = baseHeight * targetStretch;
      const rawWidth = Number(layoutEntry?.w);
      const width = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : height * 0.85;
      const baseY = Number(layoutEntry?.base?.[1]);
      resolved.push({ center, baseY, height, width });
    }
  }
  if (resolved.length === 0) return {};

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let baseYSum = 0;
  let baseYCount = 0;
  let maxHVal = 0;
  let maxWVal = 0;

  for (const item of resolved) {
    minX = Math.min(minX, item.center.x);
    maxX = Math.max(maxX, item.center.x);
    minZ = Math.min(minZ, item.center.z);
    maxZ = Math.max(maxZ, item.center.z);
    maxHVal = Math.max(maxHVal, item.height);
    maxWVal = Math.max(maxWVal, item.width);
    if (Number.isFinite(item.baseY)) {
      baseYSum += item.baseY;
      baseYCount++;
    }
  }

  const center = { x: (minX + maxX) * 0.5, z: (minZ + maxZ) * 0.5 };
  // 贴地阵法抬高机位，避免圆形阵纹在低角度下压成细线。
  const rawBaseYaw = savedCamera?.yaw ?? renderer?.camTarget?.yaw;
  const yaw = Number.isFinite(rawBaseYaw)
    ? Number(rawBaseYaw) - ULTIMATE_YAW_OFFSET_DEG * 0.75
    : undefined;

  const safeFxSize = Math.max(0.8, Math.min(8, Number(fxSize) || 2.5));
  const rawBaseZoom = savedCamera?.zoom ?? renderer?.camTarget?.zoom;
  const canvasEl = view?.canvas ?? renderer?.canvas;
  const cw = Number(canvasEl?.clientWidth);
  const ch = Number(canvasEl?.clientHeight);
  const aspect = cw > 0 && ch > 0 ? cw / ch : 16 / 9;
  let zoom;
  if (Number.isFinite(rawBaseZoom) && rawBaseZoom > 0) {
    if (resolved.length === 1) {
      const ground = fxMode === "ground";
      // 地面特效的纵深按俯角投影，并为焦点与地面间的高度差留出下缘。
      const spanH = ground
        ? Math.max(maxHVal * 1.25, safeFxSize * Math.sin((pitch ?? 42) * DEG_TO_RAD) + 0.7)
        : Math.max(maxHVal, safeFxSize);
      const spanW = Math.max(maxWVal, safeFxSize);
      zoom = Math.max(1.35, spanH * (ground ? 0.76 : 0.88), spanW * 0.64 / aspect);
    } else {
      // 多目标按最终偏航、俯角投影，避免地图轴向跨度无法代表屏幕包络。
      zoom = 2;
    }
  }

  const avgBaseY = baseYCount > 0 ? baseYSum / baseYCount : NaN;
  const focusOffsetY = fxMode === "ground" ? 0.35 : maxHVal * 0.48;
  const focus = applyVerticalCameraFocus(center, {
    baseY: avgBaseY,
    focusOffsetY,
    renderer,
    savedCamera,
    pitch,
    yaw
  });
  const { x, z } = clampCameraFocus(renderer, focus.x, focus.z);
  if (Number.isFinite(zoom) && resolved.length > 1) {
    const ground = fxMode === "ground";
    const effectHalfSpan = safeFxSize * 0.5;
    const effectPoints = resolved.map(item => {
      const y = Number.isFinite(item.baseY) ? item.baseY : (baseYCount ? avgBaseY : 0);
      return {
        x: item.center.x,
        y: ground ? y : y + item.height * 0.5,
        z: item.center.z,
        radiusRight: effectHalfSpan,
        // Rutz 将 upright 的平面直接投到屏幕 right/up；ground 仍需按俯角压缩纵深。
        radiusUp: effectHalfSpan * (ground ? Math.sin((pitch ?? 42) * DEG_TO_RAD) : 1)
      };
    });
    const standeePoints = resolved.flatMap(item => {
      const y = Number.isFinite(item.baseY) ? item.baseY : (baseYCount ? avgBaseY : 0);
      const point = { x: item.center.x, z: item.center.z, radiusRight: item.width * 0.5 };
      return [{ ...point, y }, { ...point, y: y + item.height }];
    });
    zoom = Math.max(
      zoom,
      fitCameraZoomToPoints(effectPoints, { x, z, renderer, pitch, yaw, aspect }),
      fitCameraZoomToPoints(standeePoints, { x, z, renderer, pitch, yaw, aspect })
    );
  }

  return { x, z, zoom, pitch, yaw };
}

function appendNodes(parent, ...nodes) {
  if (!parent) return;
  if (typeof parent.append === "function") {
    parent.append(...nodes);
    return;
  }
  if (typeof parent.appendChild === "function") {
    for (const node of nodes) parent.appendChild(node);
  }
}

function createUltimateStageElement(root, view, actorName, moveName, { reduced = false, theme = ULTIMATE_STAGE_THEMES.ink, onFrame } = {}) {
  if (!root || typeof globalThis.document?.createElement !== "function") {
    return { stageEl: null, stopFx: () => {}, removeGrade: () => {} };
  }
  for (const old of root.querySelectorAll?.(`.${STAGE_CLASS}, .${STAGE_BANNER_CLASS}, .${GRADE_SVG_CLASS}, .${GRADE_STYLE_CLASS}`) ?? []) {
    old.remove();
  }
  root.removeAttribute?.(ROOT_GRADE_ATTR);

  const stageEl = globalThis.document.createElement("div");
  stageEl.className = reduced ? `${STAGE_CLASS} ${STAGE_REDUCED_CLASS}` : STAGE_CLASS;
  stageEl.setAttribute?.("aria-live", "polite");
  stageEl.setAttribute?.("data-xjzl-ult-preset", theme.id);
  stageEl.style?.setProperty?.("--xjzl-ult-accent", theme.accent);
  stageEl.style?.setProperty?.("--xjzl-ult-accent-rgb", theme.accentRgb);

  const vignetteEl = globalThis.document.createElement("div");
  vignetteEl.className = "xjzl-diorama-ult-vignette";

  let fxCanvasEl = null;
  let flashEl = null;
  if (!reduced) {
    flashEl = globalThis.document.createElement("div");
    flashEl.className = "xjzl-diorama-ult-flash";
    fxCanvasEl = globalThis.document.createElement("canvas");
    fxCanvasEl.className = "xjzl-diorama-ult-fx";
    fxCanvasEl.setAttribute?.("aria-hidden", "true");
  }

  const topBarEl = globalThis.document.createElement("div");
  topBarEl.className = "xjzl-diorama-ult-bar xjzl-diorama-ult-bar--top";

  const bottomBarEl = globalThis.document.createElement("div");
  bottomBarEl.className = "xjzl-diorama-ult-bar xjzl-diorama-ult-bar--bottom";

  if (actorName || moveName) {
    const bannerEl = globalThis.document.createElement("div");
    bannerEl.className = STAGE_BANNER_CLASS;

    const actorEl = globalThis.document.createElement("div");
    actorEl.className = "xjzl-diorama-ult-banner__actor";
    actorEl.textContent = actorName || "";

    const moveEl = globalThis.document.createElement("div");
    moveEl.className = "xjzl-diorama-ult-banner__move";
    moveEl.textContent = moveName || "";

    appendNodes(bannerEl, actorEl, moveEl);
    bannerEl.style?.setProperty?.("--move-length", String(Math.max(4, Array.from(moveName).length)));
    appendNodes(stageEl, bannerEl);
  }

  if (fxCanvasEl && flashEl) {
    appendNodes(stageEl, vignetteEl, fxCanvasEl, flashEl, topBarEl, bottomBarEl);
  } else {
    appendNodes(stageEl, vignetteEl, topBarEl, bottomBarEl);
  }
  appendNodes(root, stageEl);

  let removeGrade = () => {};
  if (!reduced) {
    removeGrade = createColorGradeArtifacts(root, theme);
    root.classList?.add?.(ROOT_CINEMATIC_CLASS);
  }

  const stopFx = startUltimateAtmosphereLoop(fxCanvasEl, view, { reduced, theme, onFrame });

  if (typeof globalThis.requestAnimationFrame === "function") {
    globalThis.requestAnimationFrame(() => {
      if (stageEl.isConnected) stageEl.classList.add(STAGE_VISIBLE_CLASS);
    });
  } else {
    stageEl.classList.add(STAGE_VISIBLE_CLASS);
  }
  return { stageEl, stopFx, removeGrade };
}

function attachCameraInteractionWatch(stage) {
  const canvasEl = stage?.view?.canvas;
  if (!canvasEl || typeof canvasEl.addEventListener !== "function") return () => {};
  const markInteracted = () => {
    if (activeStage === stage) stage.userInteracted = true;
  };
  canvasEl.addEventListener("pointerdown", markInteracted, { capture: true, passive: true });
  canvasEl.addEventListener("wheel", markInteracted, { capture: true, passive: true });
  return () => {
    canvasEl.removeEventListener("pointerdown", markInteracted, { capture: true });
    canvasEl.removeEventListener("wheel", markInteracted, { capture: true });
  };
}

function snapshotCamTarget(camTarget) {
  if (!camTarget) return null;
  return {
    x: Number(camTarget.x),
    z: Number(camTarget.z),
    zoom: Number(camTarget.zoom),
    ...(Number.isFinite(camTarget.pitch) ? { pitch: Number(camTarget.pitch) } : {}),
    ...(Number.isFinite(camTarget.yaw) ? { yaw: Number(camTarget.yaw) } : {})
  };
}

function approxEqualCam(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-3;
}

/** 利用 Rutz 自带阻尼先快速入镜，再沿施放者等高弧线缓推，保持投影焦点不漂移。 */
function advanceCasterShot(stage, elapsed) {
  const shot = stage.shot;
  if (!shot || activeStage !== stage || elapsed < 170) return;
  const { renderer, appliedCamera } = stage;
  const cam = renderer.camTarget;
  if (stage.userInteracted || !canAdjustUltimateCamera(renderer)
    || Object.keys(appliedCamera).some(key => !approxEqualCam(cam[key], appliedCamera[key]))) {
    stage.shot = null;
    return;
  }
  const { origin, center, duration } = shot;
  const q = Math.min(1, (elapsed - 170) / duration);
  const ease = q * q * (3 - 2 * q);
  const angle = 7 * ease * DEG_TO_RAD;
  const dx = origin.x - center.x;
  const dz = origin.z - center.z;
  cam.x = center.x + dx * Math.cos(angle) + dz * Math.sin(angle);
  cam.z = center.z + dz * Math.cos(angle) - dx * Math.sin(angle);
  cam.yaw = origin.yaw + 7 * ease;
  cam.zoom = origin.zoom * (1 - 0.095 * ease);
  renderer._clampTarget?.();
  if (shot.points?.length) {
    const fitZoom = fitCameraZoomToPoints(shot.points, {
      x: cam.x,
      z: cam.z,
      renderer,
      pitch: Number(cam.pitch),
      yaw: Number(cam.yaw),
      aspect: shot.aspect
    });
    cam.zoom = Math.max(cam.zoom, fitZoom);
  }
  stage.appliedCamera = snapshotCamTarget(cam);
  if (Number.isFinite(renderer.version)) renderer.version++;
  stage.view._wakeAt = performance.now();
  if (q === 1) stage.shot = null;
}

/**
 * 启动 2.5D 绝招电影舞台：挂载上下宽银幕黑边、中心通透冷玄暗角、SVG 电影 LUT 调色滤镜、
 * 主题四层氛围粒子与宽银幕光斩瞬闪，在左侧竖排题名，并在允许时特写聚焦施放者。
 */
export function startUltimateStage(
  view,
  { token, moveName = "", durationMs = 2000, reduced = false, actionScale = 1, presetId = "ink" } = {}
) {
  if (!view) return null;
  flushExitingStage();
  const renderer = view.renderer ?? null;
  const actorName = String(token?.name ?? token?.actor?.name ?? "").trim();
  const titleText = String(moveName || "").trim();
  const theme = resolveUltimateStageTheme(presetId);

  // 若上一个舞台尚未结束，保留其未被打断的原始相机位置以便最终还原
  const prevSavedCamera = activeStage?.renderer === renderer && !activeStage.userInteracted
    ? activeStage.savedCamera
    : null;
  if (activeStage) {
    stopUltimateStage({ restoreCamera: false });
  }

  let savedCamera = prevSavedCamera;
  let appliedCamera = null;
  if (canAdjustUltimateCamera(renderer, { reduced })) {
    const camTarget = renderer.camTarget;
    if (!savedCamera) {
      savedCamera = snapshotCamTarget(camTarget);
    }
    const goal = computeUltimateCameraGoal(view, token, { savedCamera, actionScale });
    if (Number.isFinite(goal.x)) camTarget.x = goal.x;
    if (Number.isFinite(goal.z)) camTarget.z = goal.z;
    if (Number.isFinite(goal.zoom)) camTarget.zoom = goal.zoom;
    if (Number.isFinite(goal.pitch)) camTarget.pitch = goal.pitch;
    if (Number.isFinite(goal.yaw)) camTarget.yaw = goal.yaw;
    renderer._clampTarget?.();
    appliedCamera = snapshotCamTarget(camTarget);
    if (Number.isFinite(renderer.version)) renderer.version++;
    view._wakeAt = performance.now();
  }

  const safeDuration = clampStageGuardDurationMs(durationMs);
  const center = appliedCamera && readTokenCellCenter(view, token);
  const shotLayout = center && findTokenLayoutEntry(renderer, token);
  const shotMetrics = shotLayout && getUltimateStandeeMetrics(renderer, token, shotLayout, actionScale);
  const shotBaseY = Number(shotLayout?.base?.[1]);
  const shotCanvas = view?.canvas ?? renderer?.canvas;
  const shotWidth = Number(shotCanvas?.clientWidth);
  const shotHeight = Number(shotCanvas?.clientHeight);
  const shot = center && shotMetrics?.hasHeight && Number.isFinite(shotBaseY)
    ? {
      center,
      origin: appliedCamera,
      duration: Math.min(1500, safeDuration * 0.72),
      aspect: shotWidth > 0 && shotHeight > 0 ? shotWidth / shotHeight : 16 / 9,
      points: [
        { x: center.x, y: shotBaseY, z: center.z, radiusRight: shotMetrics.standeeW * 0.5 },
        { x: center.x, y: shotBaseY + shotMetrics.standeeH, z: center.z, radiusRight: shotMetrics.standeeW * 0.5 }
      ]
    }
    : null;
  const { stageEl, stopFx, removeGrade } = createUltimateStageElement(view.root, view, actorName, titleText, {
    reduced,
    theme,
    onFrame: elapsed => advanceCasterShot(stage, elapsed)
  });
  const stage = {
    shot: shot && Number.isFinite(appliedCamera.yaw) && Number.isFinite(appliedCamera.zoom) ? shot : null,
    view,
    renderer,
    root: view.root ?? null,
    savedCamera,
    appliedCamera,
    userInteracted: false,
    reduced: Boolean(reduced),
    stageEl,
    stopFx,
    removeGrade,
    timerId: 0,
    detachListeners: null
  };
  activeStage = stage;
  stage.detachListeners = attachCameraInteractionWatch(stage);

  stage.timerId = globalThis.setTimeout?.(() => {
    stopUltimateStage({ restoreCamera: true, stage });
  }, safeDuration) ?? 0;

  return stage;
}

/** 同步延长/刷新已启动绝招舞台的持续时间（例如首次加载长视频获取元数据后）。 */
export function extendUltimateStageDuration(stage, durationMs) {
  if (!stage || activeStage !== stage) return false;
  if (stage.timerId) {
    globalThis.clearTimeout?.(stage.timerId);
    stage.timerId = 0;
  }
  const safeDuration = clampStageGuardDurationMs(durationMs);
  stage.timerId = globalThis.setTimeout?.(() => {
    stopUltimateStage({ restoreCamera: true, stage });
  }, safeDuration) ?? 0;
  return true;
}

/**
 * 绝招阶段二转场：无缝保留当前电影黑边、LUT 与粒子氛围，将特写机位推进到受击目标位置并刷新舞台保护超时。
 * 保留阶段一记录的原始 `savedCamera`，确保整场绝招收尾后统一还原初始镜头。
 */
export function focusUltimateStageOnTargets(
  stage,
  targetTokens,
  { durationMs = 2000, fxSize = 2.5, fxMode = "upright" } = {}
) {
  if (!stage || activeStage !== stage) return false;
  stage.shot = null;
  if (!stage.reduced) stage.stageEl?.setAttribute?.("data-xjzl-ult-phase", "impact");
  extendUltimateStageDuration(stage, durationMs);
  const renderer = stage.renderer;
  const view = stage.view;
  if (!stage.userInteracted && canAdjustUltimateCamera(renderer, { reduced: stage.reduced })) {
    const goal = computeUltimateTargetsCameraGoal(view, targetTokens, {
      savedCamera: stage.savedCamera,
      fxSize,
      fxMode
    });
    const camTarget = renderer.camTarget;
    if (Number.isFinite(goal.x)) camTarget.x = goal.x;
    if (Number.isFinite(goal.z)) camTarget.z = goal.z;
    if (Number.isFinite(goal.zoom)) camTarget.zoom = goal.zoom;
    if (Number.isFinite(goal.pitch)) camTarget.pitch = goal.pitch;
    if (Number.isFinite(goal.yaw)) camTarget.yaw = goal.yaw;
    renderer._clampTarget?.();
    stage.appliedCamera = snapshotCamTarget(camTarget);
    if (Number.isFinite(renderer.version)) renderer.version++;
    if (view) view._wakeAt = performance.now();
  }
  return true;
}

/**
 * 结束绝招舞台：撤销 LUT 滤镜并收起电影黑边/暗角/氛围粒子；若玩家期间未主动拖动视角，则平滑恢复原镜头。
 * 传入 `stage` 时仅关闭匹配实例，防止前序绝招收尾误关后续角色的舞台。
 */
export function stopUltimateStage({ restoreCamera = true, stage: expectedStage = null } = {}) {
  if (!expectedStage && !restoreCamera) {
    flushExitingStage();
  }
  const stage = activeStage;
  if (!stage || (expectedStage && stage !== expectedStage)) return false;
  activeStage = null;

  if (stage.timerId) {
    globalThis.clearTimeout?.(stage.timerId);
    stage.timerId = 0;
  }
  try {
    stage.detachListeners?.();
  } catch (error) {
    console.warn(`${MODULE_ID} | 清理绝招舞台监听失败。`, error);
  }
  stage.root?.classList?.remove?.(ROOT_CINEMATIC_CLASS);
  stage.removeGrade?.();

  if (
    restoreCamera === true
    && !stage.reduced
    && stage.stageEl?.isConnected
    && typeof globalThis.setTimeout === "function"
  ) {
    flushExitingStage();
    stage.stageEl.classList?.remove?.(STAGE_VISIBLE_CLASS);
    const exiting = {
      root: stage.root,
      stageEl: stage.stageEl,
      stopFx: stage.stopFx,
      removeGrade: stage.removeGrade,
      timerId: 0
    };
    exitingStage = exiting;
    exiting.timerId = globalThis.setTimeout(() => {
      if (exitingStage === exiting) flushExitingStage();
      else {
        exiting.stopFx?.();
        exiting.removeGrade?.();
        exiting.stageEl?.remove?.();
      }
    }, STAGE_EXIT_MS);
  } else {
    stage.stopFx?.();
    stage.stageEl?.remove?.();
  }

  const renderer = stage.renderer;
  const saved = stage.savedCamera;
  const applied = stage.appliedCamera;
  const onlyIfUnchanged = restoreCamera === "if-unchanged";
  if (restoreCamera && saved && renderer?.camTarget && !renderer.camLock) {
    const shouldRestoreField = key => !onlyIfUnchanged
      || (Boolean(applied) && approxEqualCam(Number(renderer.camTarget[key]), applied[key]));
    if (!stage.userInteracted || onlyIfUnchanged) {
      let changed = false;
      for (const key of ["x", "z", "zoom"]) {
        if (Number.isFinite(saved[key]) && shouldRestoreField(key)) {
          renderer.camTarget[key] = saved[key];
          changed = true;
        }
      }
      if (renderer.topDown) {
        // 保留用户切换后的俯视视角，同时将 Rutz 记住的退出俯视偏航角还原为演出前角度
        if (
          Number.isFinite(saved.yaw)
          && renderer._yawBeforeTop !== undefined
          && (!onlyIfUnchanged || (Boolean(applied) && approxEqualCam(Number(renderer._yawBeforeTop), applied.yaw)))
        ) {
          renderer._yawBeforeTop = saved.yaw;
          changed = true;
        }
      } else {
        for (const key of ["pitch", "yaw"]) {
          if (Number.isFinite(saved[key]) && shouldRestoreField(key)) {
            renderer.camTarget[key] = saved[key];
            changed = true;
          }
        }
      }
      if (changed) {
        renderer._clampTarget?.();
        if (Number.isFinite(renderer.version)) renderer.version++;
        if (stage.view) stage.view._wakeAt = performance.now();
      }
    } else if (
      renderer.topDown
      && Number.isFinite(saved.yaw)
      && Boolean(applied)
      && Number.isFinite(renderer._yawBeforeTop)
      && approxEqualCam(Number(renderer._yawBeforeTop), applied.yaw)
    ) {
      renderer._yawBeforeTop = saved.yaw;
    }
  }
  return true;
}

/** 供渲染循环判断绝招舞台是否仍在运行。 */
export function isUltimateStageActive() {
  return Boolean(activeStage);
}
