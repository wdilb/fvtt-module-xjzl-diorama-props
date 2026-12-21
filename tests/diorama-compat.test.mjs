/**
 * Rutz's Tactics View (rutz-diorama) 兼容层回归测试。
 * 覆盖：零侵入基线、左键适配生命周期、1-2-2-2 预览成本同步、高差地形倍率、
 * 屏幕包围框与拾取、颜色规范化及飘字转发。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { installDioramaMeterUnits } from "../scripts/diorama/diorama-units.mjs";
import {
    cancelDioramaRightClickDrag,
    floatDioramaText,
    getDioramaCanvasRect,
    getDioramaTokenScreenBounds,
    getDioramaTokenScreenPoint,
    initDioramaCompat,
    installDioramaFootprintPickPatch,
    installDioramaRendererFxPatch,
    installMovementPreviewPatch,
    isDioramaModuleActive,
    isDioramaOpen,
    normalizeCssColor,
    panDioramaBy,
    pickDioramaToken,
    playDioramaHitEffect,
    resolveAuraLabelScreenPos,
    restoreDioramaFootprintPickPatch,
    restoreDioramaRendererFxPatch,
    stopDioramaHitEffects,
    syncMovementPathPreviewResult
} from "../scripts/diorama/diorama-compat.mjs";

/** 备份并恢复 globalThis 上的测试桩属性。 */
function withGlobals(overrides, fn) {
    const keys = Object.keys(overrides);
    const previous = new Map();
    for (const key of keys) {
        previous.set(key, Object.prototype.hasOwnProperty.call(globalThis, key) ? globalThis[key] : undefined);
        globalThis[key] = overrides[key];
    }
    try {
        return fn();
    } finally {
        for (const key of keys) {
            const val = previous.get(key);
            if (val === undefined) delete globalThis[key];
            else globalThis[key] = val;
        }
    }
}

function withActiveDioramaView(view, fn) {
    return withGlobals({
        canvas: { ready: true, scene: { id: "scene-test", regions: [] } },
        game: { modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null } }
    }, fn);
}

test("入口初始化时 Rutz 尚未激活只登记生命周期钩子，不修改 2D Token", () => {
    const registeredHooks = [];
    const tokenProto = {
        measureMovementPath() {
            return { distance: 1, cost: 1, segments: [{ distance: 1, cost: 1 }] };
        }
    };
    const origMethod = tokenProto.measureMovementPath;

    withGlobals({
        game: {
            modules: { get: () => ({ active: false }) },
            settings: { get: (_s, k) => k === "customDistanceRule" }
        },
        Hooks: {
            on: (name, cb) => { registeredHooks.push([name, cb]); }
        },
        queueMicrotask: () => {},
        setTimeout: () => 0,
        CONFIG: { Token: { objectClass: { prototype: tokenProto } } }
    }, () => {
        assert.equal(isDioramaModuleActive(), false);
        assert.equal(isDioramaOpen(), false);
        initDioramaCompat();
        assert.ok(registeredHooks.length > 0, "应保留 ready 及视图生命周期探测，以便稍后接入");
        assert.equal(tokenProto.measureMovementPath, origMethod, "未激活模块不应包装 Token 原型");
    });
});

test("入口先于 Rutz active 标记运行时 ready 会重新接入视图接口并注册设置", async () => {
    const hooks = new Map();
    const providers = [];
    const settings = {
        settings: new Map(),
        register(namespace, key, definition) {
            this.settings.set(`${namespace}.${key}`, definition);
        },
        get: () => true
    };
    const viewAdapter = {
        version: 1,
        registerProvider(provider) {
            providers.push(provider);
            return () => {};
        },
        invoke: () => ({ status: "unhandled" })
    };
    const rutzModule = { active: false, version: "3.0.1" };
    const compat = await import("../scripts/diorama/diorama-compat.mjs?late-active-test");

    await withGlobalsAsync({
        game: {
            system: { id: "xjzl-system" },
            xjzl: { api: { viewAdapter } },
            modules: { get: id => id === "rutz-diorama" ? rutzModule : null },
            settings
        },
        Hooks: {
            on(name, callback) {
                if (!hooks.has(name)) hooks.set(name, []);
                hooks.get(name).push(callback);
            },
            once(name, callback) {
                if (!hooks.has(name)) hooks.set(name, []);
                hooks.get(name).push(callback);
            },
            callAll(name, ...args) {
                for (const callback of hooks.get(name) ?? []) callback(...args);
            }
        },
        queueMicrotask: callback => callback(),
        setTimeout: () => 0
    }, async () => {
        compat.initDioramaCompat();
        assert.equal(providers.length, 0, "Rutz 未激活时不应注册视图提供者");

        rutzModule.active = true;
        for (const callback of hooks.get("ready") ?? []) callback();

        assert.equal(providers.length, 1, "ready 重试应注册兼容视图提供者");
        for (const key of ["dioramaHitEffects", "dioramaAuraParticles", "dioramaUltimateRecoil"]) {
            assert.equal(settings.settings.has(`xjzl-diorama-props.${key}`), true);
        }
    });
});

test("2.5D 只有当前 Rutz 场景与楼层地图就绪时才接管视图", () => {
    const view = { paused: false, _historyKey: "scene-old|" };
    withGlobals({
        canvas: { ready: true, scene: { id: "scene-current", levels: [{ id: "level-1" }, { id: "level-2" }] }, level: { id: "level-2" } },
        game: { modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null } }
    }, () => {
        assert.equal(isDioramaOpen(), false, "旧场景的异步地图不得接管拾取和投影");
        view._historyKey = "scene-current|level-2";
        assert.equal(isDioramaOpen(), true, "Rutz 完成当前楼层加载后应恢复接管");
        canvas.level = { id: "level-1" };
        assert.equal(isDioramaOpen(), false, "当前地图属于另一层时不能沿用旧楼层接管");
        view._historyKey = "scene-current|level-1";
        assert.equal(isDioramaOpen(), true, "Rutz 完成新楼层加载后应恢复接管");
        canvas.scene = { id: "scene-next", levels: [{ id: "level-1" }, { id: "level-2" }] };
        assert.equal(isDioramaOpen(), false, "切场景时不得沿用旧地图回调");
        canvas.scene = { id: "scene-current", levels: [{ id: "level-1" }, { id: "level-2" }] };
        canvas.level = { id: "level-2" };
        view._historyKey = "scene-current|level-2";
        assert.equal(isDioramaOpen(), true);
        view.paused = true;
        assert.equal(isDioramaOpen(), false, "暂停让位 2D 时不应接管视图");
        view.paused = false;
        assert.equal(isDioramaOpen(), true, "恢复视图后应再次接管");
    });
});

