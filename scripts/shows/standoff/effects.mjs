import { STANDOFF_COUNTER_AT, STANDOFF_CUT_AT, STANDOFF_ENTER_AT, STANDOFF_FINAL_AT, STANDOFF_RETURN_AT } from "./show.mjs";

const TAU = Math.PI * 2;
const clamp01 = (value) => Math.min(1, Math.max(0, value));
const wrap = (value) => value - Math.floor(value);
const GRAIN_SIZE = 192;
const SVG_NS = "http://www.w3.org/2000/svg";
let gradeCount = 0;

function filmCss(gradeId) {
  return `
  .xjzl-standoff[data-xjzl-grade="${gradeId}"]:not(.xjzl-standoff-return) > .rdio-canvas {
    filter: saturate(0.38) contrast(1.12) !important;
    filter: url(#${gradeId}) !important;
  }
  .xjzl-standoff:not(.xjzl-standoff-return) .rdio-weather-tint {
    visibility: hidden !important;
  }
  .xjzl-standoff .rd-letterbox.top,
  .xjzl-standoff .rd-letterbox.bot {
    background: #030303;
    border-color: transparent;
  }
  .xjzl-standoff-particles {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .xjzl-standoff:not(.xjzl-standoff-return) .xjzl-standoff-particles {
    background: radial-gradient(ellipse at var(--xjzl-standoff-light-x, 38%) 42%, transparent 27%, rgba(9, 13, 18, 0.2) 69%, rgba(6, 8, 12, 0.52) 100%);
  }
  .xjzl-standoff-reverse .xjzl-standoff-particles {
    --xjzl-standoff-light-x: 62%;
  }
`;
}

/** 先压低原画饱和度，再用三条色调曲线保留冷影和暖色高光。 */
function createColorGrade(id) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.style.position = "absolute";
  const filter = document.createElementNS(SVG_NS, "filter");
  filter.setAttribute("id", id);
  filter.setAttribute("color-interpolation-filters", "sRGB");
  const saturation = document.createElementNS(SVG_NS, "feColorMatrix");
  saturation.setAttribute("type", "saturate");
  saturation.setAttribute("values", "0.38");
  const curves = document.createElementNS(SVG_NS, "feComponentTransfer");
  for (const [channel, values] of [
    ["R", "0.014 0.142 0.343 0.592 0.843 1"],
    ["G", "0.024 0.162 0.363 0.601 0.811 0.973"],
    ["B", "0.037 0.191 0.392 0.597 0.763 0.918"]
  ]) {
    const curve = document.createElementNS(SVG_NS, `feFunc${channel}`);
    curve.setAttribute("type", "table");
    curve.setAttribute("tableValues", values);
    curves.appendChild(curve);
  }
  filter.append(saturation, curves);
  svg.appendChild(filter);
  return svg;
}

function makeParticles() {
  let seed = 23975;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  return Array.from({ length: 46 }, (_, index) => ({
    x: random(), y: 0.14 + random() ** 0.63 * 0.72,
    speed: 0.028 + random() * 0.095, phase: random() * TAU,
    size: 0.55 + random() ** 2 * 1.25,
    alpha: 0.12 + random() * 0.35, flake: index >= 39
  }));
}

const particles = makeParticles();

/** 构造可重复平铺的单色胶片颗粒，复用纹理以避免每帧处理整幅像素。 */
function createFilmGrain(context) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = GRAIN_SIZE;
  const texture = tile.getContext("2d");
  if (!texture) return null;
  const image = texture.createImageData(GRAIN_SIZE, GRAIN_SIZE);
  let seed = 40907;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const value = seed >>> 31 ? 255 : 0;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
    image.data[i + 3] = 8 + ((seed >>> 22) & 63);
  }
  texture.putImageData(image, 0, 0);
  return context.createPattern(tile, "repeat");
}

