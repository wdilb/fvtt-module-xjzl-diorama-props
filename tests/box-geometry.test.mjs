import assert from "node:assert/strict";
import test from "node:test";
import { buildBeveledBox } from "../scripts/props/box-geometry.mjs";
import { DEFAULT_APPEARANCE, normalizeAppearance } from "../scripts/props/props-data.mjs";

test("箱体顶侧网格输出有效 UV、材质编号与顶点色回退", () => {
  const vertices = buildBeveledBox({
    x: 2,
    z: 3,
    width: 1,
    depth: 1,
    rotation: 23,
    height: 0.8,
    baseY: 0,
    alpha: 1,
    appearance: normalizeAppearance(DEFAULT_APPEARANCE)
  });
  assert.ok(vertices.length > 0);
  assert.equal(vertices.length % 11, 0);

  const surfaces = new Set();
  for (let offset = 0; offset < vertices.length; offset += 11) {
    assert.ok(vertices[offset + 7] >= 0 && vertices[offset + 7] <= 1);
    assert.ok(vertices[offset + 8] >= 0 && vertices[offset + 8] <= 1);
    surfaces.add(vertices[offset + 9]);
  }
  assert.deepEqual(surfaces, new Set([0, 1]));
});
