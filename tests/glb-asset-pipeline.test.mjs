import assert from "node:assert/strict";
import test from "node:test";
import { encodeGlbAsset } from "../tools/glb/glb-asset-pipeline.mjs";

function readJson(glb) {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const length = view.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length)));
}

test("GLB 内存贴图只按显式 imageKey 复用，不按同名文件误合并", async () => {
  const make = (imageBytes, imageName, imageKey) => ({ imageBytes, imageName, ...(imageKey ? { imageKey } : {}) });
  const first = new Uint8Array([1, 2, 3]);
  const second = new Uint8Array([4, 5, 6]);
  const encode = (materials) => encodeGlbAsset({
    assetName: "纹理键回归", generator: "test", materials, primitives: []
  });

  const sameName = readJson(await encode([make(first, "surface.png"), make(second, "surface.png")]));
  assert.equal(sameName.images.length, 2);
  assert.deepEqual(sameName.materials.map(({ pbrMetallicRoughness }) => pbrMetallicRoughness.baseColorTexture.index), [0, 1]);

  const explicitKey = readJson(await encode([make(first, "first.png", "shared"), make(second, "second.png", "shared")]));
  assert.equal(explicitKey.images.length, 1);
  assert.deepEqual(explicitKey.materials.map(({ pbrMetallicRoughness }) => pbrMetallicRoughness.baseColorTexture.index), [0, 0]);
});
