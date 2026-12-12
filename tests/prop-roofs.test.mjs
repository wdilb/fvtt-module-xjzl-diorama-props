import assert from "node:assert/strict";
import test from "node:test";
import { DARK, WOOD, roof } from "../tools/glb/scene-prop-meshes.mjs";

/** 用水平投影的重心坐标检查实际三角面，不依赖单面预览的背面剔除。 */
function covers([a, b, c], [x, y, z]) {
  const bx = b[0] - a[0], bz = b[2] - a[2];
  const cx = c[0] - a[0], cz = c[2] - a[2];
  const det = bx * cz - bz * cx;
  if (Math.abs(det) < 1e-10) return false;
  const u = ((x - a[0]) * cz - (z - a[2]) * cx) / det;
  const v = ((z - a[2]) * bx - (x - a[0]) * bz) / det;
  return u >= 0 && v >= 0 && u + v <= 1 && a[1] * (1 - u - v) + b[1] * u + c[1] * v > y;
}

test("整坡、翘角与半坡的木衬板均位于瓦面之下", () => {
  for (const dimensions of [
    [2.2, 1.48, 0.876, 1.15, 0.32],
    [2.61, 1.113, 0.623, 1.76, 0.389],
    [2.53, 1.68, 1.01, 0.64, 0.228, 0.543]
  ]) {
    const tiles = [], panels = [];
    const mesh = {
      tube() {}, // 瓦垄与屋脊不应参与遮挡判断。
      triangle(material, points) {
        if (material === DARK) tiles.push(points);
        if (material === WOOD) panels.push(points);
      },
      quad(material, a, b, c, d) {
        this.triangle(material, [a, b, c]);
        this.triangle(material, [a, c, d]);
      }
    };
    roof(mesh, 0, 0, 0, ...dimensions);
    assert.ok(panels.length > 0);
    for (const [a, b, c] of panels) {
      const center = a.map((value, i) => (value + b[i] + c[i]) / 3);
      assert.ok(tiles.some(face => covers(face, center)), `木衬板穿出瓦面 ${center}`);
    }
  }
});
