const FEET_UNITS = new Set(["ft", "foot", "feet"]);

function sceneUsesFeet(view) {
    const units = globalThis.canvas?.scene?.grid?.units || view?.cfg?.labels?.units || view?.L?.units;
    return FEET_UNITS.has(String(units ?? "").trim().toLowerCase());
}

function convertFeetText(value) {
    return String(value).replace(/(^|[^a-z])(ft|feet|foot)\b/gi, "$1米");
}

/** 仅将当前 Diorama 视图中的英尺单位标签改为米，不改动任何数值，并可完整撤销。 */
export function installDioramaMeterUnits(view) {
    if (!view?.cfg || !sceneUsesFeet(view)) return () => {};

    const changes = [];
    const replace = (object, key, value) => {
        if (!object) return;
        const descriptor = Object.getOwnPropertyDescriptor(object, key);
        changes.push(() => {
            if (descriptor) Object.defineProperty(object, key, descriptor);
            else delete object[key];
        });
        object[key] = value;
    };
    const replaceFeetLabels = (object, visited = new WeakSet()) => {
        if (!object || typeof object !== "object" || visited.has(object)) return;
        visited.add(object);
        for (const [key, value] of Object.entries(object)) {
            if (typeof value === "string") {
                const converted = convertFeetText(value);
                if (converted !== value) replace(object, key, converted);
            } else if (value && typeof value === "object") replaceFeetLabels(value, visited);
        }
    };

    const cfg = view.cfg;
    // 英尺场景的“米”是系统显示别名。原生双单位开启时让标尺使用真实单位及换算。
    const nativeRuler = () => globalThis.game?.settings?.get?.("rutz-diorama", "rulerBoth") === true;
    if (typeof cfg.altUnits === "function") {
        const altUnits = cfg.altUnits;
        replace(cfg, "altUnits", function xjzlAlternateUnits(distance, units) {
            // 测距无结果时 Rutz 回退到 L.units，不能把显示别名当作真实米制再折算。
            return units === "米" ? null : altUnits.call(this, distance, units);
        });
    }
    if (typeof cfg.measure === "function") {
        const measure = cfg.measure;
        replace(cfg, "measure", function xjzlMeterMeasure(...args) {
            const result = measure.apply(this, args);
            if (!result || typeof result !== "object" || nativeRuler()) return result;
            const next = { ...result };
            if (next.units && FEET_UNITS.has(String(next.units).toLowerCase())) next.units = "米";
            if (typeof next.label === "string") next.label = convertFeetText(next.label);
            return next;
        });
    }

    if (typeof cfg.hoverInfo === "function") {
        const hoverInfo = cfg.hoverInfo;
        replace(cfg, "hoverInfo", function xjzlMeterHoverInfo(...args) {
            const info = hoverInfo.apply(this, args);
            return typeof info === "string" ? convertFeetText(info) : info;
        });
    }

    if (typeof cfg.tokenProvider === "function") {
        const tokenProvider = cfg.tokenProvider;
        replace(cfg, "tokenProvider", function xjzlMeterTokenLabels(...args) {
            const tokens = tokenProvider.apply(this, args);
            if (!Array.isArray(tokens)) return tokens;
            return tokens.map(token => {
                if (!token || typeof token !== "object") return token;
                const label = typeof token.label === "string" ? convertFeetText(token.label) : token.label;
                const name = typeof token.name === "string" ? convertFeetText(token.name) : token.name;
                return label === token.label && name === token.name ? token : { ...token, label, name };
            });
        });
    }

    replaceFeetLabels(cfg.labels);
    replaceFeetLabels(view.L);
    if (cfg.labels && FEET_UNITS.has(String(cfg.labels.units ?? "").toLowerCase())) replace(cfg.labels, "units", "米");
    if (view.L && FEET_UNITS.has(String(view.L.units ?? "").toLowerCase())) replace(view.L, "units", "米");
    return () => {
        for (const restore of changes.reverse()) restore();
    };
}