test("syncMovementPathPreviewResult 与 measureMovementPath 2.5D 预览同步", () => {
    const distanceRule = { enabled: true };
    const makeRaw = () => {
        const rawSeg0 = { distance: 1, cost: 1 };
        const rawSeg1 = { distance: 2, cost: 2 };
        return {
            distance: 3,
            cost: 2,
            segments: [rawSeg0, rawSeg1],
            waypoints: [
                { x: 0, y: 0, distance: 0, cost: 0 },
                { x: 100, y: 100, distance: 1, cost: 1, backward: rawSeg0 },
                { x: 200, y: 200, distance: 2, cost: 2, backward: rawSeg1 }
            ]
        };
    };

    const raw = makeRaw();
    const synced = syncMovementPathPreviewResult(raw);
    assert.equal(synced, raw, "应在同一份测量结果上同步更新，保留原有引用");
    assert.equal(synced.distance, 3);
    assert.equal(synced.cost, 3);
    assert.deepEqual(synced.waypoints.map(w => w.cost), [0, 1, 3]);
    assert.deepEqual(synced.waypoints.map(w => w.distance), [0, 1, 3]);
    assert.equal(synced.waypoints[2].backward, synced.segments[1]);
    assert.equal(synced.waypoints[2].backward.cost, 2);

    // 困难地形段（首斜1 + 二斜2*2=4 -> 总5）
    const difficult = syncMovementPathPreviewResult({
        distance: 5,
        cost: 3,
        segments: [{ distance: 1, cost: 1 }, { distance: 4, cost: 4 }],
        waypoints: [{ distance: 0, cost: 0 }, { distance: 1, cost: 1 }, { distance: 3, cost: 3 }]
    });
    assert.equal(difficult.cost, 5);
    assert.deepEqual(difficult.waypoints.map(w => w.cost), [0, 1, 5]);

    const apiState = { isOpen: true, view: { paused: false, _historyKey: "scene-1|" } };
    const tokenProto = {
        document: { movementHistory: null },
        measureMovementPath(waypoints = []) {
            if (waypoints.length >= 2) {
                const segs = [];
                let totalDist = 0;
                let globalDiag = 0;
                const wps = [{ ...waypoints[0], distance: 0, cost: 0 }];
                for (let i = 0; i < waypoints.length - 1; i++) {
                    const p0 = waypoints[i];
                    const p1 = waypoints[i + 1];
                    const nx = Math.round(Math.abs((p1.x ?? 0) - (p0.x ?? 0)) / 100);
                    const ny = Math.round(Math.abs((p1.y ?? 0) - (p0.y ?? 0)) / 100);
                    const nz = Math.round(Math.abs((p1.elevation ?? 0) - (p0.elevation ?? 0)));
                    const diag = Math.min(nx, ny);
                    const straight = Math.abs(ny - nx);
                    let segGrid = straight + diag * 2;
                    if (globalDiag === 0 && diag > 0) segGrid -= 1;
                    globalDiag += diag;
                    const stdSteps = Math.max(nx, ny, nz);
                    const terrainDiff = Number(p1.terrain?.difficulty) || 1;
                    // 复现 Foundry V14 交互细节：若输入路点自带历史固定 cost，核心将之当成 segment.cost，系统 1-2-2-2 会误除 stdSteps 成倍放大；
                    // 并且 Foundry 会建立 wp[i+1].backward = seg 引用
                    const coreCost = typeof p1.cost === "number" ? p1.cost : stdSteps * terrainDiff;
                    const factor = stdSteps > 0 ? coreCost / stdSteps : 1;
                    const segCost = nz > 0 && nz > Math.max(nx, ny)
                        ? stdSteps * terrainDiff
                        : segGrid * factor;
                    totalDist += segCost;
                    const seg = { distance: segCost, cost: segCost };
                    segs.push(seg);
                    wps[i].forward = seg;
                    wps.push({ ...p1, distance: totalDist, cost: totalDist, backward: seg });
                }
                return { distance: totalDist, cost: totalDist, segments: segs, waypoints: wps };
            }
            return makeRaw();
        }
    };
    const docProto = {
        measureMovementPath() {
            return makeRaw();
        }
    };

    withGlobals({
        CONST: { GRID_DIAGONALS: { EQUIDISTANT: 1, APPROXIMATE: 2 } },
        canvas: { ready: true, scene: { id: "scene-1", regions: [] }, grid: { diagonals: 1 } },
        game: {
            modules: { get: id => (id === "rutz-diorama" ? { active: true, version: "3.0.1", api: apiState } : null) },
            settings: { get: (_s, k) => k === "customDistanceRule" && distanceRule.enabled }
        }
    }, () => {
        assert.equal(installMovementPreviewPatch(tokenProto), true);
        // 幂等校验
        assert.equal(installMovementPreviewPatch(tokenProto), true);
        assert.equal(installMovementPreviewPatch(docProto, { isDocFallback: true }), true);

        // 1. 2.5D 打开 + preview: true + EQUIDISTANT -> 重写 cost
        const resOpen = tokenProto.measureMovementPath([], { preview: true });
        assert.equal(resOpen.cost, 3);
        assert.deepEqual(resOpen.waypoints.map(w => w.cost), [0, 1, 3]);

        // 1b. 2.5D 预览存在高差（elevation=0 -> 4 -> 8）与困难地形 -> 高差不拉高成本，且还原 waypoints[].elevation 与保持 backward 引用
        const elevWps = [
            { x: 0, y: 0, elevation: 0 },
            { x: 100, y: 100, elevation: 4, terrain: { difficulty: 2 } },
            { x: 200, y: 200, elevation: 8, terrain: { difficulty: 1 } }
        ];
        const resElev = tokenProto.measureMovementPath(elevWps, { preview: true });
        assert.equal(resElev.cost, 4, "2.5D 预览入口应剥离高差步数（首斜1*2 + 二斜2*1 = 4），保留平面与地形倍率");
        assert.deepEqual(resElev.waypoints.map(w => w.elevation), [0, 4, 8], "应还原返回的路点原始高程");
        assert.equal(resElev.waypoints[1].backward, resElev.segments[0]);

        // 1c. 本回合移动历史已连走 3 斜步 (w1.cost=1, w2.cost=2, w3=2 -> prior=5) 再预览第 4 斜步 -> 已走 5、总计 7（不重复套用 1-2-2-2 成 7 和 9）
        const histWps = [
            { x: 0, y: 0, cost: 0 },
            { x: 100, y: 100, cost: 1 },
            { x: 200, y: 200, cost: 2 },
            { x: 300, y: 300 },
            { x: 400, y: 400 }
        ];
        const resHist = tokenProto.measureMovementPath(histWps, { preview: true });
        assert.equal(resHist.waypoints[3].cost, 5, "前 3 个已走斜步累计成本应严格为 5（非 7）");
        assert.equal(resHist.cost, 7, "预览第 4 斜步总成本应严格为 7（非 9）");
        assert.deepEqual(resHist.segments.map(s => s.cost), [1, 2, 2, 2]);
        assert.equal(resHist.waypoints[2].backward, resHist.segments[1]);
        assert.equal(resHist.waypoints[2].backward.cost, 2);

        // 1d. 若历史某步本身跨 2 倍困难地形 (w2.cost = 4)，仍应精确保留固定成本 4 而不重复放大成 8，且 backward.cost 同为 4
        const diffHistWps = [
            { x: 0, y: 0, cost: 0 },
            { x: 100, y: 100, cost: 1 },
            { x: 200, y: 200, cost: 4 },
            { x: 300, y: 300 }
        ];
        const resDiffHist = tokenProto.measureMovementPath(diffHistWps, { preview: true });
        assert.equal(resDiffHist.cost, 7, "困难地形历史固定成本 4 应保留（1 + 4 + 2 = 7）");
        assert.equal(resDiffHist.distance, 5, "物理/网格步长距离仍应保持干净 1-2-2 合计 5");
        assert.equal(resDiffHist.segments[1].cost, 4);
        assert.equal(resDiffHist.waypoints[2].backward, resDiffHist.segments[1]);
        assert.equal(resDiffHist.waypoints[2].backward.cost, 4, "waypoints[2].backward.cost 必须与 segments[1].cost 完全一致");

        // 1e. rutz-diorama 用新起点替换最后一个历史路点而丢失其固定 cost 时，必须从 doc.movementHistory 补齐接合点成本
        tokenProto.document.movementHistory = [
            { x: 0, y: 0, cost: 0 },
            { x: 100, y: 0, cost: 2 } // 上一段困难地形直行花费 2
        ];
        const junctionWps = [
            { x: 0, y: 0, cost: 0 },
            { x: 100, y: 0 }, // rutz-diorama 新起点覆盖了 hist[1]，未带 cost
            { x: 200, y: 0 }  // 再预览普通直行一步 (cost 1)
        ];
        const resJunction = tokenProto.measureMovementPath(junctionWps, { preview: true });
        assert.equal(resJunction.waypoints[1].cost, 2, "接合点应从 movementHistory 补齐上一段固定成本 2（非普通地形重算 1）");
        assert.equal(resJunction.cost, 3, "预览直行一步总成本应为 2 + 1 = 3（非 2）");
        assert.equal(resJunction.segments[0].cost, 2);
        assert.equal(resJunction.waypoints[1].backward, resJunction.segments[0]);
        assert.equal(resJunction.waypoints[1].backward.cost, 2);
        tokenProto.document.movementHistory = null;

        // 2. preview: false（2D 正式移动提交）-> 不修改 cost，也不拉平高差
        const resCommit = tokenProto.measureMovementPath([], { preview: false });
        assert.equal(resCommit.cost, 2);
        assert.equal(tokenProto.measureMovementPath(elevWps, { preview: false }).cost, 12);

        // 3. TokenDocument 兜底路径（mod 调用时不传 options.preview）-> 重写 cost
        const resDoc = docProto.measureMovementPath([]);
        assert.equal(resDoc.cost, 3);

        // 4. 2.5D 视图关闭/暂停 -> 不修改
        apiState.isOpen = false;
        assert.equal(tokenProto.measureMovementPath([], { preview: true }).cost, 2);
        assert.equal(tokenProto.measureMovementPath(elevWps, { preview: true }).cost, 12);
        apiState.isOpen = true;
        apiState.view.paused = true;
        assert.equal(tokenProto.measureMovementPath([], { preview: true }).cost, 2);

        // 5. 非 EQUIDISTANT 对角线规则 -> 不修改
        apiState.view.paused = false;
        distanceRule.enabled = false;
        globalThis.canvas.grid.diagonals = 1;
        const customRuleDisabled = tokenProto.measureMovementPath(elevWps, { preview: true });
        assert.equal(customRuleDisabled.cost, 12, "运行时关闭系统家规后应保留 Foundry 原生移动测量");
        assert.deepEqual(customRuleDisabled.waypoints.map(w => w.elevation), [0, 4, 8], "未启用家规时不得改写标高");
        distanceRule.enabled = true;
        globalThis.canvas.grid.diagonals = 2;
        assert.equal(tokenProto.measureMovementPath([], { preview: true }).cost, 2);
    });
});

test("屏幕包围框、射线拾取、颜色规范化与飘字转发", () => {
    const floated = [];
    const mockView = {
        paused: false,
        _historyKey: "scene-1|",
        canvas: { getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 600 }) },
        pickAt: (cx, cy) => (cx === 300 && cy === 250 ? { type: "token", id: "tokA" } : { type: "cell", col: 1, row: 1 }),
        floatText: (id, text, color) => floated.push({ id, text, color }),
        renderer: {
            cam: { pitch: 34 },
            standeeCenter: id => (id === "tokA" ? { x: 200, y: 200 } : null),
            standeeTop: id => (id === "tokA" ? [1, 2, 3] : null),
            project: () => ({ x: 200, y: 140 }),
            footprintPx: () => 80
        }
    };
    const tokenA = { id: "tokA", document: { id: "tokA" } };
    const tokenB = { id: "tokB", document: { id: "tokB" } };

    withGlobals({
        canvas: { ready: true, scene: { id: "scene-1", regions: [] } },
        game: { modules: { get: id => (id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view: mockView } } : null) } }
    }, () => {
        // 1. 射线拾取
        assert.equal(pickDioramaToken(300, 250, [tokenA, tokenB]), tokenA);
        assert.equal(pickDioramaToken(10, 10, [tokenA, tokenB]), null);

        // 2. 斜视角立牌屏幕包围框
        const standeeBounds = getDioramaTokenScreenBounds(tokenA);
        assert.deepEqual(standeeBounds, {
            x: 100 + 200 - (80 * 0.85) / 2,
            y: 50 + 200 - 60,
            width: 80 * 0.85,
            height: 120
        });

        // 3. 俯视角包围框
        mockView.renderer.cam.pitch = 85;
        const topDownBounds = getDioramaTokenScreenBounds(tokenA);
        assert.deepEqual(topDownBounds, {
            x: 100 + 200 - 40,
            y: 50 + 200 - 40,
            width: 80,
            height: 80
        });

        // 4. 颜色规范化与飘字转发
        assert.equal(normalizeCssColor(0xff5a4f), "#ff5a4f");
        assert.equal(normalizeCssColor({ css: "#5be37a" }), "#5be37a");
        assert.equal(normalizeCssColor(" #abcdef "), "#abcdef");
        assert.equal(normalizeCssColor(null, "#ffffff"), "#ffffff");

        assert.equal(floatDioramaText(tokenA, "-25", { fill: 0xff5a4f }), true);
        assert.deepEqual(floated, [{ id: "tokA", text: "-25", color: "#ff5a4f" }]);

        // 5. 绝招反冲期间 view.canvas 发生 CSS 位移 (+17, -6) 时，屏幕点/包围框与容器坐标必须取未反冲的父容器 view.root
        mockView.renderer.cam.pitch = 34;
        mockView.root = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 600 }) };
        mockView.canvas.getBoundingClientRect = () => ({ left: 117, top: 44, width: 800, height: 600 });
        assert.deepEqual(getDioramaCanvasRect(), { left: 100, top: 50, width: 800, height: 600 });
        assert.deepEqual(getDioramaTokenScreenPoint(tokenA), { x: 300, y: 250 }, "绝招收束原点不得重复计入画布反冲位移");
        assert.deepEqual(getDioramaTokenScreenBounds(tokenA), {
            x: 100 + 200 - (80 * 0.85) / 2,
            y: 50 + 200 - 60,
            width: 80 * 0.85,
            height: 120
        });
    });

        assert.equal(floatDioramaText(tokenA, "-25", { fill: "#fff" }), false);
});

