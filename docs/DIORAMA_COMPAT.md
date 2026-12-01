# Diorama 兼容迁移与验收

本记录供维护者核对系统与模组的职责、兼容边界和回归范围。安装、设置和操作见 [README](../README.md)。

## 迁移范围与版本

1.0.0 接管侠界之旅系统原有的 Rutz 兼容适配，目标部署为新版系统与新版模组同步升级。开发基线为 Foundry 14.370、Rutz 2.8.1、系统 `88a362e` 和模组 `6778f7c`（0.2.4）。FXMaster 兼容验证以 8.4.2 和 FXMaster+ 1.1.16 为基线。

系统 `ddd7fd8` 引入基础适配，`321897e` 完善左键输入，`88a362e` 增加 FXMaster 桥接及反冲图层。系统 `65fa434` 的 Token UUID 定位、按实扣资源产生反馈、回合流血定位继续由系统处理。模组 ID、图块 flags、世界预设和公开道具 API 沿用原值。

## 当前实现

系统提供 `game.xjzl.api.viewAdapter`（版本 1），负责目标资格与结算、移动规则、光环数据与规则、Socket、权限及原生 2D 绘制。模组注册视图提供者，封装 Rutz 的视图生命周期、输入、投影和表现，地图匹配当前场景和楼层后接管。

| 能力 | 模组入口 | 核对要点 |
| --- | --- | --- |
| 视图装卸与交接 | [main.mjs](../scripts/main.mjs)、[diorama-compat.mjs](../scripts/diorama-compat.mjs)、[diorama-view-state.mjs](../scripts/diorama-view-state.mjs) | 覆盖接口晚到、开图、暂让 2D、恢复和切场景。暂停或关闭时清理输入、覆盖层和渲染包装。 |
| 目标选择与 Token 输入 | [diorama-compat.mjs](../scripts/diorama-compat.mjs)、[diorama-left-pointer.mjs](../scripts/diorama-left-pointer.mjs) | 斜视脚底拾取、俯视足迹、目标框与连线、Alt 点选、框选、清选、右键取消和边缘平移。保留实体遮挡、工具上下文及合成事件隔离。 |
| 原生图块与立体道具 | [diorama-left-pointer.mjs](../scripts/diorama-left-pointer.mjs)、[prop-browser.mjs](../scripts/prop-browser.mjs)、[diorama-adapter.mjs](../scripts/diorama-adapter.mjs) | 使用 Foundry 的吸附和图块配置，投影预览轮廓，取消时释放指针。道具起点保留原生前景命中，拖拽沿地面拾取。 |
| 移动预览 | `installMovementPreviewPatch` | 同步 1-2-2-2 的成本、地形倍率、历史路段和原始标高。适用范围见下节。 |
| 飘字与受击 | `floatDioramaText`、`playDioramaHitEffect` | 系统解析目标与样式，模组将飘字附在立牌上。受击共用系统笔触缓存，保留光敏模式、并发上限和光影通道。活动视图受击关闭或失败时跳过该次画面。 |
| 绝招视觉 | `getDioramaTokenScreenPoint`、`getDioramaRecoilElements` | 系统管理演出时序，模组提供立牌定位及反冲图层。热关闭按演出启动时的视图来源处理。 |
| 光环 | [diorama-compat.mjs](../scripts/diorama-compat.mjs)、[diorama-system-bridge.mjs](../scripts/diorama-system-bridge.mjs) | 保留圆形与矩形、覆盖格、名称、迷雾和选点预览。动态开关控制焰冠、余烬与刷新，俯视走静态路径。 |
| FXMaster / FXMaster+ | [diorama-fxmaster-compat.mjs](../scripts/diorama-fxmaster-compat.mjs)、[diorama-settings.mjs](../scripts/diorama-settings.mjs) | 保留天气叠加、滤镜、粒子、区域和抑制区遮罩，以及遮罩缓存、粒子复用、缩放防抖和原生天气回退。旧客户端布尔值只在模组键缺少有效值时迁移。 |

## 移动预览的已知边界

当前适配沿用系统原有范围。2.5D 地图就绪、`customDistanceRule` 开启且场景采用等效对角方格时，`Token.measureMovementPath` 的 `preview: true` 调用会被适配。缺少 Token 方法时使用 `TokenDocument` 回退。Rutz 和 Foundry 原生预览共用该入口，其他计算待走路段或跨标高成本的预览也可能受影响。标准 Token 路径的已走路段以 `preview: false` 计算实扣成本。

## 验收

### 自动化

- 模组仓库运行 `node --test tests/*.test.mjs`。专项覆盖交接、拾取、移动预览、受击、光环、图块取消、客户端设置迁移以及 FXMaster 的渲染与清理。
- 系统仓库运行 `npm test`。核对视图接口、目标选择、效果分派、固定光环取消与原生移动。发布时按系统仓库的流程验证正式包。

### Foundry 实机

| 场景 | 验证重点 |
| --- | --- |
| GM 和玩家 | 在 2D、斜视和俯视中验证目标选择、框选、右键、飘字、受击，以及视野受限和切换场景时的行为。 |
| 图块与移动 | 验证原生图块和道具摆放、拖拽取消、TileConfig、楼层和阴影。核对困难地形、跨标高、已有回合历史下的预览与实扣成本。 |
| 光环与绝招 | 验证固定光环取消、静态与动态显示、迷雾边界、立牌定位、普通 2D 反冲与 2.5D 反冲热关闭。 |
| FXMaster 与生命周期 | 验证 FXMaster 缺席、仅启用 FXMaster、启用 FXMaster+，以及开图、暂停恢复、切场景和热切换后的画面。关闭增强后检查原生天气、光环标签跟随镜头和覆盖层清理。 |

实机结果按 Foundry、Rutz、模组及系统版本记录，区分 GM 与玩家。
