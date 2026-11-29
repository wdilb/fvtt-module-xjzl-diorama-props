# 侠界之旅 · Diorama 立体场景物件

面向 Foundry VTT V14 与 Rutz Diorama 2.5D 战术视图的独立场景道具模组。

## 开发进度

阶段一的倒角箱体样机已通过实机验收。当前基线为 Foundry V14.370 和 Rutz Diorama 2.8.1。下一阶段接入图块配置、贴图和自定义预设。 [开发计划](docs/DEVELOPMENT_PLAN.md)

## 启用箱体样机

以 GM 身份在普通 2D 画布的图块层选中一个图块，然后在浏览器控制台或脚本宏执行以下代码。打开 Diorama 查看顶面和侧面分色的箱体。

```js
{
  const tile = canvas.tiles.controlled[0]?.document;
  if (!tile) throw new Error("请先选中一个图块");
  await game.modules.get("xjzl-diorama-props").api.enableTile(tile, { height: 0.9 });
}
```

箱体复用原图块的占地、旋转、标高、隐藏状态和楼层归属，普通 2D 画布继续显示图块原图。`height` 以场景格为单位，`topColor` 和 `sideColor` 接受 `#RRGGBB`。

停用时回到 2D 图块层选中该图块，然后执行以下代码。样机会恢复接管前的 Rutz 显示模式，保留 GM 后续手动更改的设置。

```js
{
  const tile = canvas.tiles.controlled[0]?.document;
  if (!tile) throw new Error("请先选中要停用的图块");
  await game.modules.get("xjzl-diorama-props").api.disableTile(tile);
}
```

Rutz 版本不匹配时，启用命令会提示并保留原图块设置。已启用的箱体可从 2D 图块层停用后恢复。

## 自动检查

在模组目录运行 `node --test`，检查视野、箱体坐标、图块显示规则和版本保护。