test("道具起点可关闭脚底 Token 回退，同时原生立牌命中仍由 Rutz 返回", () => {
    class Renderer {
        constructor() {
            this.cam = { pitch: 34 };
            this._layout = [{ t: { id: "tokA", w: 1, stackRank: 1, alpha: 1 }, ring: [2.5, 0, 3.5] }];
        }
        pick() { return { type: "cell", col: 2, row: 3 }; }
    }
    const renderer = new Renderer();
    const view = { paused: false, renderer, _historyKey: "scene-test|" };
    withActiveDioramaView(view, () => {
        assert.equal(installDioramaFootprintPickPatch(renderer), true);
        assert.equal(renderer.pick(20, 30).type, "token", "普通点选仍使用脚底回退");
        assert.equal(renderer.pick(20, 30, { tokenFootprintFallback: false }).type, "cell", "道具起点保留原始地面格命中");
        assert.equal(renderer.pick(20, 30, { tokenFootprintFallback: false, tokens: true }).type, "cell");
        restoreDioramaFootprintPickPatch(renderer);
    });
});

/** 创建可供 Node 测试使用的离屏 Canvas 桩，完整实现绘制原语而不依赖浏览器 DOM。 */
function createFakeDocument() {
    const gradient = () => ({ addColorStop() {} });
    const makeCtx = () => ({
        save() {},
        restore() {},
        setTransform() {},
        clearRect() {},
        fillRect() {},
        translate() {},
        rotate() {},
        beginPath() {},
        closePath() {},
        arc() {},
        fill() {},
        stroke() {},
        drawImage() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        setLineDash() {},
        measureText: text => ({ width: String(text || "").length * 16 }),
        createRadialGradient: gradient,
        createLinearGradient: gradient
    });
    return {
        createElement(tag) {
            if (tag !== "canvas") return null;
            return {
                width: 256,
                height: 256,
                getContext: () => makeCtx()
            };
        }
    };
}

test("2.5D 脚底格子拾取补丁：点击立牌下方占位格回退命中真实 Token 与矩阵边界", () => {
    class FakeRenderer {
        constructor() {
            this.cam = { pitch: 34 };
            this._layout = [];
            this._mockHit = null;
        }
        pick() {
            return this._mockHit;
        }
    }

    const renderer = new FakeRenderer();
    const view = { paused: false, renderer, _historyKey: "scene-test|" };
    withActiveDioramaView(view, () => {
    assert.equal(installDioramaFootprintPickPatch(renderer), true);
    const originalPick = FakeRenderer.prototype.pick;
    const wrappedPick = renderer.pick;
    assert.notEqual(wrappedPick, originalPick, "脚底拾取补丁应只包装当前 Renderer 实例");
    assert.equal(installDioramaFootprintPickPatch(renderer), true);
    assert.equal(FakeRenderer.prototype.pick, originalPick);
    assert.equal(renderer.pick, wrappedPick, "脚底拾取补丁应保持幂等");

    const hero = { id: "hero", w: 1, alpha: 1, stackRank: 1 };
    const boss = { id: "boss", w: 2, alpha: 1, stackRank: 0 };
    const pet = { id: "pet", w: 1, alpha: 1, stackRank: 5 };
    const ghost = { id: "hero#ghost", w: 1, alpha: 0.6 };
    const prop = { id: "tile:crate", prop: true, w: 1, alpha: 1 };
    const hiddenUnderRoof = { id: "rogue", w: 1, alpha: 1 };

    renderer._layout = [
        { t: boss, ring: [6.0, 0, 6.0], roofK: 0 }, // 占用 (5..6, 5..6) 四格
        { t: hero, ring: [2.5, 0, 3.5], roofK: 0 }, // 占用 (2, 3)
        { t: pet, ring: [2.5, 0, 3.5], roofK: 0 }, // 与 hero 同格但 stackRank 更高
        { t: ghost, ring: [8.5, 0, 8.5], roofK: 0 },
        { t: prop, ring: [9.5, 0, 9.5], roofK: 0 },
        { t: hiddenUnderRoof, ring: [10.5, 0, 10.5], roofK: 0.98 }
    ];

    // 1. 击中 (2, 3) 单元格 -> 返回 stackRank 更高的 pet
    renderer._mockHit = { type: "cell", col: 2, row: 3 };
    assert.equal(renderer.pick(100, 100)?.id, "pet");

    // 2. 2×2 大体型 Token 任意占地格均命中（如右上格 (6, 5)）
    renderer._mockHit = { type: "cell", col: 6, row: 5 };
    assert.equal(renderer.pick(100, 100)?.id, "boss");

    // 3. 忽略鬼影、道具与被屋顶完全遮挡的 Token
    renderer._mockHit = { type: "cell", col: 8, row: 8 };
    assert.equal(renderer.pick(100, 100)?.type, "cell");
    renderer._mockHit = { type: "cell", col: 9, row: 9 };
    assert.equal(renderer.pick(100, 100)?.type, "cell");
    renderer._mockHit = { type: "cell", col: 10, row: 10 };
    assert.equal(renderer.pick(100, 100)?.type, "cell");

    // 4. tokens: false / walls: true / props / pitch >= 80 / 非 cell 命中 -> 保留原返回值
    renderer._mockHit = { type: "cell", col: 6, row: 5 };
    assert.equal(renderer.pick(100, 100, { tokens: false, doors: false })?.type, "cell");
    assert.equal(renderer.pick(100, 100, { walls: true })?.type, "cell");
    assert.equal(renderer.pick(100, 100, { props: "tile:" })?.type, "cell");
    renderer.cam.pitch = 85;
    assert.equal(renderer.pick(100, 100)?.type, "cell");

    renderer.cam.pitch = 34;
    renderer._mockHit = { type: "door", id: "door1" };
    assert.deepEqual(renderer.pick(100, 100), { type: "door", id: "door1" });
    restoreDioramaFootprintPickPatch(renderer);
    });
});

test("3D 立牌受击动作与剪影高亮：不偏移地面圆环、不污染原对象、阴影通道不加 extra", () => {
    class FakeRenderer {
        constructor() {
            this.cols = 20;
            this.rows = 20;
            this.effects = [];
            this.ringRef = [5.5, 0, 5.5];
            this.fallenRingRef = [8.5, 0, 5.5];
            this.tokenA = { id: "tokA", w: 1, tint: [1, 1, 1] };
            this.tokenFallen = { id: "tokFallen", w: 1, tint: [1, 1, 1] };
            this.drawnBatches = [];
        }
        _standeeLayout() {
            return [
                {
                    t: this.tokenA,
                    w: 1,
                    h: 1.4,
                    hDraw: 1.4,
                    fall: 0,
                    fallDir: 1,
                    base: [5.5, 0, 5.5],
                    ring: this.ringRef
                },
                {
                    t: this.tokenFallen,
                    w: 1,
                    h: 1.4,
                    hDraw: 1.4,
                    fall: 0.85,
                    fallDir: 2,
                    base: [8.5, 0, 5.5],
                    ring: this.fallenRingRef
                }
            ];
        }
        _drawStandees(layout, _cam, _light, depthOnly) {
            this.drawnBatches.push({
                depthOnly,
                extras: layout.map(L => (L.extra ? [...L.extra] : null))
            });
        }
        needsFrame() {
            return false;
        }
        setEffects(list) {
            this.effects = list || [];
        }
    }

    const renderer = new FakeRenderer();
    const view = { paused: false, renderer, _wakeAt: 0, _historyKey: "scene-1|" };
    assert.equal(installDioramaRendererFxPatch(renderer), true);
    const originalSet = FakeRenderer.prototype.setEffects;
    const wrappedSet = renderer.setEffects;
    assert.notEqual(wrappedSet, originalSet, "兼容包装应落在当前 Renderer 实例，保留其他实例与原型");
    assert.equal(installDioramaRendererFxPatch(renderer), true);
    assert.equal(FakeRenderer.prototype.setEffects, originalSet);
    assert.equal(renderer.setEffects, wrappedSet, "同一实例重复安装不得叠加兼容包装");

    const tokenObj = { id: "tokA", document: { id: "tokA" }, center: { x: 550, y: 550 } };
    const attackerObj = { id: "att1", document: { id: "att1" }, center: { x: 350, y: 550 } };
    const origNow = performance.now;
    let fakeNow = 10000;
    performance.now = () => fakeNow;

    try {
        withGlobals({
            canvas: { ready: true, scene: { id: "scene-1", regions: [] } },
            game: {
                modules: { get: id => (id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null) }
            }
        }, () => {
            assert.equal(renderer.needsFrame(), false);

            const played = playDioramaHitEffect({
                token: tokenObj,
                attackerToken: attackerObj,
                kind: "impact",
                color: 0xff3020,
                critical: true,
                scale: 1,
                surfaces: {}
            });
            assert.equal(played, true);
            assert.equal(renderer.needsFrame(), true, "受击动画期间 needsFrame 应返回 true");

            // 推进到第 80ms（处于击退/闪光主峰值段）
            fakeNow = 10080;
            const layout = renderer._standeeLayout({ right: [1, 0, 0] });
            const L = layout[0];
            const LF = layout[1];

            // 1. 沿攻击者->受击者 (+X) 击退并弹起，且地面 L.ring 完全不被修改
            assert.ok(L.base[0] > 5.5, "L.base 应向攻击反向 (+X) 击退");
            assert.ok(L.base[1] > 0, "受击瞬间应伴随轻微纵向弹跳");
            assert.deepEqual(L.ring, [5.5, 0, 5.5]);
            assert.equal(L.ring, renderer.ringRef, "不应替换或改写地面 L.ring");

            // 2. 纵横挤压与立牌微小倾倒（且已倒地立牌不被覆盖 fall）
            assert.notEqual(L.w, 1);
            assert.notEqual(L.hDraw, 1.4);
            assert.ok(L.fall > 0 && L.fall <= 0.22);
            assert.equal(LF.fall, 0.85, "已倒地立牌不应被覆盖 fall");

            // 3. 浅拷贝 L.t.tint，不污染原 token 对象
            assert.notEqual(L.t, renderer.tokenA);
            assert.deepEqual(renderer.tokenA.tint, [1, 1, 1]);
            assert.ok(L.t.tint[0] > L.t.tint[1], "受击颜色应偏红提亮");

            // 4. 模拟 Render() 在 _standeeLayout 后重算并覆写 L.extra
            L.extra = [0.05, 0.05, 0.05];
            renderer._drawStandees(layout, { right: [1, 0, 0] }, {}, true);
            renderer._drawStandees(layout, { right: [1, 0, 0] }, {}, false);
            assert.deepEqual(renderer.drawnBatches[0].extras[0], [0.05, 0.05, 0.05], "阴影深度通道不叠加受击高亮");
            assert.ok(renderer.drawnBatches[1].extras[0][0] > 0.25, "主绘制通道应累加受击 extra 高亮");

            // 5. 立即停止后清理所有状态
            stopDioramaHitEffects();
            assert.equal(renderer.needsFrame(), false);
        });
    } finally {
        stopDioramaHitEffects();
        performance.now = origNow;
    }
});

