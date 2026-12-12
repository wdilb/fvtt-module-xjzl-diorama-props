const SIZE = 512;

/** 沿采样方向绘制正交深度，统一在像素中心比较，薄片两侧都参与遮蔽。 */
function raster(depth, points, indices) {
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k] * 3,
      b = indices[k + 1] * 3,
      c = indices[k + 2] * 3;
    const x = points[a],
      y = points[a + 1],
      z = points[a + 2];
    const bx = points[b] - x,
      by = points[b + 1] - y,
      cx = points[c] - x,
      cy = points[c + 1] - y;
    const det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-6) continue;
    const left = Math.ceil(x + Math.min(0, bx, cx)),
      right = x + Math.max(0, bx, cx);
    const top = Math.ceil(y + Math.min(0, by, cy)),
      bottom = y + Math.max(0, by, cy);
    for (let j = top; j <= bottom; j++)
      for (let i = left; i <= right; i++) {
        const u = ((i - x) * cy - (j - y) * cx) / det,
          v = ((j - y) * bx - (i - x) * by) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const at = j * SIZE + i;
        depth[at] = Math.max(depth[at], z + u * (points[b + 2] - z) + v * (points[c + 2] - z));
      }
  }
}

/** 只在导出时按球面均匀采样，把漫反射遮蔽写入 glTF 线性顶点色。 */
export function bakeOcclusion(parts, diagonal) {
  const depth = new Float32Array(SIZE * SIZE),
    scale = (SIZE - 4) / diagonal;
  const center =
    Math.max(
      ...parts.map(({ positions }) => {
        let top = 0;
        for (let i = 1; i < positions.length; i += 3) top = Math.max(top, positions[i]);
        return top;
      })
    ) / 2;
  const meshes = parts.map((part) => ({
    part,
    points: new Float32Array(part.positions.length),
    blocked: new Float32Array(part.positions.length / 3),
    total: new Float32Array(part.positions.length / 3)
  }));
  const samples = 40;
  for (let k = 0; k < samples; k++) {
    const h = (2 * k + 1) / samples - 1,
      r = Math.sqrt(1 - h * h),
      angle = k * Math.PI * (3 - Math.sqrt(5));
    const c = Math.cos(angle),
      s = Math.sin(angle);
    depth.fill(-Infinity);
    for (const {
      part: { positions: p, indices },
      points
    } of meshes) {
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i],
          y = p[i + 1] - center,
          z = p[i + 2],
          along = c * x + s * z;
        points[i] = SIZE / 2 + scale * (c * z - s * x);
        points[i + 1] = SIZE / 2 + scale * (r * y - h * along);
        points[i + 2] = scale * (r * along + h * y);
      }
      raster(depth, points, indices);
    }
    for (const {
      part: { normals: n },
      points,
      blocked,
      total
    } of meshes) {
      for (let i = 0; i < n.length; i += 3) {
        const weight = r * (n[i] * c + n[i + 2] * s) + h * n[i + 1];
        if (weight <= 0) continue;
        const at = Math.round(points[i]) + SIZE * Math.round(points[i + 1]);
        total[i / 3] += weight;
        // 掠射角加大偏移，避免斜面把自身判为遮挡物。
        if ((depth[at] - points[i + 2]) * weight > 1.3) blocked[i / 3] += weight;
      }
    }
  }
  for (const { part, blocked, total } of meshes) {
    part.colors = new Float32Array(part.positions.length);
    for (let i = 0; i < blocked.length; i++) {
      const value = (1 - (0.47 * blocked[i]) / total[i]) ** 2.2;
      part.colors.fill(value, i * 3, i * 3 + 3);
    }
  }
}
