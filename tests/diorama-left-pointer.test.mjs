import assert from "node:assert/strict";
import test from "node:test";
import { installDioramaLeftPointer } from "../scripts/diorama/diorama-left-pointer.mjs";

test("取消原生图块拖拽时主动释放真实指针捕获", () => {
    const names = ["canvas", "game", "PointerEvent"];
    const previous = new Map(names.map(name => [name, globalThis[name]]));
    const pointerHandlers = new Map();
    const boardEvents = [];
    const features = { move: false, globalMove: false };
    const owner = {
        interactionData: {},
        cancelled: false,
        cancel() { this.cancelled = true; }
    };
    let capturedPointerId = null;
    const releasedPointerIds = [];
    const element = {
        addEventListener(name, callback) {
            if (!pointerHandlers.has(name)) pointerHandlers.set(name, []);
            pointerHandlers.get(name).push(callback);
        },
        setPointerCapture(pointerId) { capturedPointerId = pointerId; },
        hasPointerCapture(pointerId) { return capturedPointerId === pointerId; },
        releasePointerCapture(pointerId) {
            releasedPointerIds.push(pointerId);
            capturedPointerId = null;
        }
    };
    const board = {
        width: 800,
        height: 600,
        dispatchEvent(event) {
            boardEvents.push(event.type);
            if (event.type === "pointerdown" && event.pointerId === 0x40000000) {
                globalThis.canvas.currentMouseManager = owner;
            }
        },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
    };
    const view = {
        canvas: element,
        _xy: () => [100, 120],
        _down() {},
        cfg: { onBoxSelect() {}, onCellClick() {}, onTokenClick() {} },
        renderer: { pick: () => ({ type: "cell", col: 0, row: 0 }) }
    };

    class TestPointerEvent {
        constructor(type, init) { this.type = type; Object.assign(this, init); }
    }

    globalThis.PointerEvent = TestPointerEvent;
    globalThis.game = { activeTool: "tile" };
    globalThis.canvas = {
        ready: true,
        scene: { id: "scene-1" },
        dimensions: { sceneX: 0, sceneY: 0, size: 100 },
        tiles: {},
        activeLayer: null,
        app: { view: board, renderer: { resolution: 1, events: { features } } },
        stage: { toGlobal: point => point },
        currentMouseManager: null
    };
    globalThis.canvas.activeLayer = globalThis.canvas.tiles;

    try {
        const cleanup = installDioramaLeftPointer(view, () => true);
        const down = pointerHandlers.get("pointerdown")?.[0];
        assert.equal(typeof down, "function");
        down({
            button: 0, pointerType: "mouse", isPrimary: true, pointerId: 17,
            stopImmediatePropagation() {}
        });
        assert.equal(capturedPointerId, 17, "拖拽开始后应捕获真实鼠标指针");
        assert.ok(boardEvents.includes("pointerdown"), "应向 Foundry 转发合成图块按下事件");

        cleanup();

        assert.deepEqual(releasedPointerIds, [17]);
        assert.equal(capturedPointerId, null);
        assert.equal(owner.cancelled, true, "Foundry 图块创建手势也应沿原流程取消");
        assert.equal(owner.interactionData.cancelled, true);
    } finally {
        for (const name of names) {
            if (previous.get(name) === undefined) delete globalThis[name];
            else globalThis[name] = previous.get(name);
        }
    }
});

test("原生 Tile 拖放优先使用 Rutz groundSpot 的场景像素 exact", () => {
    const names = ["canvas", "game", "PointerEvent"];
    const previous = new Map(names.map(name => [name, globalThis[name]]));
    const pointerHandlers = new Map();
    const boardEvents = [];
    const features = { move: false, globalMove: false };
    const board = {
        width: 800,
        height: 600,
        dispatchEvent(event) { boardEvents.push(event); },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
    };
    const view = {
        canvas: {
            addEventListener(name, callback) {
                if (!pointerHandlers.has(name)) pointerHandlers.set(name, []);
                pointerHandlers.get(name).push(callback);
            },
            setPointerCapture() {},
            hasPointerCapture: () => false
        },
        _xy: () => [50, 60],
        _down() {},
        cfg: { onBoxSelect() {}, onCellClick() {}, onTokenClick() {} },
        renderer: { pick: () => ({ type: "cell", col: 0, row: 0 }) }
    };
    const pointer = { button: 0, pointerType: "mouse", isPrimary: true, pointerId: 27, clientX: 17, clientY: 19 };
    let spotEvent = null;
    class TestPointerEvent {
        constructor(type, init) { this.type = type; Object.assign(this, init); }
    }

    globalThis.PointerEvent = TestPointerEvent;
    globalThis.game = {
        activeTool: "tile",
        modules: { get: id => id === "rutz-diorama" ? { api: { groundSpot: event => { spotEvent = event; return { exact: { x: 333, y: 444 } }; } } } : null }
    };
    globalThis.canvas = {
        ready: true,
        scene: { id: "scene-offset" },
        dimensions: { sceneX: 35, sceneY: 45, size: 100 },
        tiles: {},
        activeLayer: null,
        app: { view: board, renderer: { resolution: 1, events: { features } } },
        stage: { toGlobal: point => point },
        currentMouseManager: null
    };
    globalThis.canvas.activeLayer = globalThis.canvas.tiles;

    try {
        const cleanup = installDioramaLeftPointer(view, () => true);
        pointer.stopImmediatePropagation = () => {};
        pointerHandlers.get("pointerdown")?.[0](pointer);
        assert.equal(spotEvent, pointer, "Rutz API 应接收原始指针事件");
        assert.equal(boardEvents[0]?.type, "pointermove");
        assert.equal(boardEvents[0]?.clientX, 333);
        assert.equal(boardEvents[0]?.clientY, 444);
        cleanup();
    } finally {
        for (const name of names) {
            if (previous.get(name) === undefined) delete globalThis[name];
            else globalThis[name] = previous.get(name);
        }
    }
});
