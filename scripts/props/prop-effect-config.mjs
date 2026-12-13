import { MODULE_ID, readAppearance } from "./props-data.mjs";
import { EFFECTS, effectOptions, emitterKind, hasChimney } from "./prop-particles.mjs";
import { propState, propActions } from "./prop-motion.mjs";

/** 在原生图块表单内编辑特效和道具状态，不向未使用特效的普通图块补写默认值。 */
export function appendEffectConfig(root, tile) {
  if (!game.user?.isGM || !root.querySelector || root.querySelector(".xjzl-tile-effects")) return;
  const tab = root.querySelector('.tab[data-tab="basic"], .tab[data-tab="appearance"], .tab[data-tab="position"]')
    ?? root.querySelector(".tab") ?? root.querySelector("form") ?? root;
  const fx = effectOptions(tile,readAppearance(tile)?.shape);
  const state = propState(tile);
  const details = document.createElement("details");
  details.className = "xjzl-tile-effects";
  details.open = Boolean(emitterKind(tile) || state);
  const summary = document.createElement("summary");
  summary.textContent = state ? "道具状态与环境特效" : "局部环境特效" + (fx ? " · "+EFFECTS[fx.kind].name : "");
  details.append(summary);
  function field(label,key,control) {
    const row = document.createElement("label");
    row.className = "form-group";
    const title = document.createElement("span");
    title.textContent = label;
    control.name = "flags."+MODULE_ID+"."+key;
    row.append(title,control);
    details.append(row);
    return control;
  }
  function select(label,key,items,value) {
    const control = document.createElement("select");
    for(const [id,name] of items) control.add(new Option(name,id,false,id===value));
    return field(label,key,control);
  }
  if (state) {
    const motion = select("道具状态","motion",propActions(tile).map(({id,name})=>[id,name]),state);
    // 避免仅调整尺寸时把过期状态写回，也保留旧灯笼的默认窗色。
    const name = motion.name;
    motion.removeAttribute("name");
    motion.addEventListener("change",()=>{ motion.name = motion.value === state ? "" : name; });
  }
  const kind = select("粒子类型","fx.kind",[["off","关闭"],...Object.entries(EFFECTS).map(([id,s])=>[id,s.name])],fx?.kind ?? "off");
  const fields = document.createElement("fieldset");
  const origin = hasChimney(tile) ? select("青烟起点", "fx.origin",
    [["chimney","烟囱口"],["base","图块底部"]], tile.flags[MODULE_ID]?.fx?.origin ?? "chimney") : null;
  if (origin) fields.append(origin.parentElement);
  const color = field("颜色","fx.color", document.createElement("input"));
  color.type = "color";
  color.value = fx?.color ?? "#ffffff";
  fields.append(color.parentElement);
  for(const [key,label,min,max,step,initial] of [
    ["density","密度 %",10,250,1,100], ["speed","速度倍率",.1,4,.1,1],
    ["wind","横风强度",-3,3,.1,1], ["height","高度（格，0 自动）",0,20,.01,0],
    ["offset","底部抬高（格）",0,20,.01,0]
  ]) {
    const input = field(label,"fx."+key,document.createElement("input"));
    Object.assign(input,{type:"number",min,max,step,value:fx?.[key] ?? initial});
    input.dataset.dtype = "Number";
    fields.append(input.parentElement);
  }
  details.append(fields);
  function refresh() {
    if (origin) origin.parentElement.hidden = origin.disabled = kind.value !== "smoke";
    fields.hidden = fields.disabled = kind.value === "off";
    if (!state) summary.textContent = "局部环境特效" + (EFFECTS[kind.value] ? " · "+EFFECTS[kind.value].name : "");
    if (!fx && kind.value === "off") kind.removeAttribute("name");
    else kind.name = "flags."+MODULE_ID+".fx.kind";
  }
  kind.addEventListener("change",()=>{
    if (EFFECTS[kind.value]) color.value = EFFECTS[kind.value].color;
    refresh();
  });
  refresh();
  tab.append(details);
}