test("setEffects 3D 竖立受击特效注入与状态过滤校验", () => {
    class FakeRenderer {
        constructor() {
            this.cols = 20;
            this.rows = 20;
            this.effects = [];
            this._layout = [{ t: { id: "tok1", w: 1 }, base: [5.5, 0, 5.5] }];
        }
        setEffects(list) {
            this.effects = list || [];
        }
    }

    const renderer = new FakeRenderer();
    const view = { paused: false, renderer, _wakeAt: 0, _historyKey: "scene-1|" };
    assert.equal(installDioramaRendererFxPatch(renderer), true);

    const fakeDoc = createFakeDocument();
    const origNow = performance.now;
    let fakeNow = 20000;
    performance.now = () => fakeNow;

    try {
        withGlobals({
            document: fakeDoc,
            canvas: {
                ready: true,
                dimensions: { size: 100, sceneX: 0, sceneY: 0 },
                scene: { id: "scene-1", regions: [] }
            },
            game: {
                user: { isGM: true },
                modules: { get: id => (id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null) }
            }
        }, () => {
            // 1. 保留原有 Sequencer 特效且不污染输入数组（不再注入 mode: "area" 光环）
            const upstream = [{ id: "seq-1", mode: "ground" }];
            renderer.setEffects(upstream);
            assert.equal(upstream.length, 1, "不应原地修改上游数组");
            assert.equal(renderer.effects.length, 1);

            // 2. 播放非光敏受击 -> 注入 mode: "upright" 3D 受击特效；光敏模式不注入
            const tokenObj = { id: "tok1", document: { id: "tok1" }, center: { x: 550, y: 550 } };
            playDioramaHitEffect({ token: tokenObj, kind: "impact", color: 0xcc5147, scale: 1, photosafe: false, surfaces: {} });
            fakeNow = 20080;
            renderer.setEffects([]);
            const hitFx = renderer.effects.find(fx => fx.mode === "upright");
            assert.ok(hitFx, "应注入 mode: upright 3D 受击特效");
            assert.equal(hitFx.tok, "tok1");
            assert.equal(hitFx.light, true);

            // 3. 光敏模式不注入 3D 斩痕粒子特效
            stopDioramaHitEffects();
            playDioramaHitEffect({ token: tokenObj, kind: "impact", color: 0xcc5147, scale: 1, photosafe: true, surfaces: {} });
            fakeNow = 20120;
            renderer.setEffects([]);
            assert.equal(renderer.effects.length, 0, "光敏模式不应注入 3D 斩痕特效");

            // 4. 暂停让位 2D 画布时不再注入 3D 特效
            stopDioramaHitEffects();
            playDioramaHitEffect({ token: tokenObj, kind: "impact", color: 0xcc5147, scale: 1, photosafe: false, surfaces: {} });
            view.paused = true;
            renderer.setEffects([]);
            assert.equal(renderer.effects.length, 0, "视图暂停期间不应注入 3D 特效");
        });
    } finally {
        stopDioramaHitEffects();
        performance.now = origNow;
    }
});

test("setHighlights 光环高亮保留清晰铺色与边缘墙过滤：重叠模板与编辑模式保留原状", () => {
    class FakeRenderer {
        constructor() {
            this.cols = 10;
            this.rows = 10;
            this.lastHighlights = null;
            this._hlEdges = null;
        }
        setEffects() {}
        setHighlights(rgba) {
            this.lastHighlights = rgba;
            this._hlEdges = rgba
                ? [
                    { c: 1, r: 1, x0: 1, z0: 1, x1: 2, z1: 1 },
                    { c: 3, r: 2, x0: 3, z0: 2, x1: 4, z1: 2 }
                ]
                : null;
        }
    }

    const renderer = new FakeRenderer();
    const view = { paused: false, regionMode: false, stamping: false, stampFill: false, renderer, _historyKey: "scene-1|" };
    assert.equal(installDioramaRendererFxPatch(renderer), true);

    const auraDoc = {
        id: "auraA",
        visibility: 2,
        hidden: false,
        shapes: [{ type: "circle", origin: { x: 250, y: 250 }, radius: 150 }],
        bounds: { x: 100, y: 100, width: 300, height: 300 },
        getFlag: (ns, key) => (ns === "xjzl-system" && key === "aura" ? { params: { radius: 1, shapeKind: "circle" } } : null),
        testPoint: ({ x, y }) => (x >= 100 && x <= 400 && y >= 100 && y <= 400)
    };
    const templateDoc = {
        id: "tplB",
        visibility: 2,
        hidden: false,
        shapes: [{ type: "rectangle", x: 300, y: 200, width: 100, height: 100 }],
        bounds: { x: 300, y: 200, width: 100, height: 100 }, // 对应格子 (3, 2)，与 auraA 重叠
        getFlag: () => null,
        testPoint: ({ x, y }) => (x >= 300 && x < 400 && y >= 200 && y < 300)
    };

    const raw = new Uint8Array(10 * 10 * 4);
    const setCell = (c, r, alpha) => {
        const i = (r * 10 + c) * 4;
        raw[i] = 64; raw[i + 1] = 208; raw[i + 2] = 192; raw[i + 3] = alpha;
    };
    setCell(1, 1, 153); // 纯光环格
    setCell(2, 2, 153); // 纯光环格
    setCell(3, 2, 153); // 光环与普通模板重叠格

    const regionsLayer = { active: false };
    withGlobals({
        CONST: { REGION_VISIBILITY: { LAYER: 0, GAMEMASTER: 1, ALWAYS: 2 } },
        foundry: { utils: { Color: { from: () => 0x40d0c0 } } },
        canvas: {
            ready: true,
            dimensions: { size: 100, sceneX: 0, sceneY: 0 },
            regions: regionsLayer,
            scene: { id: "scene-1", regions: [auraDoc, templateDoc] }
        },
        game: {
            user: { isGM: true },
            modules: { get: id => (id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null) }
        }
    }, () => {
        // 1. 普通战术视图：纯光环格规范为 134（清晰铺色），重叠模板格保留 153，且仅移除纯光环锯齿墙边
        renderer.setHighlights(raw, { animate: true });
        assert.notEqual(renderer.lastHighlights, raw);
        assert.equal(raw[(1 * 10 + 1) * 4 + 3], 153, "不应原地修改传入的高亮 buffer");
        assert.equal(renderer.lastHighlights[(1 * 10 + 1) * 4 + 3], 134);
        assert.equal(renderer.lastHighlights[(2 * 10 + 2) * 4 + 3], 134);
        assert.equal(renderer.lastHighlights[(2 * 10 + 3) * 4 + 3], 153, "与普通区域重叠格子不应被调整");
        assert.deepEqual(renderer._hlEdges.map(e => `${e.c},${e.r}`), ["3,2"], "应仅保留非光环模板的外围边");

        // 2. 区域编辑模式 / 区域图层激活时完整保留高亮与边缘墙
        view.regionMode = true;
        renderer.setHighlights(raw, { animate: false });
        assert.equal(renderer.lastHighlights, raw);
        assert.equal(renderer._hlEdges.length, 2);
        view.regionMode = false;
        regionsLayer.active = true;
        renderer.setHighlights(raw, { animate: false });
        assert.equal(renderer.lastHighlights, raw);
        assert.equal(renderer._hlEdges.length, 2);
    });
});

