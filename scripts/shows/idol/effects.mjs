export const IDOL_SHOW_DURATION = 8800;

// 角色染色与灯组共享时间点。最后一拍收回角色染色，灯光随镜头回程前淡出。
export const IDOL_LIGHT_CUES = [
  { at: 0,    tint: [1, 0.76, 0.96], colors: [[255, 102, 169], [147, 108, 255], [255, 232, 225]] },
  { at: 1520, tint: [0.73, 0.94, 1], colors: [[82, 231, 255], [107, 132, 255], [227, 251, 255]] },
  { at: 3250, tint: [0.86, 0.73, 1], colors: [[167, 121, 255], [252, 103, 190], [247, 226, 255]] },
  { at: 5080, tint: [0.72, 1, 0.91], colors: [[93, 248, 193], [91, 162, 255], [224, 255, 242]] },
  { at: 6720, tint: [1, 0.89, 0.66], colors: [[255, 183, 79], [248, 116, 145], [255, 243, 199]] },
  { at: 8040, tint: [1, 1, 1],       colors: [[255, 183, 79], [248, 116, 145], [255, 243, 199]] }
];

const TAU = Math.PI * 2;
const FINALE_AT = IDOL_LIGHT_CUES[4].at;
const unit = (n) => Math.max(0, Math.min(1, n));
const smooth = (n) => { const t = unit(n); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const color = (rgb, alpha) => `rgba(${rgb.join(",")},${unit(alpha)})`;
const noise = (n) => {
  const seed = Math.sin(n * 224.17 + 17.39) * 41758.43;
  return seed - Math.floor(seed);
};
const DUST = Array.from({ length: 72 }, (_, n) => [noise(n), noise(n + 100), noise(n + 200), noise(n + 300)]);
const FOIL = Array.from({ length: 48 }, (_, n) => [noise(n + 400), noise(n + 500), noise(n + 600), noise(n + 700)]);
const beamTextures = new Map();
let particleTextures;

function halo(ctx, x, y, radius, rgb, strength) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color(rgb, strength));
  gradient.addColorStop(0.23, color(rgb, strength * 0.54));
  gradient.addColorStop(0.55, color(rgb, strength * 0.12));
  gradient.addColorStop(1, color(rgb, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

/** 缓存光束纹理。横向使用柔边衰减，纵向收淡，让光束自然融入雾气和地面。 */
function beamTexture(ctx, rgb) {
  const key = rgb.join(",");
  if (beamTextures.has(key)) return beamTextures.get(key);

  const beam = ctx.canvas.ownerDocument.createElement("canvas");
  beam.width = 96;
  beam.height = 160;
  const painter = beam.getContext("2d");
  const pixels = painter.createImageData(beam.width, beam.height);
  for (let y = 0; y < beam.height; y++) {
    const t = y / (beam.height - 1);
    const spread = mix(0.065, 0.95, t);
    const fade = smooth(t / 0.08) * (1 - smooth((t - 0.63) / 0.37)) * mix(1, 0.83, t);
    for (let x = 0; x < beam.width; x++) {
      const across = (2 * x / (beam.width - 1) - 1) / spread;
      const soft = Math.exp(-4.8 * across ** 2);
      const core = Math.exp(-19 * across ** 2);
      const offset = 4 * (y * beam.width + x);
      pixels.data[offset] = rgb[0];
      pixels.data[offset + 1] = rgb[1];
      pixels.data[offset + 2] = rgb[2];
      pixels.data[offset + 3] = 255 * fade * (soft * 0.76 + core * 0.24);
    }
  }
  painter.putImageData(pixels, 0, 0);
  beamTextures.set(key, beam);
  return beam;
}

function spotlight(ctx, source, target, width, before, after, blend, strength) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const length = Math.hypot(dx, dy);
  ctx.save();
  ctx.translate(source.x, source.y);
  ctx.rotate(Math.atan2(-dx, dy));
  const nextBeam = beamTexture(ctx, after);
  const previousBeam = blend < 1 ? beamTexture(ctx, before) : nextBeam;
  if (previousBeam === nextBeam) {
    ctx.globalAlpha = strength;
    ctx.drawImage(nextBeam, -width, 0, width * 2, length);
  } else {
    ctx.globalAlpha = strength * (1 - blend);
    ctx.drawImage(previousBeam, -width, 0, width * 2, length);
    ctx.globalAlpha = strength * blend;
    ctx.drawImage(nextBeam, -width, 0, width * 2, length);
  }
  ctx.restore();
}

/** 复用柔焦粒子与冷暖两种衍射高光，避免每帧为单颗星尘创建渐变。 */
function getParticleTextures(ctx) {
  if (particleTextures) return particleTextures;
  const makeTexture = (glow, glint) => {
    const texture = ctx.canvas.ownerDocument.createElement("canvas");
    texture.width = texture.height = 64;
    const painter = texture.getContext("2d");
    halo(painter, 32, 32, 32, glow, glint ? 0.54 : 0.80);
    if (glint) {
      for (const angle of [0, Math.PI / 2]) {
        painter.save();
        painter.translate(32, 32);
        painter.rotate(angle);
        painter.scale(1, 0.095);
        halo(painter, 0, 0, angle === 0 ? 26 : 31, glint, 0.97);
        painter.restore();
      }
      halo(painter, 32, 32, 8, [255, 251, 241], 1);
    }
    return texture;
  };
  particleTextures = {
    mote: makeTexture([191, 211, 255]),
    glint: makeTexture([191, 211, 255], [252, 240, 255]),
    gold: makeTexture([255, 171, 82], [255, 230, 155])
  };
  return particleTextures;
}

function particle(ctx, texture, x, y, size, alpha) {
  ctx.globalAlpha = unit(alpha);
  ctx.drawImage(texture, x - size, y - size, size * 2, size * 2);
}

function drawFloor(ctx, feet, radius, palette, sinceCue, strength, accent) {
  const [key, fill, rim] = palette;
  ctx.save();
  ctx.translate(feet.x, feet.y);
  ctx.scale(1, 0.35);
  halo(ctx, 0, 0, radius * 2.18, fill, strength * 0.49);
  halo(ctx, 0, 0, radius * 1.30, key, strength * (0.38 + accent * 0.20));

  const sweep = ctx.createLinearGradient(-radius * 1.6, 0, radius * 1.6, 0);
  sweep.addColorStop(0, color(fill, 0.02 * strength));
  sweep.addColorStop(0.34, color(fill, 0.49 * strength));
  sweep.addColorStop(0.64, color(rim, 0.77 * strength));
  sweep.addColorStop(1, color(key, 0.04 * strength));
  ctx.lineWidth = 3.2;
  ctx.lineCap = "round";
  ctx.strokeStyle = sweep;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.22, 0.12, Math.PI * 0.96);
  const outerStart = Math.PI * 1.13;
  const outerRadius = radius * 1.62;
  ctx.moveTo(Math.cos(outerStart) * outerRadius, Math.sin(outerStart) * outerRadius);
  ctx.arc(0, 0, outerRadius, outerStart, Math.PI * 1.83);
  ctx.stroke();

  if (accent > 0) {
    ctx.beginPath();
    ctx.arc(0, 0, radius * (0.76 + Math.sqrt(sinceCue) * 0.53), 0, TAU);
    ctx.lineWidth = 2.7;
    ctx.strokeStyle = color(rim, strength * accent * 0.69);
    ctx.stroke();
  }
  ctx.restore();
}

