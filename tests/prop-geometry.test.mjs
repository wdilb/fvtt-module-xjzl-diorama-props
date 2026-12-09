import assert from "node:assert/strict";
import test from "node:test";
import { BUILTIN_PRESETS } from "../scripts/props/prop-browser.mjs";
import { buildPropContactShadow, buildPropGeometry, fitPlacementToModel } from "../scripts/props/prop-geometry.mjs";
import { DEFAULT_APPEARANCE, isHouseShape, normalizeAppearance } from "../scripts/props/props-data.mjs";

function assertValidMesh(mesh) {
  assert.ok(mesh.length > 0);
  assert.equal(mesh.length % 11, 0);
  const surfaces = new Set();
  for (let offset = 0; offset < mesh.length; offset += 11) {
    for (let index = 0; index < 11; index++) assert.ok(Number.isFinite(mesh[offset + index]));
    assert.ok(mesh[offset + 7] >= 0 && mesh[offset + 7] <= 1);
    assert.ok(mesh[offset + 8] >= 0 && mesh[offset + 8] <= 1);
    surfaces.add(mesh[offset + 9]);
  }
  assert.ok(surfaces.has(0));
  assert.ok(surfaces.has(1));
}

function makePlacement(shape, { width = 1, depth = 1, height = 1 } = {}) {
  return {
    x: 4,
    z: 3,
    width,
    depth,
    rotation: 23,
    height,
    baseY: 0.5,
    alpha: 1,
    appearance: normalizeAppearance({
      ...DEFAULT_APPEARANCE,
      shape,
      modelAspectRatio: shape === "stone-coffin" ? 2.4 : 1,
      footprintScale: ({
        "stone-coffin": 1.8,
        "sealed-jar": 0.72,
        "wooden-square-table": 0.92,
        "wooden-stool": 0.92,
        "bamboo-planter": 0.9,
        "stone-well": 0.92,
        "wooden-training-dummy": 0.9
      })[shape] ?? 1,
      topColor: "#8b573d",
      sideColor: "#573627"
    })
  };
}

function meshBounds(mesh) {
  const x = [], y = [], z = [];
  for (let offset = 0; offset < mesh.length; offset += 11) {
    x.push(mesh[offset]);
    y.push(mesh[offset + 1]);
    z.push(mesh[offset + 2]);
  }
  return {
    width: Math.max(...x) - Math.min(...x),
    height: Math.max(...y) - Math.min(...y),
    depth: Math.max(...z) - Math.min(...z)
  };
}

test("封泥酒坛旋转体输出有效顶侧网格与连续范围 UV", () => {
  const jar = { ...makePlacement("sealed-jar", { height: 0.81 }), rotation: 0 };
  assertValidMesh(buildPropGeometry(jar));
  assert.ok(Math.abs(meshBounds(buildPropGeometry(jar)).width - 0.72) < 1e-5);
  assert.equal(jar.height, 0.81);
  assert.equal(normalizeAppearance({ shape: "sealed-jar" }).shape, "sealed-jar");
  assert.equal(normalizeAppearance({ shape: "sealed-jar" }).footprintScale, 0.72);
});

test("雕花石棺输出有效棺形网格，能适配长方占地", () => {
  assertValidMesh(buildPropGeometry(makePlacement("stone-coffin", { width: 2, depth: 1, height: 0.27 })));
  assert.equal(normalizeAppearance({ shape: "stone-coffin" }).shape, "stone-coffin");
  assert.equal(normalizeAppearance({ shape: "stone-coffin" }).modelAspectRatio, 2.4);
  assert.equal(normalizeAppearance({ shape: "stone-coffin" }).footprintScale, 1.8);
});

test("不同 Tile 占地按模型宽深比例适配，石棺单格预览不压成方块", () => {
  const coffin = { ...makePlacement("stone-coffin", { width: 1, depth: 1, height: 0.27 }), rotation: 0 };
  const fittedCoffin = fitPlacementToModel(coffin);
  assert.ok(Math.abs(fittedCoffin.width / fittedCoffin.depth - 2.4) < 1e-9);
  assert.equal(fittedCoffin.height, 0.27);
  const coffinBounds = meshBounds(buildPropGeometry(coffin));
  assert.ok(Math.abs(coffinBounds.width / coffinBounds.depth - 2.4) < 1e-5);
  assert.ok(Math.abs(coffinBounds.height - 0.27) < 1e-5);

  const defaultCoffin = fitPlacementToModel({ ...coffin, width: 2, depth: 1 });
  assert.ok(Math.abs(defaultCoffin.width - 3.6) < 1e-9);
  assert.ok(Math.abs(defaultCoffin.depth - 1.5) < 1e-9);

  const crate = fitPlacementToModel(makePlacement("beveled-box", { width: 2, depth: 1 }));
  assert.equal(crate.width, crate.depth);
  const stretchedCoffin = fitPlacementToModel(makePlacement("stone-coffin", { width: 3, depth: 1 }));
  assert.ok(Math.abs(stretchedCoffin.width / stretchedCoffin.depth - 2.4) < 1e-9);
});