test("_drawAreaEdges 3D 真气焰冠与上浮余烬：双层四 Pass 剔除、UV 安全范围与 GL 状态还原", () => {
    const glCalls = [];
    const flameCalls = [];
    const uvHistory = [];
    let blendEnabled = false;
    let cullEnabled = false;
    let cullMode = 0x0405; // GL.BACK
    let depthMaskState = true;
    let depthFuncState = 0x0201; // GL.LESS

    const mockGl = {
        BLEND: 0x0be2,
        CULL_FACE: 0x0b44,
        FRONT: 0x0404,
        BACK: 0x0405,
        DEPTH_TEST: 0x0b71,
        LEQUAL: 0x0203,
        LESS: 0x0201,
        TEXTURE0: 0x84c0,
        TEXTURE6: 0x84c6,
        TRIANGLES: 0x0004,
        VERTEX_SHADER: 0x8b31,
        FRAGMENT_SHADER: 0x8b30,
        COMPILE_STATUS: 0x8b81,
        LINK_STATUS: 0x8b82,
        ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893,
        STATIC_DRAW: 0x88e4,
        FLOAT: 0x1406,
        UNSIGNED_SHORT: 0x1403,
        UNSIGNED_INT: 0x1405,
        POLYGON_OFFSET_FILL: 0x8037,
        isEnabled: cap => (cap === 0x0be2 ? blendEnabled : cap === 0x0b44 ? cullEnabled : true),
        enable: cap => {
            if (cap === 0x0be2) blendEnabled = true;
            if (cap === 0x0b44) cullEnabled = true;
            glCalls.push(["enable", cap]);
        },
        disable: cap => {
            if (cap === 0x0be2) blendEnabled = false;
            if (cap === 0x0b44) cullEnabled = false;
            glCalls.push(["disable", cap]);
        },
        cullFace: mode => { cullMode = mode; },
        depthFunc: fn => { depthFuncState = fn; },
        depthMask: flag => { depthMaskState = flag; },
        polygonOffset() {},
        blendFuncSeparate: (...args) => glCalls.push(["blend", ...args]),
        createShader: type => ({ type }),
        shaderSource() {},
        compileShader() {},
        getShaderParameter: () => true,
        deleteShader() {},
        createProgram: () => ({ id: "flameProg" }),
        attachShader() {},
        linkProgram() {},
        getProgramParameter: () => true,
        deleteProgram() {},
        getUniformLocation: (_p, name) => name,
        createVertexArray: () => ({ id: "flameVao" }),
        createBuffer: () => ({}),
        bindBuffer() {},
        bufferData() {},
        enableVertexAttribArray() {},
        vertexAttribPointer() {},
        useProgram() {},
        uniformMatrix4fv() {},
        uniformMatrix2fv() {},
        bindVertexArray() {},
        activeTexture() {},
        uniform1i() {},
        uniform1f() {},
        uniform2f() {},
        uniform3f() {},
        bindTexture() {},
        uniform3fv() {},
        uniform4f(loc, a, b, c, d) {
            if (loc === "u_uv") uvHistory.push([a, b, c, d]);
        },
        drawArrays(mode, first, count) {
            glCalls.push(["drawArrays", mode, first, count]);
        },
        drawElements(mode, count, type, offset) {
            flameCalls.push({ cullMode, cullEnabled, mode, count, type, offset });
        }
    };

    let visOn = false;
    let visVal = 1;
    class FakeRenderer {
        constructor() {
            this.cols = 20;
            this.rows = 20;
            this.cam = { pitch: 34 };
            this.time = 1.5;
            this.gl = mockGl;
            this.quadVao = {};
            this.pFx = {
                p: {},
                u: { u_vp: "u_vp", u_fx: "u_fx", u_p0: "u_p0", u_ax: "u_ax", u_ay: "u_ay", u_uv: "u_uv", u_tint: "u_tint" }
            };
            this.pDecal = null;
            this.terrain = null;
            this.visTex = { id: "visTex" };
            this._texIds = new WeakMap();
            this._seq = 0;
            this._lastCam = { back: [0, 0.5, 0.86], right: [1, 0, 0] };
        }
        _fxTexFor(source) {
            if (!source) return null;
            if (!this._texIds.has(source)) this._texIds.set(source, { tex: { id: ++this._seq } });
            return this._texIds.get(source);
        }
        _setCutUniforms() {}
        groundAt() { return 0; }
        project([x, y, z]) { return { x: x * 40, y: z * 30 - y * 10 }; }
        _visActive() { return visOn; }
        visAt() { return visVal; }
        needsFrame() { return false; }
        setEffects() {}
        _drawAreaEdges() {}
    }

    const renderer = new FakeRenderer();
    const view = { paused: false, renderer, _historyKey: "scene-1|" };
    assert.equal(installDioramaRendererFxPatch(renderer), true);

    const auraDoc = {
        id: "aura3d",
        name: "魔气",
        color: "#40d0c0",
        visibility: 2,
        hidden: false,
        shapes: [{ type: "circle", origin: { x: 550, y: 550 }, radius: 150 }],
        bounds: { x: 400, y: 400, width: 300, height: 300 },
        behaviors: [{ type: "xjzlAura", system: { shapeKind: "circle", radius: 1 } }],
        getFlag: (ns, key) => (ns === "xjzl-system" && key === "aura" ? { params: { radius: 1, shapeKind: "circle" } } : null),
        testPoint: ({ x, y }) => Math.hypot(x - 550, y - 550) <= 155
    };

    const fakeDoc = createFakeDocument();
    let particlesEnabled = true;

    withGlobals({
        document: fakeDoc,
        CONST: { REGION_VISIBILITY: { LAYER: 0, GAMEMASTER: 1, ALWAYS: 2 } },
        foundry: { utils: { Color: { from: () => 0x40d0c0 } } },
        canvas: {
            ready: true,
            dimensions: { size: 100, sceneX: 0, sceneY: 0 },
            scene: { id: "scene-1", regions: [auraDoc] }
        },
        game: {
            user: { isGM: true },
            xjzl: { api: { viewAdapter: { version: 1, registerProvider() {}, data: {
                getAuraVisual: () => ({ radius: 1, rPx: 150, tint: 0x40d0c0 })
            } } } },
            modules: { get: id => (id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null) },
            settings: { get: (_ns, key) => (key === "auraParticles" ? particlesEnabled : false) }
        }
    }, () => {
        const countQuadDraws = () => glCalls.filter(c => c[0] === "drawArrays").length;

        // 1. 开启粒子 + 斜视角：needsFrame 为 true，绘制贴地双光环 + 4 Pass 双层真气焰冠 + 上浮余烬，并完整还原 GL 状态
        assert.equal(renderer.needsFrame(), true);
        blendEnabled = false;
        renderer._drawAreaEdges({ vp: new Float32Array(16), back: [0, 0.5, 0.86], right: [1, 0, 0] });
        assert.equal(flameCalls.length, 4, "3D 真气焰冠应绘制内外双层共 4 次 FRONT/BACK 剔除 Pass");
        assert.equal(flameCalls[0].cullMode, mockGl.FRONT);
        assert.equal(flameCalls[1].cullMode, mockGl.BACK);
        assert.equal(flameCalls[2].cullMode, mockGl.FRONT);
        assert.equal(flameCalls[3].cullMode, mockGl.BACK);
        assert.ok(countQuadDraws() > 16, "应绘制贴地双光环与上浮真气余烬粒子");
        assert.equal(cullEnabled, false, "绘制结束后必须关闭 CULL_FACE");
        assert.equal(cullMode, mockGl.BACK, "绘制结束后必须恢复默认 cullFace(BACK)");
        assert.equal(depthMaskState, true, "绘制结束后必须恢复 depthMask(true)");
        assert.equal(depthFuncState, mockGl.LESS, "绘制结束后必须恢复 depthFunc(LESS)");
        assert.equal(blendEnabled, false, "绘制结束后必须恢复原有 BLEND 开关");
        for (const [u0, v0, u1, v1] of uvHistory) {
            assert.ok(u0 >= 0 && u0 <= 1 && u1 >= 0 && u1 <= 1 && v0 >= 0 && v0 <= 1 && v1 >= 0 && v1 <= 1,
                `u_uv 必须严格在 [0, 1] 内以防 CLAMP_TO_EDGE 拉伸，实际: [${u0}, ${v0}, ${u1}, ${v1}]`);
        }

        // 2. 俯视角 (>= 80°)：不画 3D 焰冠与粒子，仅画 1 道贴地光环
        glCalls.length = 0;
        flameCalls.length = 0;
        renderer.cam.pitch = 85;
        renderer._drawAreaEdges({ vp: new Float32Array(16), back: [0, 1, 0], right: [1, 0, 0] });
        assert.equal(flameCalls.length, 0);
        assert.equal(countQuadDraws(), 1);
        assert.equal(renderer.needsFrame(), false, "俯视时静态贴地光环不得维持 3D 动态帧循环");

        // 3. 关闭粒子开关：needsFrame 恢复 false，不画 3D 焰冠与粒子，仅绘制 1 道静态贴地光环
        particlesEnabled = false;
        renderer.cam.pitch = 34;
        assert.equal(renderer.needsFrame(), false);
        glCalls.length = 0;
        flameCalls.length = 0;
        renderer._drawAreaEdges({ vp: new Float32Array(16), back: [0, 0.5, 0.86], right: [1, 0, 0] });
        assert.equal(flameCalls.length, 0);
        assert.equal(countQuadDraws(), 1, "关闭光环特效后应退回单一 3D 贴地静态光环");

        // 4. 迷雾过滤与 pDecal 地面路径：
        // 4a. 降级路径下 visAt === 0 不画地面圆环；光环名称在 visAt === 0 时返回 null
        visOn = true;
        visVal = 0;
        glCalls.length = 0;
        flameCalls.length = 0;
        renderer._drawAreaEdges({ vp: new Float32Array(16), back: [0, 0.5, 0.86], right: [1, 0, 0] });
        assert.equal(countQuadDraws(), 0, "不可见迷雾中降级地面圆环不得绘制");
        const parsedAura = {
            id: "aura3d",
            name: "魔气",
            region: auraDoc,
            center: { x: 550, y: 550 },
            visual: { radius: 1, rPx: 150, tint: 0x40d0c0, shapeKind: "circle" }
        };
        assert.equal(resolveAuraLabelScreenPos(parsedAura, renderer, { ox: 0, oy: 0, size: 100 }, true), null, "不可见迷雾中不得显示光环名称");
        visVal = 1;
        assert.ok(resolveAuraLabelScreenPos(parsedAura, renderer, { ox: 0, oy: 0, size: 100 }, true)?.alpha === 1);

        // 4b. 存在上游 pDecal 与 terrain 时，地面圆环沿用 pDecal (UNSIGNED_INT) 采样 u_vis 绘制，不再走 pFx
        renderer.pDecal = {
            p: { id: "decalProg" },
            u: {
                u_vp: "u_vp", u_lightVP: "u_lightVP", u_vis: "u_vis", u_visOn: "u_visOn",
                u_mapSize: "u_mapSize", u_fx: "u_fx", u_dp0: "u_dp0", u_dinv: "u_dinv", u_duv: "u_duv", u_tint: "u_tint"
            }
        };
        renderer.terrain = { vao: { id: "terrainVao" }, count: 36 };
        glCalls.length = 0;
        flameCalls.length = 0;
        renderer._drawAreaEdges({ vp: new Float32Array(16), back: [0, 0.5, 0.86], right: [1, 0, 0] });
        assert.equal(countQuadDraws(), 0, "存在 pDecal 时地面圆环不应回退走 pFx drawArrays");
        assert.equal(flameCalls.length, 1);
        assert.equal(flameCalls[0].count, 36);
        assert.equal(flameCalls[0].type, mockGl.UNSIGNED_INT);
    });
});