/** 绘制随时间缓慢漂移的尘点与少量碎屑，保持正反打之间的运动连贯。 */
export function drawStandoffEffects(context, width, height, elapsed, reducedMotion, grain = null) {
  const t = elapsed / 1000;
  const swell = clamp01((elapsed - STANDOFF_CUT_AT) / (STANDOFF_FINAL_AT - STANDOFF_CUT_AT));
  const fade = clamp01(elapsed / 240) * clamp01((STANDOFF_RETURN_AT + 360 - elapsed) / 440);
  const sizeUnit = Math.max(0.8, Math.min(width, height) / 620);
  context.clearRect(0, 0, width, height);
  if (grain && elapsed < STANDOFF_RETURN_AT + 120) {
    const frame = reducedMotion ? 0 : Math.floor(elapsed * 0.024);
    const x = (frame * 73) % GRAIN_SIZE;
    const y = (frame * 47) % GRAIN_SIZE;
    context.save();
    context.translate(x, y);
    context.globalAlpha = 0.34;
    context.fillStyle = grain;
    context.fillRect(-x, -y, width, height);
    context.restore();
  }

  for (const particle of particles) {
    if (reducedMotion && particle.flake) continue;
    const speed = reducedMotion ? 0 : particle.speed;
    const wind = reducedMotion ? 0 : swell * swell * speed * 1.7;
    const phase = particle.phase + (reducedMotion ? 0 : t * (1.5 + speed * 9));
    const x = (wrap(particle.x + t * speed + wind) * 1.16 - 0.08) * width;
    const y = particle.y * height + Math.sin(phase) * height * (particle.flake ? 0.032 : 0.011);
    const size = sizeUnit * particle.size;
    if (particle.flake) {
      const length = size * 2.7;
      context.globalAlpha = fade * particle.alpha * 0.7;
      context.fillStyle = Math.cos(phase) > 0 ? "#cbb38a" : "#423b33";
      context.save();
      context.translate(x, y);
      context.rotate(phase);
      context.beginPath();
      context.moveTo(-length, 0);
      context.quadraticCurveTo(0, -size * 1.2, length, 0);
      context.quadraticCurveTo(0, size * Math.sin(phase), -length, 0);
      context.fill();
      context.restore();
    } else {
      context.globalAlpha = fade * particle.alpha * (0.77 + 0.23 * Math.sin(phase));
      context.fillStyle = "#c3bbaa";
      context.beginPath();
      context.ellipse(x, y, size, size * 0.72, -0.18, 0, TAU);
      context.fill();
    }
  }

  // 只在接管和归还战术镜头时短暂压暗，正反打的硬切保留原亮度。
  const enter = 0.7 * clamp01(1 - Math.abs(elapsed - STANDOFF_ENTER_AT) / 210);
  const exit = 0.74 * clamp01(1 - Math.abs(elapsed - STANDOFF_RETURN_AT) / 380);
  context.globalAlpha = Math.max(enter, exit);
  context.fillStyle = "#080808";
  context.fillRect(0, 0, width, height);
  context.globalAlpha = 1;
}

/** 在 Director 黑边下挂载胶片效果，结束、中止或切换视图时撤除。 */
export function createStandoffEffects(view) {
  const root = view.root;
  let stylesheet;
  let grade;
  let overlay;
  let context;
  let grain;
  const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

  return (elapsed) => {
    root.classList.toggle("xjzl-standoff", elapsed !== null);
    root.classList.toggle("xjzl-standoff-return", elapsed !== null && elapsed >= STANDOFF_RETURN_AT + 120);
    root.classList.toggle("xjzl-standoff-reverse", elapsed !== null
      && ((elapsed >= STANDOFF_CUT_AT && elapsed < STANDOFF_COUNTER_AT) || elapsed >= STANDOFF_FINAL_AT));
    if (elapsed === null) {
      stylesheet?.remove();
      grade?.remove();
      overlay?.remove();
      if (stylesheet) root.removeAttribute("data-xjzl-grade");
      stylesheet = grade = overlay = context = grain = null;
      return;
    }
    if (!stylesheet) {
      // Rutz 将天气滤镜写入画布行内样式。演出期间覆盖显示层，退场后仍由 Rutz 管理。
      const id = `xjzl-standoff-grade-${++gradeCount}`;
      grade = createColorGrade(id);
      root.setAttribute("data-xjzl-grade", id);
      stylesheet = document.createElement("style");
      stylesheet.textContent = filmCss(id);
      root.append(grade, stylesheet);
    }
    if (!overlay) {
      const stage = root.querySelector(":scope > .rd-stage");
      if (!stage) return;
      overlay = document.createElement("canvas");
      overlay.className = "xjzl-standoff-particles";
      overlay.setAttribute("aria-hidden", "true");
      stage.prepend(overlay);
      context = overlay.getContext("2d");
      grain = context && createFilmGrain(context);
    }
    const { clientWidth: width, clientHeight: height } = view.renderer.canvas;
    if (!context || !width || !height) return;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 1.5);
    const bufferWidth = Math.ceil(width * dpr);
    const bufferHeight = Math.ceil(height * dpr);
    if (overlay.width !== bufferWidth || overlay.height !== bufferHeight) {
      overlay.width = bufferWidth;
      overlay.height = bufferHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawStandoffEffects(context, width, height, elapsed, reducedMotion, grain);
  };
}