test("第二批五种几何有真实高度、可映射顶侧材质，盆栽叶面使用独立颜色层", () => {
  const cases = [
    ["wooden-square-table", { width: 2, depth: 2, height: 0.78 }],
    ["wooden-stool", { width: 1, depth: 1, height: 0.48 }],
    ["bamboo-planter", { width: 1, depth: 1, height: 0.88 }],
    ["stone-well", { width: 2, depth: 2, height: 0.56 }],
    ["wooden-training-dummy", { width: 1, depth: 1, height: 1.15 }]
  ];
  for (const [shape, dimensions] of cases) {
    const placement = makePlacement(shape, dimensions);
    const mesh = buildPropGeometry(placement);
    assertValidMesh(mesh);
    const bounds = meshBounds(mesh);
    const heightTolerance = shape === "bamboo-planter" ? 0.025 : 1e-5;
    assert.ok(Math.abs(bounds.height - dimensions.height) < heightTolerance, `${shape} height`);
    assert.ok(bounds.width > 0.2 && bounds.depth > 0.2, `${shape} footprint`);
    assert.ok(Math.min(...Array.from({ length: mesh.length / 11 }, (_, index) => mesh[index * 11 + 1])) >= placement.baseY - 1e-6);
    assert.ok(buildPropContactShadow(placement, placement.baseY).length > 0);
  }
  const planterMesh = buildPropGeometry(makePlacement("bamboo-planter", { height: 0.88 }));
  const surfaces = new Set(Array.from({ length: planterMesh.length / 11 }, (_, index) => planterMesh[index * 11 + 9]));
  assert.deepEqual(surfaces, new Set([0, 1, 2]));
  const stool = fitPlacementToModel(makePlacement("wooden-stool", { width: 1, depth: 1, height: 0.48 }));
  assert.ok(Math.abs(stool.width / stool.depth - 1) < 1e-9);
  assert.ok(stool.width > 0.9 && stool.depth > 0.9);
});

test("盆栽花瓣使用独立颜色且留在预设高度内", () => {
  const planter = makePlacement("bamboo-planter", { height: 0.88 });
  const planterMesh = buildPropGeometry(planter);
  const flowerVertices = planterMesh.filter((red, i) => i % 11 === 3
    && planterMesh[i + 6] === 2 && red > 0.85 && planterMesh[i + 2] > 0.5);
  assert.ok(flowerVertices.length > 60);
  assert.ok(meshBounds(planterMesh).height <= planter.height + 0.025);
});

test("长家具保持预设宽深比，新增盆栽和石灯笼输出实体及预期颜色层", () => {
  const additions = new Set(["wooden-long-table", "wooden-long-bench", "grass-planter", "flower-planter", "stone-lantern"]);
  for (const { id, footprint, appearance } of BUILTIN_PRESETS.filter((preset) => additions.has(preset.id))) {
    const placement = {
      ...makePlacement(appearance.shape, { ...footprint, height: appearance.height }),
      appearance,
      rotation: 0
    };
    const mesh = buildPropGeometry(placement);
    assertValidMesh(mesh);
    const bounds = meshBounds(mesh);
    assert.ok(bounds.height > appearance.height * 0.82 && bounds.height <= appearance.height + 1e-5, id);
    if (id.startsWith("wooden-")) {
      assert.ok(bounds.width / bounds.depth >= appearance.modelAspectRatio - 1e-5, id);
    } else {
      assert.ok(mesh.length < 1000 * 33, id);
      const warmDetailFloor = placement.baseY + appearance.height * (id === "stone-lantern" ? 0.54 : 0.76);
      const hasWarmDetail = mesh.some((red, i) => i % 11 === 3 && mesh[i + 6] === 2
        && mesh[i - 2] > warmDetailFloor && red > 0.78 && mesh[i + 2] > 0.33 && mesh[i + 2] < 0.65);
      assert.equal(hasWarmDetail, id !== "grass-planter", id);
    }
  }
});