/** 绘制贴近舞台的两束彗尾。压低后半圈经过立牌中部时的亮度，给角色留出轮廓。 */
function drawTrails(ctx, feet, radius, time, palette, textures, strength, accent) {
  ctx.save();
  for (let lane = 0; lane < 2; lane++) {
    const phase = time * (lane ? -1.46 : 1.83) + lane * 2.25;
    const reach = radius * (lane ? 1.76 : 1.37);
    const rgb = palette[lane];
    for (let i = 27; i >= 0; i--) {
      const u = i / 28;
      const angle = phase - u * (lane ? -3.25 : 3.45);
      const next = angle - (lane ? -3.25 : 3.45) / 28;
      const depth = Math.sin(angle);
      const x = feet.x + Math.cos(angle) * reach;
      const y = feet.y + radius * (depth * 0.43 - 0.55 - lane * 0.43 + u * 0.60);
      const visible = depth >= 0 ? 1 : mix(0.10, 0.68, smooth(Math.abs(x - feet.x) / radius));
      const fade = (1 - u) ** 1.55 * strength * visible;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(feet.x + Math.cos(next) * reach, y + radius * ((Math.sin(next) - depth) * 0.43 + 0.60 / 28));
      ctx.lineWidth = (0.80 + radius * 0.054 * (1 - u)) * (1 + accent * 0.32);
      ctx.strokeStyle = color(rgb, fade * 0.54);
      ctx.stroke();
      ctx.lineWidth *= 0.36;
      ctx.strokeStyle = color(palette[2], fade * 0.85);
      ctx.stroke();
      if (i === 0) particle(ctx, textures.glint, x, y, 12 + radius * 0.12, fade * (0.82 + accent * 0.18));
    }
  }
  ctx.restore();
}

