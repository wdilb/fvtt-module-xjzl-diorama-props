import { colorToRgb, IRONBOUND_CRATE_SIDE_TEXTURE } from "./props-data.mjs";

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
 * 生成倒角箱体的三角形顶点，附带 UV、顶侧材质编号与侧面明暗系数。
 * `width/depth` 使用格宽单位；`height/baseY` 使用同一 Rutz 渲染空间单位。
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
  const usesIronBands = appearance.sideTexture === IRONBOUND_CRATE_SIDE_TEXTURE;
  const materialBands = [0, 0.09, 0.91, 1];
  const out = [];

  const vertex = (point, y, color, uv, surface, shadeFactor = 1) => {
    const x = placement.x + point[0] * cos - point[1] * sin;
    const z = placement.z + point[0] * sin + point[1] * cos;
    out.push(x, y, z, color[0], color[1], color[2], placement.alpha, uv[0], uv[1], surface, shadeFactor);
  };
  const triangle = (a, ay, b, by, c, cy, color, uvA, uvB, uvC, surface, shadeFactor = 1) => {
    vertex(a, ay, color, uvA, surface, shadeFactor);
    vertex(b, by, color, uvB, surface, shadeFactor);
    vertex(c, cy, color, uvC, surface, shadeFactor);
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
      // 内置图沿竖直箱面连续映射，削角只取铁边区域，避免在铁护角重复木板和铆钉。
      const v0 = usesIronBands ? materialBands[band] : 0;
      const v1 = usesIronBands ? materialBands[band + 1] : 1;
      const corner = usesIronBands && i % 2 === 1;
      const u0 = corner ? 0.014 : 0, u1 = corner ? 0.05 : 1;
      const uv00 = [u0, v0], uv10 = [u1, v0], uv11 = [u1, v1], uv01 = [u0, v1];
      triangle(lower[i], ys[band], lower[next], ys[band], upper[next], ys[band + 1], color, uv00, uv10, uv11, 1, bandShade);
      triangle(lower[i], ys[band], upper[next], ys[band + 1], upper[i], ys[band + 1], color, uv00, uv11, uv01, 1, bandShade);
    }
  }

  // 分片顶面在斜视与俯视中都保留完整轮廓。
  const center = [0, 0];
  const topUv = (point) => [point[0] / (halfWidth * 2) + 0.5, point[1] / (halfDepth * 2) + 0.5];
  for (let i = 0; i < 8; i++) {
    const next = (i + 1) % 8;
    triangle(center, ys[3], top[i], ys[3], top[next], ys[3], topColor,
      topUv(center), topUv(top[i]), topUv(top[next]), 0);
  }

  return new Float32Array(out);
}
