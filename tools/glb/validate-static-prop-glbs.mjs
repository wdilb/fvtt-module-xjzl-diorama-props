import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MODULE_ID } from "../../scripts/props/props-data.mjs";
import { BUILTIN_GROUPS, BUILTIN_PRESETS } from "../../scripts/props/prop-browser.mjs";
import { parseWithRutzGlb, verifyGlbSurface } from "./rutz-glb-validation.mjs";

const assetUrl = (path) => new URL(path.replace(`modules/${MODULE_ID}/`, "../../"), import.meta.url);
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// 材质名是 Rutz 保存调色的键，独立锁定名称和面板顺序，避免重建后丢失已保存的配色。
const scenery = [
  ["waterwheel", "transport", "木架 轮辐 水斗 轮轴 石座", 2000],
  ["camphor", "trees", "古木 青叶", 3800],
  ["meadow-grass", "planters", "草叶", 1300],
  ["foxtail", "planters", "草叶 花穗", 1900],
  ["fern", "planters", "草叶", 2200],
  ["poppies", "planters", "草叶 花瓣 花蕊", 2100],
  ["lavender", "planters", "草叶 花穗", 2300],
  ["daisies", "planters", "草叶 花瓣 花蕊", 2000],
  ["sakura", "trees", "古木 樱花", 5000],
  ["wooden-square-table", "furniture", "紫檀 铜嵌 桌心", 4500],
  ["wooden-long-table", "furniture", "紫檀 朱漆 铜嵌 桌心", 3800],
  ["wooden-stool", "furniture", "紫檀 铜嵌 藤编", 3000],
  ["wooden-long-bench", "furniture", "紫檀 朱漆 铜嵌 榆木", 2600],
  ["rush-cushion", "furniture", "绛绸 金线 蒲草", 8000],
  ["bronze-censer", "furniture", "古铜 鎏金 青铜", 10000],
  ["tavern-table", "furniture", "木架 封布 铜饰 青瓷 白瓷 陶坛 榆木 桌旗", 8500],
  ["tea-court", "furniture", "紫檀 铜饰 青瓷 玉石 乌木 茶盘 锦面", 14000],
  ["drum-stool", "furniture", "紫檀 铜饰 锦面", 2400],
  ["shop-counter", "furniture", "木框 朱漆 铜饰 青瓷 账页 墨色 榆木 锦纹", 9500],
  ["scroll-shelf", "furniture", "木框 朱漆 铜饰 青瓷 纸页 书衣 榆木 锦纹", 10000],
  ["lacquer-chest", "decor", "紫檀 朱漆 铜饰 碧玉 玄铁 锦纹", 6000],
  ["treasure-hoard", "decor", "紫檀 朱漆 铜饰 碧玉 珍珠 玄铁 锦纹", 12500],
  ["riverside-inn", "buildings", "梁柱 红绸 铜饰 竹叶 窗纸 青瓦 木栏 彩枋", 32000],
  ["moon-bridge", "buildings", "拱底 石栏 石板 券石", 12000],
  ["landscape-screen", "furniture", "木框 包铜 裙板 山水", 8000],
  ["weapon-rack", "furniture", "架座 朱漆 铜饰 亮面 暗面 木色 彩绘", 8000],
  ["awning-boat", "transport", "船体 红绸 铜边 篷布 舱板 织边", 12000],
  ["canopy-carriage", "transport", "车架 朱漆 铜饰 锦篷 窗纸 轮缘 马身 织边", 18000],
  ["city-gate", "buildings", "城楼 旗帜 金饰 城砖 窗纸 青瓦 木饰 檐枋", 21000],
  ["mountain-gate", "buildings", "木构 朱柱 铜铃 白石 灯芯 碧瓦 木饰 彩枋", 16000],
  ["herb-shop", "buildings", "木架 灯笼 铜饰 药草布棚 瓷器 青瓦 药柜 柜饰", 21000],
  ["smithy", "buildings", "木构 炉火 炽炭 炉砖 窗纸 铁瓦 原木 彩枋", 8000],
  ["escort-hall", "buildings", "梁柱 朱门 铜饰 墙石 窗纸 青瓦 木饰 镖旗", 26000],
  ["timber-stairs", "buildings", "梯梁 漆栏 铜边 石座 踏板", 3000],
  ["iron-cage", "decor", "木框 朱印 黄铜 铁栅 木板", 4000],
  ["silk-bed", "furniture", "床架 罗帐 金饰 锦被 床褥 花格 雕板", 4000]
];
for (const [id, category, swatches, limit] of [...scenery, ["garden-pavilion", "buildings"], ["banquet-table", "furniture"], ["seated-skeleton", "decor"]]) {
  const preset = BUILTIN_PRESETS.find((entry) => entry.id === id);
  assert.deepEqual(BUILTIN_GROUPS.filter(({ presets }) => presets.includes(id)).map((group) => group.id), [category]);
  const [bytes, topView, modelPreview] = await Promise.all(
    [preset.glbAsset.src, preset.topView, preset.modelPreview].map((path) => readFile(assetUrl(path)))
  );
  const { parts, box } = await parseWithRutzGlb(bytes, process.argv[2]);
  if (swatches) {
    assert.deepEqual(parts.map(part => part.name), swatches.split(" "), id + " 调色分区不匹配");
    for (const part of parts) {
      assert.equal(part.col.length, part.pos.length);
      assert.ok(part.col.every(value => value > 0 && value <= 1));
    }
    assert.ok(parts.reduce((sum, part) => sum + part.idx.length / 3, 0) <= limit, id + " 超出三角面预算");
  }
  const { width, height, depth } = preset.glbAsset.dimensions;
  for (const [axis, size] of [width, height, depth].entries()) {
    assert.ok(Math.abs(box.max[axis] - box.min[axis] - size) < 2e-5, `${id} 包围盒与登记尺寸不一致。`);
  }
  assert.ok(Math.abs(box.min[1]) < 1e-6, `${id} 底面必须位于 Y=0。`);
  for (const axis of [0, 2]) assert.ok(Math.abs(box.min[axis] + box.max[axis]) < 1e-6, `${id} 宽深必须以原点为中心。`);
  for (const png of [topView, modelPreview]) {
    assert.deepEqual(png.subarray(0, 8), pngSignature);
    assert.equal(png[25], 6, `${id} 预览图必须保留透明通道。`);
  }
  assert.ok(Math.abs(topView.readUInt32BE(16) / topView.readUInt32BE(20) - width / depth) < 1e-6);
  assert.equal(new Set(parts.map(({ image }) => image)).size, parts.length, `${id} 每个材质必须有独立的内嵌贴图。`);
  for (const part of parts) verifyGlbSurface(part);
  console.log(`${preset.name}：Rutz parseGlb() 通过，尺寸 ${width} × ${height} × ${depth} 格，${parts.length} 种内嵌材质。`);
}