/** 星尘由演出时间直接采样，掉帧时仍与 Director 的镜头和灯光节拍对齐。 */
function drawDust(ctx, feet, radius, time, palette, textures, strength, accent) {
  ctx.save();
  for (const [index, [phase, seed, drift, size]] of DUST.entries()) {
    const ambient = index < 18;
    const age = (time * (0.24 + drift * 0.16) + phase) % 1;
    const angle = phase * TAU + time * (0.23 + seed * 0.25);
    const reach = radius * (ambient ? 1.7 + seed * 2.42 : 0.65 + age * (0.88 + seed * 1.38));
    const x = feet.x + Math.cos(angle) * reach;
    const y = feet.y + Math.sin(angle) * reach * 0.34 - radius * age * (0.95 + drift * 1.95);
    const side = smooth(Math.abs(x - feet.x) / (radius * 0.86));
    const life = smooth(age / 0.22) * smooth((1 - age) / 0.40);
    const alpha = strength * life * mix(0.15, 1, side);
    if (ambient) {
      const blur = 5 + size ** 2 * radius * 0.15;
      particle(ctx, textures.mote, x, y, blur, alpha * 0.25);
    } else if (index % 11 === 0) {
      const flash = (0.5 + 0.5 * Math.cos(age * TAU * 2 + seed * TAU)) ** 5;
      particle(ctx, textures.glint, x, y, 7 + size * 8, alpha * (0.19 + flash * (0.72 + accent * 0.22)));
    } else {
      particle(ctx, textures.mote, x, y, 2.5 + size ** 2 * 4.9, alpha * 0.93);
      ctx.globalAlpha = 1;
      ctx.fillStyle = color(palette[index % 3], alpha * (0.60 + accent * 0.27));
      const core = 0.86 + size ** 3 * 1.5;
      ctx.fillRect(x - core / 2, y - core / 2, core, core);
    }
  }
  ctx.restore();
}

/** 谢幕粒子从舞台两侧短促喷出，随重力下落并翻转出金箔反光。 */
function drawFinale(ctx, feet, radius, age, palette, textures, strength) {
  if (age <= 0) return;
  ctx.save();
  const flare = smooth(age / 0.14) * (1 - smooth(age / 0.75));
  if (flare > 0) {
    for (const side of [-1, 1]) {
      const x = feet.x + side * radius * 0.88;
      const y = feet.y - radius * (0.14 + age * 1.12);
      ctx.globalAlpha = 1;
      halo(ctx, x, y, radius * 1.22, palette[0], strength * flare * 0.65);
      particle(ctx, textures.gold, x, y, radius * (0.42 + age * 0.5), strength * flare);
    }
  }
  for (const [index, [delay, flight, turn, size]] of FOIL.entries()) {
    const t = age - delay * 0.38;
    if (t <= 0 || t >= 1.68) continue;
    const side = index % 2 === 0 ? -1 : 1;
    const x = feet.x + side * radius * (0.66 + t * (0.70 + flight * 1.42));
    const y = feet.y + radius * (0.12 - t * (2.86 + size * 2.56) + t * t * 2.65);
    const alpha = strength * smooth(t / 0.11) * smooth((1.68 - t) / 0.65);
    const spin = Math.cos(t * (7 + turn * 8) + turn * TAU);
    const shiny = Math.abs(spin) ** 7;
    if (index % 6 === 0) {
      particle(ctx, textures.gold, x, y, 9 + size * 12, alpha * (0.20 + shiny * 0.80));
    }
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(side * 0.62 + t * (turn - 0.5) * 3.4);
    ctx.fillStyle = color(palette[shiny > 0.57 ? 2 : 0], alpha * (0.47 + 0.53 * shiny));
    const w = (1.4 + size * 2.7) * (0.18 + Math.abs(spin) * 0.82);
    const h = 2.7 + size ** 2 * 6.1;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }
  ctx.restore();
}