test("山松固定树干和主枝，冠面由固定内缘渐变到可摆动外缘", () => {
  const mesh = buildPropGeometry(makePlacement("mountain-pine", { height: 2.25 }));
  const surface = mesh.filter((_, i) => i % 11 === 9);
  assert.ok(mesh.every(Number.isFinite));
  assert.ok(surface.includes(1));
  assert.ok(surface.includes(3));
  assert.ok(surface.some((value) => value > 3.5 && value <= 4));
  assert.ok(surface.every((value) => value === 1 || (value >= 3 && value <= 4)));
  assert.ok(mesh.length / 33 < 2000, "透明枝叶应保持在单树三角面预算内");
});

test("房屋网格包含四面墙、屋檐和坡屋顶，旋转跟随图块并保持低面数", () => {
  for (const { footprint, appearance } of BUILTIN_PRESETS.filter(({ appearance }) => isHouseShape(appearance.shape))) {
    const placement = { ...makePlacement(appearance.shape, { ...footprint, height: appearance.height }),
      appearance, rotation: 0 };
    const mesh = buildPropGeometry(placement);
    assert.ok(mesh.length / 33 <= 60);
    assert.ok(mesh.every(Number.isFinite));
    assert.deepEqual(new Set(mesh.filter((_, i) => i % 11 === 9)), new Set([1, 2, 5]));
    const atlasCells = Array.from({ length: 4 }, (_, i) => {
      const offset = i * 66;
      return [mesh[offset + 7] > 0.5, mesh[offset + 8] > 0.5];
    });
    assert.deepEqual(atlasCells, [[true, true], [true, false], [false, true], [false, false]]);
    const bounds = meshBounds(mesh), rotated = meshBounds(buildPropGeometry({ ...placement, rotation: 90 }));
    assert.ok(Math.abs(bounds.height - appearance.height) < 1e-5);
    assert.ok(bounds.width <= footprint.width && bounds.depth <= footprint.depth);
    assert.ok(Math.abs(bounds.width - rotated.depth) < 1e-5);
    assert.ok(Math.abs(bounds.depth - rotated.width) < 1e-5);
    assert.ok(buildPropContactShadow(placement, placement.baseY).length > 0);
  }
});

test("原三款房屋缩小默认选区后仍沿用各自宽深比，高度与宽度同步缩小", () => {
  for (const [id, oldWidth, oldDepth, oldHeight] of [
    ["plaster-house", 4, 3, 1.9], ["timber-house", 5, 3, 2.05], ["thatched-house", 3, 2, 1.3]
  ]) {
    const { appearance, footprint } = BUILTIN_PRESETS.find((preset) => preset.id === id);
    const fitted = fitPlacementToModel({ ...footprint, appearance });
    assert.equal(appearance.modelAspectRatio, oldWidth / oldDepth);
    assert.ok(fitted.width < oldWidth && fitted.depth < oldDepth);
    assert.ok(Math.abs(fitted.width / oldWidth - fitted.depth / oldDepth) < 1e-9);
    assert.ok(Math.abs(appearance.height - oldHeight * fitted.width / oldWidth) <= 0.025);
  }
});

test("巨石底缘延伸到低侧地形，主岩脊不随单点高差变形", () => {
  const placement = makePlacement("mountain-boulder", { width: 2, height: 0.96 });
  const flat = buildPropGeometry(placement);
  const slope = buildPropGeometry({ ...placement, terrainOffsets: [-0.32, 0.4] });
  const summit = (mesh) => mesh.filter((_, i) => mesh[i - (i % 11) + 9] === 5);
  assert.ok(slope.every(Number.isFinite));
  assert.notDeepEqual(slope, flat);
  assert.deepEqual(summit(slope), summit(flat));
  assert.ok(meshBounds(slope).height > meshBounds(flat).height + 0.3);
});

test("樱花用独立的花瓣顶点，垂柳的摆幅从枝梢挂点向末梢增加", () => {
  for (const shape of ["cherry-blossom-tree", "weeping-willow"]) {
    const tree = makePlacement(shape, { width: 2, depth: 2, height: 2.4 });
    const mesh = buildPropGeometry(tree);
    assert.ok(mesh.every(Number.isFinite));
    const surface = mesh.filter((_, i) => i % 11 === 9);
    assert.ok(surface.includes(1));
    if (shape === "cherry-blossom-tree") {
      assert.ok(surface.includes(6));
      assert.ok(mesh.length / 33 < 2000, "含花瓣的单树应保持在三角面预算内");
      assert.equal(new Set(mesh.filter((_, i) => i % 11 === 10 && mesh[i - 1] > 8.5)).size, 7);
    } else {
      assert.ok(surface.includes(7));
      assert.ok(surface.includes(8));
      assert.ok(surface.every((value) => value === 1 || (value >= 7 && value <= 8)));
    }
  }
});
