const PANEL_ID = "xjzl-show-panel";
const PANEL_ICON = '<path d="M4 9h16v11H4zM4 9l-1-4 15-4 1 4-15 4Zm3-5 3 3m3-4 3 3M8 15h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';

/** 在独立浮窗中显示本模组演出，沿用 Director 的字号、卡片与按钮样式。 */
export function registerDioramaShowPanel(api, shows, currentShow, stopShow) {
  let panel;
  let leadName;
  let opponentName;
  let stopButton;
  let showButtons = new Map();
  let pending = false;
  let lastSelection = "";
  let lastOpponent = "";
  let lastActiveId = null;
  let lastPending = false;

  function refresh() {
    if (!panel?.isConnected) return;
    const selected = canvas?.tokens?.controlled ?? [];
    const valid = selected.length === 1 && !selected[0].document.hidden;
    const name = valid ? selected[0].document.name : "请在战术视图选中一个 Token";
    const targets = [...(game.user.targets ?? [])];
    const opponent = targets.length === 1 && targets[0].id !== selected[0]?.id && !targets[0].document.hidden
      ? targets[0].document.name : "请指定另一名角色为唯一目标";
    const activeId = currentShow();
    if (name === lastSelection && opponent === lastOpponent && activeId === lastActiveId && pending === lastPending) return;
    lastSelection = name;
    lastOpponent = opponent;
    lastActiveId = activeId;
    lastPending = pending;
    leadName.textContent = name;
    if (opponentName) opponentName.textContent = opponent;
    stopButton.style.display = activeId ? "inline-flex" : "none";
    stopButton.disabled = pending;
    for (const [id, button] of showButtons) {
      button.classList.toggle("active", id === activeId);
      button.disabled = pending || !!activeId;
    }
  }

  function close() {
    panel?.remove();
    panel = null;
    leadName = opponentName = stopButton = null;
    showButtons.clear();
    lastSelection = "";
    lastOpponent = "";
    lastActiveId = null;
    api.setPanelButtonOn?.(PANEL_ID, false);
  }

  function open() {
    if (panel?.isConnected) {
      api.toTop?.(panel, { again: true });
      return;
    }
    if (!api.view?.root?.isConnected) return;

    panel = document.createElement("section");
    panel.className = "rd-dock";
    panel.setAttribute("aria-label", "自定义演出");
    Object.assign(panel.style, { right: "24px", top: "64px", width: "460px", maxWidth: "calc(100vw - 24px)", zIndex: "120" });

    const header = document.createElement("header");
    header.className = "rd-dock-head";
    const title = document.createElement("div");
    title.className = "rd-dock-title";
    title.innerHTML = '<i class="fa-solid fa-clapperboard"></i><span>自定义演出</span>';
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "rd-dock-close";
    closeButton.setAttribute("aria-label", "关闭自定义演出面板");
    closeButton.textContent = "×";
    closeButton.addEventListener("click", close);
    header.append(title, closeButton);

    let drag;
    header.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button")) return;
      const bounds = panel.getBoundingClientRect();
      drag = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      header.setPointerCapture(event.pointerId);
    });
    header.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const left = Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, event.clientX - drag.x));
      const top = Math.max(8, Math.min(window.innerHeight - panel.offsetHeight - 8, event.clientY - drag.y));
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.right = "auto";
    });
    const endDrag = () => { drag = null; };
    header.addEventListener("pointerup", endDrag);
    header.addEventListener("pointercancel", endDrag);

    const toolbar = document.createElement("div");
    toolbar.className = "rd-dock-top";
    const target = document.createElement("div");
    target.className = "rd-target-pill";
    target.append(document.createTextNode("登场角色"));
    leadName = document.createElement("b");
    target.appendChild(leadName);
    toolbar.appendChild(target);
    if (shows.some((show) => show.requiresTarget)) {
      const opponent = document.createElement("div");
      opponent.className = "rd-target-pill";
      opponentName = document.createElement("b");
      opponent.append(document.createTextNode("对峙目标"), opponentName);
      toolbar.appendChild(opponent);
    }

    const scroll = document.createElement("div");
    scroll.className = "rd-dock-scroll";
    const section = document.createElement("div");
    section.className = "rd-tab-pane";
    const label = document.createElement("div");
    label.className = "rd-section-label";
    label.textContent = "演出预设";
    section.appendChild(label);

    const grid = document.createElement("div");
    grid.className = "rd-preset-grid";
    showButtons = new Map();
    for (const show of shows) {
      const card = document.createElement("article");
      card.className = "rd-card-box";
      const name = document.createElement("div");
      name.className = "rd-preset-name";
      name.innerHTML = '<i class="fa-solid fa-star"></i>';
      name.append(document.createTextNode(show.name));
      const description = document.createElement("div");
      description.className = "rd-preset-desc";
      description.textContent = show.description;
      const actions = document.createElement("div");
      actions.className = "rd-foot";
      actions.style.padding = "0";

      const playButton = document.createElement("button");
      playButton.type = "button";
      playButton.className = "rd-primary-btn";
      playButton.textContent = "播放演出";
      playButton.addEventListener("click", async () => {
        if (pending || currentShow()) return;
        pending = true;
        refresh();
        try {
          await show.play();
        } catch (error) {
          console.warn("xjzl-diorama-props | 播放演出失败", error);
          ui.notifications.warn(`播放「${show.name}」失败。`);
        } finally {
          pending = false;
          refresh();
        }
      });

      const macroButton = document.createElement("button");
      macroButton.type = "button";
      macroButton.className = "rd-action-btn xjzl-show-copy-macro";
      macroButton.innerHTML = '<i class="fa-regular fa-copy"></i>';
      macroButton.title = "复制宏命令";
      macroButton.setAttribute("aria-label", "复制宏命令");
      macroButton.style.flex = "0 0 40px";
      macroButton.style.padding = "0";
      macroButton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(show.macro);
          ui.notifications.info(`「${show.name}」宏命令已复制。`);
        } catch {
          ui.notifications.info(show.macro);
        }
      });
      actions.append(playButton, macroButton);
      card.append(name, description, actions);
      showButtons.set(show.id, playButton);
      grid.appendChild(card);
    }
    section.appendChild(grid);
    scroll.appendChild(section);

    const footer = document.createElement("footer");
    footer.className = "rd-foot";
    stopButton = document.createElement("button");
    stopButton.type = "button";
    stopButton.className = "rd-action-btn danger";
    stopButton.textContent = "停止演出";
    stopButton.addEventListener("click", stopShow);
    footer.appendChild(stopButton);

    panel.append(header, toolbar, scroll, footer);
    document.body.appendChild(panel);
    api.toTop?.(panel);
    api.setPanelButtonOn?.(PANEL_ID, true);
    refresh();
  }

  api.addPanelButton({
    id: PANEL_ID,
    svg: PANEL_ICON,
    label: "自定义演出",
    gmOnly: true,
    onClick: open,
    onClose: close
  });
  Hooks.on("controlToken", refresh);
  Hooks.on("targetToken", refresh);
  Hooks.on("updateToken", refresh);
  Hooks.on("canvasTearDown", close);
  return { close, refresh };
}