test("Renderer 实例补丁兼容既有包装的两种安装顺序并支持暂停恢复", () => {
    for (const propFirst of [true, false]) {
        let baseCalls = 0;
        let propCalls = 0;
        const view = { paused: false, _historyKey: "scene-1|" };
        const renderer = {
            _standeeLayout() { baseCalls++; return []; },
            _drawStandees(layout) { baseCalls++; return layout; },
            setEffects() {}
        };
        let compatibilityLayout;
        let compatibilityDraw;
        if (propFirst) {
            const originalLayout = renderer._standeeLayout;
            const originalDraw = renderer._drawStandees;
            renderer._standeeLayout = function propStandeeLayout(...args) {
                propCalls++;
                return originalLayout.apply(this, args);
            };
            renderer._drawStandees = function propDrawStandees(...args) {
                propCalls++;
                return originalDraw.apply(this, args);
            };
        }
        view.renderer = renderer;
        const globals = {
            canvas: { ready: true, scene: { id: "scene-1", regions: [] } },
            game: { modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null } }
        };
        withGlobals(globals, () => {
            assert.equal(installDioramaRendererFxPatch(renderer), true);
            compatibilityLayout = renderer._standeeLayout;
            compatibilityDraw = renderer._drawStandees;
            if (!propFirst) {
                const originalLayout = renderer._standeeLayout;
                const originalDraw = renderer._drawStandees;
                renderer._standeeLayout = function propStandeeLayout(...args) {
                    propCalls++;
                    return originalLayout.apply(this, args);
                };
                renderer._drawStandees = function propDrawStandees(...args) {
                    propCalls++;
                    return originalDraw.apply(this, args);
                };
            }
            const installedLayout = renderer._standeeLayout;
            renderer._standeeLayout();
            renderer._drawStandees([]);
            assert.equal(baseCalls, 2, "基础绘制方法仍应执行");
            assert.equal(propCalls, 2, "道具实例包装不应被兼容层绕过");

            view.paused = true;
            assert.equal(isDioramaOpen(), false);
            renderer._standeeLayout();
            assert.equal(baseCalls, 3, "暂停期间旧实例包装应安全让位");
            view.paused = false;
            assert.equal(isDioramaOpen(), true);
            assert.equal(installDioramaRendererFxPatch(renderer), true);
            assert.equal(renderer._standeeLayout, installedLayout, "恢复后不得重复套装兼容层");
            renderer._standeeLayout();
            assert.equal(baseCalls, 4, "恢复后同一实例仍可继续渲染");
        });
        if (!propFirst) {
            renderer._standeeLayout = compatibilityLayout;
            renderer._drawStandees = compatibilityDraw;
        }
        restoreDioramaRendererFxPatch(renderer);
        restoreDioramaFootprintPickPatch(renderer);
    }
});


async function withGlobalsAsync(overrides, fn) {
    const keys = Object.keys(overrides);
    const previous = new Map();
    for (const key of keys) {
        previous.set(key, Object.prototype.hasOwnProperty.call(globalThis, key) ? globalThis[key] : undefined);
        globalThis[key] = overrides[key];
    }
    try {
        return await fn();
    } finally {
        for (const key of keys) {
            const value = previous.get(key);
            if (value === undefined) delete globalThis[key];
            else globalThis[key] = value;
        }
    }
}

