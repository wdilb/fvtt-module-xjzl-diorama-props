export const IDOL_SHOW_DURATION = 8800;

// 角色染色与屏幕灯组共享时间点。最后一拍收回角色染色，灯光随镜头回程前淡出。
export const IDOL_LIGHT_CUES = [
  { at: 0,    tint: [1, 0.76, 0.96], colors: [[255, 89, 174], [182, 105, 255], [255, 231, 237]] },
  { at: 1520, tint: [0.73, 0.94, 1], colors: [[65, 237, 255], [113, 118, 255], [229, 253, 255]] },
  { at: 3250, tint: [0.86, 0.73, 1], colors: [[165, 111, 255], [255, 82, 189], [241, 223, 255]] },
  { at: 5080, tint: [0.72, 1, 0.91], colors: [[100, 255, 204], [83, 173, 255], [210, 255, 246]] },
  { at: 6720, tint: [1, 0.89, 0.66], colors: [[255, 178, 74], [255, 103, 173], [255, 250, 207]] },
  { at: 8040, tint: [1, 1, 1],       colors: [[255, 178, 74], [255, 103, 173], [255, 250, 207]] }
];

const TAU = Math.PI * 2;
const unit = (n) => Math.max(0, Math.min(1, n));
const smooth = (n) => { const t = unit(n); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const color = (rgb, alpha) => `rgba(${rgb.join(",")},${unit(alpha)})`;
const noise = (n) => {
  const seed = Math.sin(n * 224.17 + 17.39) * 41758.43;
  return seed - Math.floor(seed);
};
const STARS = Array.from({ length: 144 }, (_, n) => [noise(n), noise(n + 150), noise(n + 300), noise(n + 450)]);

function halo(ctx, x, y, radius, rgb, strength) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color(rgb, strength));
  gradient.addColorStop(0.24, color(rgb, strength * 0.63));
  gradient.addColorStop(0.6, color(rgb, strength * 0.18));
  gradient.addColorStop(1, color(rgb, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

function spotlight(ctx, x, y, target, radius, rgb, strength) {
  const length = Math.hypot(target.x - x, target.y - y);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(x - target.x, target.y - y));
  const falloff = ctx.createLinearGradient(-radius, 0, radius, 0);
  for (const [at, alpha] of [[0, 0], [0.25, 0.21], [0.44, 0.8], [0.5, 1], [0.56, 0.8], [0.75, 0.21], [1, 0]]) {
    falloff.addColorStop(at, color(rgb, strength * alpha));
  }
  ctx.fillStyle = falloff;
  ctx.beginPath();
  ctx.moveTo(-radius * 0.09, 0);
  ctx.lineTo(radius * 0.09, 0);
  ctx.lineTo(radius, length);
  ctx.quadraticCurveTo(0, length + radius * 0.27, -radius, length);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function ribbon(ctx, x, y, radius, rgb, strength, time, index) {
  const width = radius * (1.5 + index * 0.6);
  const phase = time * (index ? -1.5 : 2.1) + index;
  // 把星尘沿两条环绕立体感的轨迹铺开，尾部逐段变细。
  ctx.lineCap = "round";
  for (let i = 0; i < 44; i++) {
    const u = i / 44;
    const a = phase - u * 4.5;
    const b = a - 4.5 / 44;
    const startY = y + Math.sin(a) * radius * 0.48 + u * radius * 1.05;
    const endY = y + Math.sin(b) * radius * 0.48 + (u + 1 / 44) * radius * 1.05;
    const fade = strength * (1 - u) ** 1.4;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * width, startY);
    ctx.lineTo(x + Math.cos(b) * width, endY);
    ctx.lineWidth = Math.max(1, radius * 0.14) * (1 - u * 0.8);
    ctx.strokeStyle = color(rgb, fade * 0.42);
    ctx.stroke();
    ctx.lineWidth *= 0.25;
    ctx.strokeStyle = color(rgb, fade * 0.9);
    ctx.stroke();
  }
}

function starField(ctx, width, height, center, radius, time, palette, strength, burst) {
  for (const [index, [phase, seed, drift, size]] of STARS.entries()) {
    const spread = (time * (0.21 + drift * 0.23) + phase) % 1;
    const angle = phase * TAU + time * (0.2 + seed * 0.18);
    const reach = index < 102 ? radius * (0.42 + (spread + burst * 0.22) * (2.9 + seed * 2.8)) : width * (0.24 + seed * 0.39);
    const x = center.x + Math.cos(angle) * reach;
    const y = center.y + Math.sin(angle) * reach * 0.62 - spread * height * (0.18 + drift * 0.24);
    const pulse = (0.45 + 0.55 * Math.sin(angle * 3 + time * (2 + seed)) ** 4) * Math.sin(spread * Math.PI);
    const alpha = unit(strength * (pulse + burst * 0.34));
    const r = (1.1 + size ** 3 * 6.5) * (1 + burst * 0.5);
    const rgb = palette[index % palette.length];
    ctx.fillStyle = color(rgb, alpha);
    ctx.beginPath();
    if (index % 5 === 0) {
      ctx.moveTo(x - r, y); ctx.quadraticCurveTo(x, y - r * 0.22, x, y - r * 1.45);
      ctx.quadraticCurveTo(x, y - r * 0.22, x + r, y); ctx.quadraticCurveTo(x, y + r * 0.22, x, y + r * 1.45);
      ctx.quadraticCurveTo(x, y + r * 0.22, x - r, y);
    } else {
      ctx.arc(x, y, r * 0.54, 0, TAU);
    }
    ctx.fill();
  }
}

/** 绘制多段灯组与星尘，统一使用 Director 的当前时间和立牌投影。 */
export function drawIdolLights(ctx, width, height, feet, head, elapsed) {
  if (![feet.x, feet.y, head.x, head.y, elapsed].every(Number.isFinite)) return;
  const strength = smooth(elapsed / 440) * smooth((IDOL_SHOW_DURATION - elapsed) / 760);
  if (strength <= 0) return;

  const index = IDOL_LIGHT_CUES.findLastIndex((cue) => elapsed >= cue.at);
  const cue = IDOL_LIGHT_CUES[index];
  const previous = IDOL_LIGHT_CUES[Math.max(0, index - 1)];
  const blend = smooth((elapsed - cue.at) / 480);
  const palette = cue.colors.map((rgb, lane) => rgb.map((v, channel) => Math.round(mix(previous.colors[lane][channel], v, blend))));
  const [key, fill, rim] = palette;
  const beat = index === 0 || index === IDOL_LIGHT_CUES.length - 1 ? 0 : (1 - smooth((elapsed - cue.at) / 1050)) * blend;
  const time = elapsed / 1000;
  const center = { x: mix(feet.x, head.x, 0.56), y: mix(feet.y, head.y, 0.56) };
  const radius = Math.min(Math.min(width, height) * 0.21, Math.max(height * 0.086, Math.hypot(head.x - feet.x, head.y - feet.y) * 0.45));

  const wash = ctx.createRadialGradient(center.x, center.y, radius * 0.38, center.x, center.y, Math.max(width, height) * 0.66);
  wash.addColorStop(0, color([25, 12, 45], 0));
  wash.addColorStop(0.54, color([19, 9, 40], 0.47 * strength));
  wash.addColorStop(1, color([10, 4, 28], 0.79 * strength));
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  const reach = radius * (0.94 + 0.27 * Math.sin(time * 1.7));
  for (let i = 0; i < 4; i++) {
    const x = width * (0.09 + i * 0.275 + Math.sin(time * 1.35 + i * 1.75) * 0.09);
    const y = i % 2 === 0 ? height * 0.025 : -height * 0.12;
    const target = { x: feet.x + Math.sin(time * 2 + i * 1.5) * radius * 0.51, y: feet.y + radius * 0.18 };
    const rgb = palette[i % palette.length];
    spotlight(ctx, x, y, target, reach * (i % 2 ? 0.69 : 1), rgb, strength * (0.45 + beat * 0.34));
    halo(ctx, x, y, height * 0.15, rgb, strength * 0.51);
  }
  halo(ctx, center.x, center.y, radius * 2.65, key, strength * (0.24 + beat * 0.25));
  halo(ctx, center.x, head.y, radius * 1.29, rim, strength * 0.25);
  ctx.save();
  ctx.translate(feet.x, feet.y);
  ctx.scale(1, 0.34);
  halo(ctx, 0, 0, radius * 2.3, fill, strength * (0.49 + beat * 0.23));
  for (let i = 0; i < 3; i++) {
    const pulse = (time * 0.73 + i / 3) % 1;
    ctx.beginPath();
    ctx.arc(0, 0, radius * (0.73 + pulse * 1.35), 0, TAU);
    ctx.strokeStyle = color(i === 1 ? key : rim, strength * (1 - pulse) * 0.9);
    ctx.lineWidth = 2 + (1 - pulse) * 4;
    ctx.stroke();
  }
  ctx.restore();
  ribbon(ctx, center.x, center.y, radius, key, strength, time, 0);
  ribbon(ctx, center.x, center.y, radius, fill, strength, time, 1);
  starField(ctx, width, height, center, radius, time, palette, strength, beat);
  ctx.restore();
}
