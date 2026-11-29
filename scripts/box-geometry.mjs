import { colorToRgb } from "./props-data.mjs";

function ring(halfWidth, halfDepth, cut) {
  const c = Math.min(cut, halfWidth * 0.48, halfDepth * 0.48);
  return [
    [-halfWidth + c, -halfDepth], [halfWidth - c, -halfDepth],
    [halfWidth, -halfDepth + c], [halfWidth, halfDepth - c],
    [halfWidth - c, halfDepth], [-halfWidth + c, halfDepth],
    [-halfWidth, halfDepth - c], [-halfWidth, -halfDepth + c]
  ];
}

function shade(rgb, factor) {
  return rgb.map((channel) => Math.min(1, Math.max(0, channel * factor)));
}

/**
 * 生成阶段一倒角木箱的三角形顶点。每个顶点包含地图空间位置、材质颜色和 Tile alpha。
 * `height` 与 `baseY` 使用 Rutz 的高度单位，`width/depth` 使用场景格。
 */
export function buildBeveledBox(placement) {
  const { appearance } = placement;
  const halfWidth = placement.width / 2;
  const halfDepth = placement.depth / 2;
  if (!(halfWidth > 0 && halfDepth > 0 && placement.height > 0)) return new Float32Array();

  const bevel = Math.min(halfWidth, halfDepth, placement.height) * appearance.bevel;
  const verticalBevel = Math.min(bevel, placement.height * 0.2);
  const bottom = ring(halfWidth - bevel, halfDepth - bevel, bevel * 0.55);
  const body = ring(halfWidth, halfDepth, bevel);
  const top = ring(halfWidth - bevel, halfDepth - bevel, bevel * 0.55);
  const ys = [placement.baseY, placement.baseY + verticalBevel, placement.baseY + placement.height - verticalBevel, placement.baseY + placement.height];
  const rings = [bottom, body, body, top];
  const rotation = placement.rotation * Math.PI / 180;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const topColor = colorToRgb(appearance.topColor);
  const sideColor = colorToRgb(appearance.sideColor);
  const out = [];

  const vertex = (point, y, color) => {
    const x = placement.x + point[0] * cos - point[1] * sin;
    const z = placement.z + point[0] * sin + point[1] * cos;
    out.push(x, y, z, color[0], color[1], color[2], placement.alpha);
  };
  const triangle = (a, ay, b, by, c, cy, color) => {
    vertex(a, ay, color); vertex(b, by, color); vertex(c, cy, color);
  };

  // 四圈轮廓形成底部倒角、箱身与顶部收边。
  for (let band = 0; band < rings.length - 1; band++) {
    const lower = rings[band], upper = rings[band + 1];
    for (let i = 0; i < 8; i++) {
      const next = (i + 1) % 8;
      const midpointX = (lower[i][0] + lower[next][0]) / 2;
      const midpointZ = (lower[i][1] + lower[next][1]) / 2;
      const directionShade = 0.82 + 0.16 * Math.max(0, -midpointX / Math.max(halfWidth, 1e-4) * 0.45 - midpointZ / Math.max(halfDepth, 1e-4) * 0.55);
      const bandShade = band === 0 ? 0.78 : band === 2 ? 1.12 : directionShade;
      const color = shade(sideColor, bandShade);
      triangle(lower[i], ys[band], lower[next], ys[band], upper[next], ys[band + 1], color);
      triangle(lower[i], ys[band], upper[next], ys[band + 1], upper[i], ys[band + 1], color);
    }
  }

  // 分片顶面在斜视与俯视中都保留完整轮廓。
  const center = [0, 0];
  for (let i = 0; i < 8; i++) triangle(center, ys[3], top[i], ys[3], top[(i + 1) % 8], ys[3], topColor);

  return new Float32Array(out);
}