test("非侠界之旅系统的通用 Rutz 生命周期安装、热切换并恢复光色兼容", async () => {
    const compat = await import(new URL("../scripts/diorama/diorama-compat.mjs?light-color-lifecycle=" + Date.now(), import.meta.url));
    const hooks = new Map();
    const definitions = new Map();
    const values = new Map();
    const tintLocation = {};
    const gainLocation = {};
    const received = [];
    const gl = { uniform1f(location, value) { received.push([location, value]); } };
    const originalUniform1f = gl.uniform1f;
    const renderer = {
        gl,
        pTerrain: { u: { u_lmTint: tintLocation, u_lmGain: gainLocation } },
        render() {}
    };
    const view = {
        paused: false,
        _historyKey: "scene-light|",
        _down() {},
        cfg: {},
        renderer
    };
    const rutz = { active: true, version: "3.0.1", api: { isOpen: true, view } };
    const settings = {
        settings: new Map(),
        register(namespace, key, definition) {
            const full = `${namespace}.${key}`;
            this.settings.set(full, definition);
            definitions.set(full, definition);
            values.set(full, definition.default);
        },
        get(namespace, key) { return values.get(`${namespace}.${key}`); }
    };
    const fire = (name, ...args) => { for (const callback of hooks.get(name) ?? []) callback(...args); };
    await withGlobalsAsync({
        game: {
            system: { id: "other-system" },
            modules: { get: id => id === "rutz-diorama" ? rutz : null },
            settings
        },
        canvas: { ready: false, scene: { id: "scene-light" } },
        Hooks: {
            on(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            once(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            callAll: fire
        },
        queueMicrotask() {},
        setTimeout() { return 0; }
    }, async () => {
        compat.initDioramaCompat();
        fire("ready");
        const setting = definitions.get("xjzl-diorama-props.dioramaOriginalLightColor");
        const gainSetting = definitions.get("xjzl-diorama-props.dioramaLightGain");
        const tintSetting = definitions.get("xjzl-diorama-props.dioramaLightTint");
        assert.ok(setting, "非侠界之旅系统也应注册光色设置");
        assert.ok(gainSetting && tintSetting, "光照增益和染色权重应注册为独立设置");
        assert.equal(setting.default, true, "光色增强默认开启");

        gl.uniform1f(tintLocation, 0.38);
        assert.equal(received.at(-1)[1], 0.65, "首次打开 Rutz 时应适度增强光色权重");
        gl.uniform1f(gainLocation, 1.36);
        assert.equal(received.at(-1)[1], 1.65, "首次打开 Rutz 时应适度增强局部光照亮度");
        gl.uniform1f(gainLocation, 0);
        assert.equal(received.at(-1)[1], 0, "场景光源关闭时不得凭空启用光照");

        tintSetting.onChange(0);
        gl.uniform1f(tintLocation, 0.38);
        assert.equal(received.at(-1)[1], 0, "视图打开时调整染色滑条应立即生效");
        gainSetting.onChange(0);
        gl.uniform1f(gainLocation, 1.36);
        assert.equal(received.at(-1)[1], 0, "视图打开时将光照增益设为零应立即关闭地形局部光照");
        gainSetting.onChange(2.2);
        gl.uniform1f(gainLocation, 1.36);
        assert.equal(received.at(-1)[1], 2.2, "视图打开时调整光照增益滑条应立即生效");
        tintSetting.onChange(0.4);
        gl.uniform1f(tintLocation, 0.38);
        assert.equal(received.at(-1)[1], 0.4, "视图打开时调整染色权重滑条应立即生效");
        gainSetting.onChange(1.65);
        tintSetting.onChange(0.65);

        setting.onChange(false);
        gl.uniform1f(tintLocation, 0.38);
        assert.equal(received.at(-1)[1], 0.38, "关闭设置后应透传 Rutz 原始权重");
        gl.uniform1f(gainLocation, 1.36);
        assert.equal(received.at(-1)[1], 1.36, "关闭设置后应透传 Rutz 原始亮度");
        setting.onChange(true);
        gl.uniform1f(tintLocation, 0.38);
        assert.equal(received.at(-1)[1], 0.65, "热开启设置后应立即增强光色权重");
        gl.uniform1f(gainLocation, 1.36);
        assert.equal(received.at(-1)[1], 1.65, "热开启设置后应适度增强局部光照亮度");

        rutz.api.isOpen = false;
        fire("rutzTurnMarkerPause", "rutz-diorama", false);
        assert.equal(gl.uniform1f, originalUniform1f, "关闭视图后应恢复 WebGL 方法");

        rutz.api.isOpen = true;
        fire("rutzTurnMarkerPause", "rutz-diorama", true);
        gl.uniform1f(tintLocation, 0.38);
        assert.equal(received.at(-1)[1], 0.65, "重开视图后应重新安装光色增强");
        rutz.api.isOpen = false;
        fire("rutzTurnMarkerPause", "rutz-diorama", false);
        assert.equal(gl.uniform1f, originalUniform1f, "最终关闭视图时应完整清理兼容补丁");
    });
});

test("旧系统持有 FXMaster 设置时仍尊重已保存的光色关闭偏好", async () => {
    const compat = await import(new URL("../scripts/diorama/diorama-compat.mjs?legacy-light-color=" + Date.now(), import.meta.url));
    const hooks = new Map();
    const definitions = new Map();
    const values = new Map();
    const tintLocation = {};
    const received = [];
    const gl = { uniform1f(location, value) { received.push([location, value]); } };
    const originalUniform1f = gl.uniform1f;
    const gainLocation = {};
    const renderer = { gl, pTerrain: { u: { u_lmTint: tintLocation, u_lmGain: gainLocation } }, render() {} };
    const view = { paused: false, _historyKey: "scene-legacy|", _down() {}, cfg: {}, renderer };
    const rutz = { active: true, version: "3.0.1", api: { isOpen: true, view } };
    const clientValues = new Map([[
        "xjzl-diorama-props.dioramaOriginalLightColor", JSON.stringify(false)
    ]]);
    const settings = {
        settings: new Map([["xjzl-system.dioramaFxMasterBridge", {}]]),
        storage: { get: scope => scope === "client" ? {
            getItem: key => clientValues.get(key) ?? null
        } : null },
        register(namespace, key, definition) {
            const full = `${namespace}.${key}`;
            this.settings.set(full, definition);
            definitions.set(full, definition);
            values.set(full, definition.default);
        },
        get(namespace, key) { return values.get(`${namespace}.${key}`); }
    };
    const fire = (name, ...args) => { for (const callback of hooks.get(name) ?? []) callback(...args); };
    await withGlobalsAsync({
        game: {
            system: { id: "xjzl-system" },
            modules: { get: id => id === "rutz-diorama" ? rutz : id === "fxmaster" ? { active: true } : null },
            settings
        },
        canvas: { ready: false, scene: { id: "scene-legacy" } },
        Hooks: {
            on(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            once(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            callAll: fire
        },
        queueMicrotask() {},
        setTimeout() { return 0; }
    }, async () => {
        compat.initDioramaCompat();
        fire("ready");
        const lightSetting = definitions.get("xjzl-diorama-props.dioramaOriginalLightColor");
        assert.ok(lightSetting, "旧系统保留 FXMaster 设置时仍应注册本模组光色开关");
        assert.equal(lightSetting.default, false, "注册时应采用客户端已保存的关闭偏好");
        assert.equal(definitions.has("xjzl-diorama-props.dioramaFxMasterBridge"), false, "不得重复注册旧系统拥有的 FXMaster 设置");

        gl.uniform1f(tintLocation, 0.38);
        assert.equal(received.at(-1)[1], 0.38, "已保存的关闭偏好应阻止光色增强补丁生效");
        gl.uniform1f(gainLocation, 1.36);
        assert.equal(received.at(-1)[1], 1.36, "已保存的关闭偏好应阻止亮度增强补丁生效");
        lightSetting.onChange(true);
        gl.uniform1f(tintLocation, 0.38);
        assert.equal(received.at(-1)[1], 0.65, "旧系统环境中的光色开关仍应可热开启");
        gl.uniform1f(gainLocation, 1.36);
        assert.equal(received.at(-1)[1], 1.65, "旧系统环境中的开关也应适度增强光照亮度");

        rutz.api.isOpen = false;
        fire("rutzTurnMarkerPause", "rutz-diorama", false);
        assert.equal(gl.uniform1f, originalUniform1f, "关闭视图后应恢复 WebGL 方法");
    });
});

test("视图接口和 Rutz API 晚到时安装单套处理器，并在视图关闭后恢复", async () => {
    const compat = await import(new URL("../scripts/diorama/diorama-compat.mjs?late-api=" + Date.now(), import.meta.url));
    const hooks = new Map();
    const registeredSettings = new Map();
    let provider = null;
    const viewAdapter = {
        version: 1,
        data: { getAuraVisual: () => null },
        registerProvider(candidate) {
            provider = candidate;
            return () => { if (provider === candidate) provider = null; };
        },
        isActive: () => Boolean(provider?.isActive?.()),
        invoke(name, ...args) {
            if (!this.isActive() || typeof provider?.[name] !== "function") return { status: "unhandled" };
            return { status: "handled", value: provider[name](...args) };
        },
        invokeRegistered(name, ...args) {
            if (typeof provider?.[name] !== "function") return { status: "unhandled" };
            return { status: "handled", value: provider[name](...args) };
        }
    };
    const canvasElement = {
        style: {}, addEventListener() {}, setAttribute() {}, after() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
    };
    const ctx = { setTransform() {}, clearRect() {} };
    const root = {
        clientWidth: 800, clientHeight: 600, contains: () => true,
        appendChild(element) { element.parentElement = this; },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
    };
    let layoutCalls = 0;
    class FakeView {
        _down(event) { this._drag = { button: event.button, hit: { type: "cell" }, box: false }; }
    }
    const view = new FakeView();
    Object.assign(view, {
        paused: false, canvas: canvasElement, root, _historyKey: "scene-old|",
        cfg: { onBoxSelect() {}, onCellClick() {}, onTokenClick() {}, weatherProvider: () => [] },
        weather: { set() {} },
        renderer: {
            cols: 10, rows: 10, cam: { pitch: 34 }, canvas: canvasElement,
            pick: () => ({ type: "cell", col: 1, row: 1 }),
            _standeeLayout() { layoutCalls++; return []; }, _drawStandees() {}, setHighlights() {}, render() {},
            _drawAreaEdges() {}, needsFrame: () => false, setEffects() {}
        }
    });
    const originalRendererPick = view.renderer.pick;
    const originalRendererLayout = view.renderer._standeeLayout;
    const originalRendererRender = view.renderer.render;
    const rutzModule = { active: true, version: "3.0.1", api: null };
    const settings = {
        settings: new Map(),
        storage: {
            get: scope => scope === "client" ? {
                getItem: key => key === "xjzl-diorama-props.dioramaFxMasterBridge" ? "true" : null
            } : null
        },
        get: (_namespace, key) => key === "customDistanceRule" || key === "clickMove" || key === "dioramaFxMasterBridge" ? true : false,
        register(namespace, key, data) {
            registeredSettings.set(namespace + "." + key, data);
            this.settings.set(namespace + "." + key, data);
        }
    };
    await withGlobalsAsync({
        game: {
            system: { id: "xjzl-system" }, xjzl: { api: { viewAdapter } },
            modules: { get: id => id === "rutz-diorama" ? rutzModule : id === "fxmaster" ? { active: true } : null }, settings
        },
        Hooks: {
            on(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            once(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            callAll(name, ...args) { for (const callback of hooks.get(name) ?? []) callback(...args); }
        },
        document: { createElement: () => ({ className: "", style: {}, setAttribute() {}, remove() {}, getContext: () => ctx }) },
        canvas: { scene: { id: "scene-1", regions: [] }, dimensions: { size: 100, sceneX: 0, sceneY: 0 }, grid: {}, ready: true },
        CONFIG: {}, AbortController, PointerEvent: undefined
    }, async () => {
        compat.initDioramaCompat();
        const originalDown = view._down;
        const originalPick = view.renderer.pick;
        assert.ok(hooks.has("rutzTurnMarkerPause") && hooks.has("canvasReady"));
        assert.ok(provider, "新系统接口可以先登记，Rutz 尚未公开视图时保持未激活");

        rutzModule.api = { isOpen: true, view };
        await new Promise(resolve => queueMicrotask(resolve));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.notEqual(view._down, originalDown);
        assert.notEqual(view.renderer.pick, originalPick);
        assert.notEqual(view.renderer._standeeLayout, originalRendererLayout);
        assert.equal(viewAdapter.isActive(), false, "地图身份未匹配时不得提前宣告系统接管");
        view._historyKey = "scene-1|";
        view.renderer.render();
        assert.equal(viewAdapter.isActive(), true, "首次匹配场景的有效渲染后应恢复系统接管");
        assert.equal(view.renderer.render.name, "xjzlDioramaCapturedRender", "地图首帧后应恢复 FXMaster 捕获桥接");
        assert.equal(registeredSettings.size >= 3, true);
        view.renderer._standeeLayout();
        assert.equal(layoutCalls, 1, "首次接管只调用一层兼容包装");

        const compatRender = view.renderer.render;
        const fxMasterSetting = registeredSettings.get("xjzl-diorama-props.dioramaFxMasterBridge");
        assert.ok(fxMasterSetting, "FXMaster 客户端设置已登记");
        fxMasterSetting.onChange(false);
        assert.notEqual(view.renderer.render, compatRender, "热关闭 FXMaster 后应释放捕获包装");
        fxMasterSetting.onChange(true);
        assert.equal(view.renderer.render.name, "xjzlDioramaCapturedRender", "热开启 FXMaster 后捕获包装应位于兼容包装外层");

        view.paused = true;
        for (const callback of hooks.get("rutzTurnMarkerPause") ?? []) callback("rutz-diorama", false);
        assert.equal(view._down, originalDown, "暂让 2D 时立即释放指针接管");
        assert.equal(view.renderer._standeeLayout, originalRendererLayout, "暂让 2D 时释放当前渲染包装");
        assert.equal(viewAdapter.isActive(), false, "暂停时系统视图提供者停止接管");

        view.paused = false;
        for (const callback of hooks.get("rutzTurnMarkerPause") ?? []) callback("rutz-diorama", true);
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.notEqual(view._down, originalDown, "同一视图恢复后重新启用输入");
        assert.notEqual(view.renderer._standeeLayout, originalRendererLayout, "同一视图恢复后重新启用渲染");
        view.renderer._standeeLayout();
        assert.equal(layoutCalls, 2, "恢复后仍只执行一层兼容包装");
        assert.equal(viewAdapter.isActive(), true);

        rutzModule.api.isOpen = false;
        for (const callback of hooks.get("rutzTurnMarkerPause") ?? []) callback("rutz-diorama", false);
        assert.equal(view._down, originalDown);
        assert.equal(view.renderer.pick, originalRendererPick, "关闭视图时应恢复脚底拾取实例包装");
        assert.equal(view.renderer._standeeLayout, originalRendererLayout, "关闭视图时应恢复特效布局实例包装");
        assert.equal(view.renderer.render, originalRendererRender, "关闭视图时应先卸载 FXMaster，再恢复被其遮挡的兼容渲染包装");
        assert.equal(viewAdapter.isActive(), false, "视图关闭后接口保持登记但不再接管输入");
    });
});

test("地图刚就绪时热启 FXMaster 滤镜不会因同步 render 重复安装", async () => {
    const compat = await import(new URL("../scripts/diorama/diorama-compat.mjs?fx-reentrant=" + Date.now(), import.meta.url));
    const hooks = new Map();
    const tickerListeners = [];
    let applicationCount = 0;
    const ctx = { setTransform() {}, clearRect() {} };
    const root = {
        clientWidth: 800,
        clientHeight: 600,
        contains: () => true,
        appendChild(element) { element.parentElement = this; },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
    };
    const viewCanvas = {
        width: 800,
        height: 600,
        clientWidth: 800,
        clientHeight: 600,
        style: {},
        parentElement: root,
        addEventListener() {},
        removeEventListener() {},
        setAttribute() {},
        after(element) { element.parentElement = root; },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
    };
    const renderer = {
        cols: 4,
        rows: 4,
        _drawnSig: "loaded",
        version: 1,
        cam: { pitch: 34 },
        canvas: viewCanvas,
        render() { return "rendered"; },
        _drawAreas() {},
        pick() { return { type: "cell", col: 0, row: 0 }; },
        _standeeLayout() { return []; },
        _drawStandees() {},
        setHighlights() {},
        _drawAreaEdges() {},
        needsFrame() { return false; },
        setEffects() {}
    };
    const weather = { set() {}, layers: [], tint: { hidden: false } };
    const originalWeatherSet = weather.set;
    const originalWeatherProvider = () => [];
    const view = {
        paused: false,
        root,
        canvas: viewCanvas,
        _historyKey: "scene-old|",
        cfg: { weatherProvider: originalWeatherProvider },
        weather,
        renderer
    };
    const scene = { id: "scene-1", flags: { fxmaster: {} }, regions: [] };
    const rutz = { active: true, version: "3.0.1", api: { isOpen: true, view } };
    let bridgeEnabled = false;
    const registeredSettings = new Map();
    const settings = {
        settings: new Map(),
        storage: { get: scope => scope === "client" ? { getItem: () => "false" } : null },
        get: (_namespace, key) => key === "dioramaFxMasterBridge" ? bridgeEnabled : true,
        register(namespace, key, data) {
            const fullKey = `${namespace}.${key}`;
            this.settings.set(fullKey, data);
            registeredSettings.set(fullKey, data);
        },
        async set() {}
    };
    const fire = (name, ...args) => {
        for (const callback of [...(hooks.get(name) ?? [])]) callback(...args);
    };
    const countHooks = () => [...hooks.values()].reduce((total, list) => total + list.length, 0);
    const viewAdapter = { version: 1, registerProvider() { return () => {}; } };
    class TestFilter {
        play() {}
        apply() {}
        stop() {}
        destroy() {}
    }
    const mockPixi = {
        Matrix: { IDENTITY: { clone: () => ({}) } },
        Texture: {
            from: source => ({
                source,
                frame: { x: 0, y: 0, width: 800, height: 600 },
                baseTexture: { resolution: 1, realWidth: 800, realHeight: 600, setRealSize() {}, update() {} },
                updateUvs() {},
                destroy() {}
            })
        },
        RenderTexture: {
            create: ({ width, height }) => ({
                width, height,
                resize(w, h) { this.width = w; this.height = h; },
                destroy() {}
            })
        },
        Sprite: class Sprite {
            constructor(texture) { this.texture = texture; this.position = { set() {} }; this.filters = null; this.visible = true; }
            destroy() {}
        },
        Application: class Application {
            constructor() {
                applicationCount++;
                renderer.render(0);
                this.ticker = { stop() {} };
                this.stage = { children: [], addChildAt(child, index) { this.children.splice(index, 0, child); }, addChild(child) { this.children.push(child); } };
                this.renderer = { resolution: 1, resize() {}, render() {} };
            }
            destroy() {}
        },
        Ticker: { shared: {
            add(callback) { tickerListeners.push(callback); },
            remove(callback) { const index = tickerListeners.indexOf(callback); if (index >= 0) tickerListeners.splice(index, 1); }
        } }
    };

    await withGlobalsAsync({
        game: {
            system: { id: "xjzl-system" },
            xjzl: { api: { viewAdapter } },
            user: { getFlag: () => [] },
            modules: { get: id => id === "rutz-diorama" ? rutz : id === "fxmaster" ? { active: true } : null },
            settings
        },
        canvas: { ready: true, scene, dimensions: { size: 100, sceneX: 0, sceneY: 0, sceneWidth: 400, sceneHeight: 400 } },
        Hooks: {
            on(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            once(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            off(name, callback) { hooks.set(name, (hooks.get(name) ?? []).filter(item => item !== callback)); }
        },
        document: { createElement: () => ({ className: "", style: {}, width: 0, height: 0, setAttribute() {}, remove() {}, getContext: () => ctx }) },
        PIXI: mockPixi,
        CONFIG: { fxmaster: {
            filterEffects: { simple: TestFilter },
            collectActiveEffectDefinitions: () => [{ scope: "scene", kind: "filter", id: "flt", type: "simple", options: {} }]
        } },
        AbortController,
        PointerEvent: undefined
    }, async () => {
        compat.initDioramaCompat();
        await new Promise(resolve => setTimeout(resolve, 0));
        const baselineHookCount = countHooks();
        const fxMasterSetting = registeredSettings.get("xjzl-diorama-props.dioramaFxMasterBridge");
        assert.ok(fxMasterSetting, "FXMaster 热开关应已注册");
        assert.equal(applicationCount, 0, "地图未就绪时不应初始化滤镜桥接");

        scene.id = "scene-2";
        view._historyKey = "scene-2|";
        fxMasterSetting.onChange(true);
        await new Promise(resolve => queueMicrotask(resolve));

        assert.equal(applicationCount, 1, "设置回调热开启时滤镜同步 render 重入只能创建一套 PIXI 应用");
        assert.equal(tickerListeners.length, 1, "设置回调热开启时只能注册一个 ticker");
        assert.notEqual(view.cfg.weatherProvider, originalWeatherProvider, "设置回调热开启后应接管天气 provider");

        fire("canvasReady");

        assert.equal(applicationCount, 1, "热开启的滤镜同步 render 重入时只能创建一套 PIXI 应用");
        assert.equal(tickerListeners.length, 1, "热开启后只能注册一个 ticker");
        assert.notEqual(view.cfg.weatherProvider, originalWeatherProvider, "桥接启用期间应接管天气 provider");

        fire("canvasTearDown");
        assert.equal(tickerListeners.length, 0, "关闭视图后 ticker 必须全部释放");
        assert.equal(countHooks(), baselineHookCount, "关闭视图后 FXMaster Hook 必须全部卸载");
        assert.equal(view.cfg.weatherProvider, originalWeatherProvider, "关闭视图后应恢复原生天气 provider");
        assert.equal(weather.set, originalWeatherSet, "关闭视图后应恢复原生天气 set");
        assert.equal(renderer.render.name, "render", "关闭视图后应恢复原生 renderer.render");
    });
});

test("独立 FXMaster 在 Rutz 首帧地图迟到后安装桥接", async () => {
    const compat = await import(new URL("../scripts/diorama/diorama-compat.mjs?late-fx-map=" + Date.now(), import.meta.url));
    const hooks = new Map();
    const root = {
        clientWidth: 800,
        clientHeight: 600,
        appendChild(element) { element.parentElement = this; },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
    };
    const viewCanvas = { parentElement: root, after(element) { element.parentElement = root; } };
    const originalRender = function render() { return "rendered"; };
    const view = {
        paused: false,
        root,
        canvas: viewCanvas,
        _historyKey: "scene-old|",
        cfg: { weatherProvider: () => [] },
        weather: { set() {} },
        renderer: {
            render: originalRender,
            _drawAreas() { return undefined; },
            flatTokens: true
        }
    };
    const rutz = { active: true, version: "3.0.1", api: { isOpen: true, view } };
    const settings = { settings: new Map(), storage: { get: () => null } };
    const document = {
        createElement: () => ({ className: "", style: {}, setAttribute() {}, remove() {}, getContext: () => null })
    };
    const fire = (name, ...args) => {
        for (const callback of hooks.get(name) ?? []) callback(...args);
    };

    await withGlobalsAsync({
        game: {
            system: { id: "other-system" },
            modules: { get: id => id === "rutz-diorama" ? rutz : id === "fxmaster" ? { active: true } : null },
            settings
        },
        canvas: { ready: true, scene: { id: "scene-1", regions: [] } },
        Hooks: {
            on(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            once(name, callback) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(callback); },
            off(name, callback) { hooks.set(name, (hooks.get(name) ?? []).filter(item => item !== callback)); }
        },
        document
    }, async () => {
        compat.initDioramaCompat();
        const probeRender = view.renderer.render;
        assert.notEqual(probeRender, originalRender, "地图未就绪时应安装一次性首帧检查");

        view._historyKey = "scene-1|";
        assert.equal(view.renderer.render(), "rendered");
        assert.equal(view.renderer.render.name, "xjzlDioramaCapturedRender", "首个有效地图帧后应接入独立 FXMaster 捕获桥");

        fire("canvasTearDown");
        assert.equal(view.renderer.render, originalRender, "画布卸载时应清理首帧与 FXMaster 包装");
    });
});

test("旧系统仍持有 FXMaster 设置时只注册本模组光色开关", async () => {
    const hooks = new Map();
    const registrations = [];
    const view = {
        paused: false,
        _down() {},
        cfg: { onCellClick() {} },
        renderer: { pick() {}, setEffects() {} }
    };
    const original = {
        down: view._down,
        click: view.cfg.onCellClick,
        pick: view.renderer.pick,
        effects: view.renderer.setEffects
    };
    const module = await import("../scripts/diorama/diorama-compat.mjs?legacy-handoff-test");

    withGlobals({
        game: {
            system: { id: "xjzl-system" },
            modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null },
            settings: {
                settings: new Map([["xjzl-system.dioramaFxMasterBridge", {}]]),
                register: (...args) => registrations.push(args)
            }
        },
        Hooks: {
            on(name, callback) {
                if (!hooks.has(name)) hooks.set(name, []);
                hooks.get(name).push(callback);
            },
            once(name, callback) {
                if (!hooks.has(name)) hooks.set(name, []);
                hooks.get(name).push(callback);
            }
        },
        queueMicrotask: callback => callback(),
        setTimeout: () => 0
    }, () => {
        module.initDioramaCompat();
        for (const callback of hooks.get("ready") ?? []) callback();
        assert.equal(view._down, original.down);
        assert.equal(view.cfg.onCellClick, original.click);
        assert.equal(view.renderer.pick, original.pick);
        assert.equal(view.renderer.setEffects, original.effects);
        assert.deepEqual(registrations.map(([, key]) => key), ["dioramaOriginalLightColor", "dioramaLightGain", "dioramaLightTint"], "旧系统保留 FXMaster 设置时仍注册本模组光照选项");
        assert.equal(registrations[0][1], "dioramaOriginalLightColor");
        assert.equal(registrations[0][2].default, true);
    });
});

test("关闭光环动态特效时帧判断先检查开关，不遍历 Region", () => {
    let regionIterations = 0;
    const regions = {
        [Symbol.iterator]() {
            regionIterations++;
            return [][Symbol.iterator]();
        }
    };
    const renderer = { cam: { pitch: 34 }, needsFrame: () => false, setEffects() {} };
    const view = { paused: false, renderer, _historyKey: "scene-test|" };
    withGlobals({
        canvas: { ready: true, scene: { id: "scene-test", regions } },
        game: {
            modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.1", api: { isOpen: true, view } } : null },
            settings: {
                settings: new Map([
                    ["xjzl-system.auraParticles", {}],
                    ["xjzl-diorama-props.dioramaAuraParticles", {}]
                ]),
                get: (namespace, key) => namespace === "xjzl-system" && key === "auraParticles"
            }
        }
    }, () => {
        assert.equal(installDioramaRendererFxPatch(renderer), true);
        assert.equal(renderer.needsFrame(), false);
        assert.equal(regionIterations, 0, "关闭动态效果时不得先扫描场景 Region");
        restoreDioramaRendererFxPatch(renderer);
    });
});

test("英尺场景保留系统数值，双单位标尺热切换使用真实单位，卸载还原", () => {
    let both = false;
    const measure = () => ({ distance: 10, units: "ft", label: "10 ft" });
    const altUnits = (d, u) => both && u === "ft" ? "3 m" : "33 ft";
    const view = { cfg: { measure, altUnits }, L: { units: "ft" } };
    withGlobals({ canvas: { scene: { grid: { units: "ft" } } }, game: { settings: { get: () => both } } }, () => {
        const restore = installDioramaMeterUnits(view);
        assert.deepEqual(view.cfg.measure(), { distance: 10, units: "米", label: "10 米" });
        both = true;
        assert.deepEqual(view.cfg.measure(), measure());
        assert.equal(view.cfg.altUnits(10, "ft"), "3 m");
        assert.equal(view.cfg.altUnits(10, view.L.units), null);
        restore();
        assert.equal(view.cfg.measure, measure);
        assert.equal(view.cfg.altUnits, altUnits);
        assert.equal(view.L.units, "ft");
    });
});