/** 根据 Director 的当前时间和立牌投影，绘制灯雾、舞台星尘和谢幕金箔。 */
export function drawIdolLights(ctx, width, height, feet, head, elapsed) {
  if (![feet.x, feet.y, head.x, head.y, elapsed].every(Number.isFinite)) return;
  const strength = smooth(elapsed / 410) * smooth((IDOL_SHOW_DURATION - elapsed) / 820);
  if (strength <= 0) return;

  const index = IDOL_LIGHT_CUES.findLastIndex((cue) => elapsed >= cue.at);
  const cue = IDOL_LIGHT_CUES[index];
  const previous = IDOL_LIGHT_CUES[Math.max(0, index - 1)];
  const blend = smooth((elapsed - cue.at) / 480);
  const palette = cue.colors.map((rgb, lane) => rgb.map((v, channel) => Math.round(mix(previous.colors[lane][channel], v, blend))));
  const [key, fill, rim] = palette;
  const sinceCue = (elapsed - cue.at) / 1000;
  const accent = index === IDOL_LIGHT_CUES.length - 1 ? 0 : smooth(sinceCue / 0.20) * (1 - smooth((sinceCue - 0.17) / 0.89));
  const time = elapsed / 1000;
  const center = { x: mix(feet.x, head.x, 0.55), y: mix(feet.y, head.y, 0.55) };
  const radius = Math.min(Math.min(width, height) * 0.19, Math.max(height * 0.08, Math.hypot(head.x - feet.x, head.y - feet.y) * 0.38));

  ctx.save();
  const wash = ctx.createRadialGradient(center.x, center.y, radius * 0.42, center.x, center.y, Math.max(width, height) * 0.68);
  wash.addColorStop(0, color([16, 15, 31], 0));
  wash.addColorStop(0.42, color([17, 15, 32], 0.40 * strength));
  wash.addColorStop(1, color([7, 8, 22], 0.80 * strength));
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, width, height);

  ctx.globalCompositeOperation = "screen";
  halo(ctx, feet.x - radius * 0.52, center.y + radius * 0.65, radius * 2.75, key, strength * (0.32 + accent * 0.10));
  halo(ctx, center.x + radius * 1.05, center.y - radius * 0.28, radius * 2.52, fill, strength * (0.25 + accent * 0.08));
  for (const [lane, offset] of [[0, -1], [1, 1], [2, 0.30]]) {
    const sweep = Math.sin(time * (0.92 + lane * 0.13) + lane * 2.1);
    const source = { x: mix(width * (0.5 + offset * 0.35), feet.x, 0.13) + width * sweep * 0.072, y: -height * 0.035 };
    const target = { x: feet.x + radius * (-offset * 0.43 + sweep * 0.82), y: feet.y + radius * 1.17 };
    spotlight(ctx, source, target, radius * (lane === 2 ? 0.93 : 1.76),
      previous.colors[lane], cue.colors[lane], blend, strength * (lane === 2 ? 0.27 + accent * 0.12 : 0.64 + accent * 0.19));
  }
  halo(ctx, head.x + radius * 0.66, head.y + radius * 0.35, radius * 1.42, rim, strength * (0.25 + accent * 0.11));
  drawFloor(ctx, feet, radius, palette, sinceCue, strength, accent);

  const textures = getParticleTextures(ctx);
  drawTrails(ctx, feet, radius, time, palette, textures, strength, accent);
  drawDust(ctx, feet, radius, time, palette, textures, strength, accent);
  drawFinale(ctx, feet, radius, (elapsed - FINALE_AT) / 1000, palette, textures, strength);
  ctx.restore();
}
