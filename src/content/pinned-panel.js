import { MESSAGE_TYPES, FONT_SIZES, MODELS, MODEL_SIZES, SOURCE_LANGUAGES, sourceLanguageInfo } from "../utils/constants.js";
const webExt = typeof browser !== "undefined" ? browser : chrome;
const SIZE_ORDER = ["small", "medium", "large", "xlarge"];
export class PinnedPanel {
  constructor(settings) {
    this.settings = { ...settings };
    this.host = null;
    this.els = {};
    this.lastLatency = null;
    this.health = null;
    this.languageMenuOpen = false;
    this.onOutsidePointer = (e) => {
      if (e.target !== this.host) this.toggleLanguageMenu(false);
    };
    this.onMenuKey = (e) => {
      if (e.key === "Escape") this.toggleLanguageMenu(false);
    };
    this.currentStatusText = "Listening (Ready)";
    this.currentStatusType = "ready";
    this.isCollapsed = false;
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
  }
  mount() {
    if (this.host) return;
    this.host = document.createElement("div");
    this.host.id = "yutranscribe-pinned";
    this.host.style.cssText = "all:initial;position:fixed;top:14px;right:16px;z-index:2147483647;pointer-events:auto;";
    const root = this.host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host {
        all: initial;
        pointer-events: auto;
      }
      .panel-card {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 10px;
        border-radius: 12px;
        background: rgba(11, 15, 25, 0.92);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: #f1f5f9;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        font-size: 11px;
        font-weight: 600;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.12);
        user-select: none;
        cursor: grab;
        transition: opacity 0.2s ease, transform 0.15s ease, background 0.2s ease;
      }
      .panel-card:active {
        cursor: grabbing;
      }
      .panel-card.collapsed .collapsible-item {
        display: none !important;
      }

      .brand-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        background: linear-gradient(135deg, #4f46e5, #06b6d4);
        color: #ffffff;
        padding: 3px 6px;
        border-radius: 6px;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.5px;
        box-shadow: 0 2px 6px rgba(79, 70, 229, 0.4);
      }

      .panel-card {
        position: relative;
      }
      .brand-badge {
        border: none;
        font-family: inherit;
        line-height: 1.2;
        cursor: pointer;
      }
      .brand-badge::after {
        content: "";
        border: 3px solid transparent;
        border-top-color: rgba(255, 255, 255, 0.85);
        margin-top: 3px;
      }
      .brand-badge:hover {
        filter: brightness(1.12);
      }
      .brand-badge:focus-visible {
        outline: 2px solid #a5b4fc;
        outline-offset: 2px;
      }
      .language-menu {
        display: none;
        position: absolute;
        top: calc(100% + 6px);
        left: 0;
        flex-direction: column;
        gap: 2px;
        min-width: 150px;
        padding: 5px;
        border-radius: 10px;
        background: rgba(11, 15, 25, 0.97);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.14);
        cursor: default;
        z-index: 1;
      }
      .language-menu.open {
        display: flex;
      }
      .language-menu.upward {
        top: auto;
        bottom: calc(100% + 6px);
      }
      .language-option {
        all: unset;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 5px 8px;
        border-radius: 6px;
        font-size: 12px;
        font-weight: 500;
        color: #e2e8f0;
        cursor: pointer;
      }
      .language-option:hover,
      .language-option:focus-visible {
        background: rgba(255, 255, 255, 0.12);
      }
      .language-option.selected {
        background: rgba(79, 70, 229, 0.38);
        color: #ffffff;
      }
      .language-code {
        min-width: 20px;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.5px;
        color: #a5b4fc;
      }

      .status-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: rgba(255, 255, 255, 0.06);
        padding: 3px 8px;
        border-radius: 20px;
        font-size: 11px;
        font-weight: 500;
        color: #cbd5e1;
        border: 1px solid rgba(255, 255, 255, 0.08);
        transition: all 0.2s ease;
      }
      .status-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #10b981;
        box-shadow: 0 0 8px #10b981;
        transition: all 0.2s ease;
      }
      .status-dot.speech {
        background: #38ef7d;
        box-shadow: 0 0 10px #38ef7d;
        animation: pulse-ring 0.8s infinite alternate;
      }
      .status-dot.busy {
        background: #fbbf24;
        box-shadow: 0 0 10px #fbbf24;
        animation: pulse-ring 0.6s infinite alternate;
      }
      .status-dot.off {
        background: #ef4444;
        box-shadow: 0 0 6px #ef4444;
      }
      @keyframes pulse-ring {
        0% { transform: scale(0.85); opacity: 0.7; }
        100% { transform: scale(1.25); opacity: 1; }
      }

      .btn {
        all: unset;
        cursor: pointer;
        padding: 4px 8px;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.08);
        color: #e2e8f0;
        font-size: 11px;
        font-weight: 600;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        transition: background 0.15s ease, transform 0.1s ease, color 0.15s ease;
      }
      .btn:hover {
        background: rgba(255, 255, 255, 0.18);
        color: #ffffff;
      }
      .btn:active {
        transform: scale(0.96);
      }

      .btn-power {
        font-weight: 700;
        padding: 4px 10px;
        border-radius: 6px;
      }
      .btn-power.enabled {
        background: rgba(239, 68, 68, 0.18);
        color: #f87171;
        border: 1px solid rgba(239, 68, 68, 0.35);
      }
      .btn-power.enabled:hover {
        background: rgba(239, 68, 68, 0.32);
        color: #ffffff;
      }
      .btn-power.disabled {
        background: rgba(16, 185, 129, 0.2);
        color: #34d399;
        border: 1px solid rgba(16, 185, 129, 0.4);
      }
      .btn-power.disabled:hover {
        background: rgba(16, 185, 129, 0.35);
        color: #ffffff;
      }

      .btn.active {
        background: #4f46e5;
        color: #ffffff;
        box-shadow: 0 2px 6px rgba(79, 70, 229, 0.35);
      }

      .btn-model {
        padding: 3px 6px;
        font-size: 10px;
        font-weight: 500;
        letter-spacing: 0.3px;
        color: #94a3b8;
        background: transparent;
        border: 1px solid rgba(255, 255, 255, 0.1);
      }
      .btn-model.slower {
        color: #fbbf24;
        border-color: rgba(251, 191, 36, 0.45);
      }
      .btn-model.faster {
        color: #34d399;
        border-color: rgba(52, 211, 153, 0.45);
      }

      .latency-badge {
        font-size: 10px;
        font-weight: 600;
        color: #94a3b8;
        min-width: 38px;
        text-align: right;
      }
      .btn-icon {
        padding: 3px 6px;
        font-size: 11px;
        color: #94a3b8;
      }
      .btn-icon:hover {
        color: #ffffff;
      }
    `;
    const panel = document.createElement("div");
    panel.className = "panel-card";
    const badge = document.createElement("button");
    badge.className = "brand-badge";
    badge.setAttribute("aria-haspopup", "listbox");
    badge.setAttribute("aria-expanded", "false");
    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleLanguageMenu();
    });
    const languageMenu = document.createElement("div");
    languageMenu.className = "language-menu";
    languageMenu.setAttribute("role", "listbox");
    languageMenu.setAttribute("aria-label", "Spoken language");
    for (const [name, language] of Object.entries(SOURCE_LANGUAGES)) {
      const option = document.createElement("button");
      option.className = "language-option";
      option.setAttribute("role", "option");
      option.dataset.language = name;
      const code = document.createElement("span");
      code.className = "language-code";
      code.textContent = language.code;
      const label = document.createElement("span");
      label.textContent = language.label;
      option.append(code, label);
      option.addEventListener("click", (e) => {
        e.stopPropagation();
        this.chooseLanguage(name);
      });
      languageMenu.appendChild(option);
    }
    const statusPill = document.createElement("div");
    statusPill.className = "status-pill collapsible-item";
    const statusDot = document.createElement("span");
    statusDot.className = "status-dot";
    const statusLabel = document.createElement("span");
    statusLabel.textContent = this.currentStatusText;
    statusPill.appendChild(statusDot);
    statusPill.appendChild(statusLabel);
    const powerBtn = document.createElement("button");
    powerBtn.className = "btn btn-power";
    powerBtn.title = "Click to Disable or Enable live captions";
    powerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const nextEnabled = !this.settings.enabled;
      webExt.runtime.sendMessage({
        type: MESSAGE_TYPES.TOGGLE_EXTENSION,
        enabled: nextEnabled
      });
    });
    const dualBtn = this.createButton("", "", () => {
      this.pushSettings({ showDualSubtitles: !this.settings.showDualSubtitles });
    });
    dualBtn.className = "btn collapsible-item";
    const smallerBtn = this.createButton("A\u2212", "Decrease subtitle font size", () => this.stepFontSize(-1));
    smallerBtn.className = "btn collapsible-item";
    const largerBtn = this.createButton("A+", "Increase subtitle font size", () => this.stepFontSize(1));
    largerBtn.className = "btn collapsible-item";
    const modelBtn = this.createButton("", "", () => this.onModelClick());
    modelBtn.className = "btn btn-model collapsible-item";
    const latencyEl = document.createElement("span");
    latencyEl.className = "latency-badge collapsible-item";
    latencyEl.title = "Whisper WebGPU inference latency";
    const collapseBtn = document.createElement("button");
    collapseBtn.className = "btn btn-icon";
    collapseBtn.textContent = "\u2013";
    collapseBtn.title = "Minimize HUD";
    collapseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleCollapse();
    });
    const closeBtn = document.createElement("button");
    closeBtn.className = "btn btn-icon";
    closeBtn.textContent = "\u00D7";
    closeBtn.title = "Unpin HUD from page";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.pushSettings({ pinned: false });
    });
    panel.append(
      badge,
      statusPill,
      powerBtn,
      dualBtn,
      smallerBtn,
      largerBtn,
      modelBtn,
      latencyEl,
      collapseBtn,
      closeBtn,
      languageMenu
    );
    root.append(style, panel);
    panel.addEventListener("click", (e) => e.stopPropagation());
    this.els = {
      panel,
      badge,
      languageMenu,
      statusDot,
      statusLabel,
      powerBtn,
      dualBtn,
      smallerBtn,
      largerBtn,
      modelBtn,
      latencyEl,
      collapseBtn
    };
    this.setupDragHandler(panel);
    (document.fullscreenElement || document.documentElement).appendChild(this.host);
    this.render();
  }
  createButton(label, title, onClick) {
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }
  setupDragHandler(panel) {
    panel.addEventListener("mousedown", (e) => {
      if (this.languageMenuOpen && !e.target.closest(".language-menu, .brand-badge")) this.toggleLanguageMenu(false);
      if (e.target.closest("button, .language-menu")) return;
      this.isDragging = true;
      const rect = this.host.getBoundingClientRect();
      this.dragStartX = e.clientX - rect.left;
      this.dragStartY = e.clientY - rect.top;
      this.host.style.transition = "none";
      e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!this.isDragging || !this.host) return;
      let newX = e.clientX - this.dragStartX;
      let newY = e.clientY - this.dragStartY;
      const maxX = window.innerWidth - this.host.offsetWidth - 8;
      const maxY = window.innerHeight - this.host.offsetHeight - 8;
      newX = Math.max(8, Math.min(maxX, newX));
      newY = Math.max(8, Math.min(maxY, newY));
      this.host.style.left = `${newX}px`;
      this.host.style.top = `${newY}px`;
      this.host.style.right = "auto";
    });
    window.addEventListener("mouseup", () => {
      if (this.isDragging) {
        this.isDragging = false;
        if (this.host) this.host.style.transition = "opacity 0.2s ease, transform 0.15s ease";
      }
    });
  }
  toggleCollapse() {
    this.isCollapsed = !this.isCollapsed;
    if (this.els.panel) {
      this.els.panel.classList.toggle("collapsed", this.isCollapsed);
    }
    if (this.els.collapseBtn) {
      this.els.collapseBtn.textContent = this.isCollapsed ? "+" : "\u2013";
      this.els.collapseBtn.title = this.isCollapsed ? "Expand HUD" : "Minimize HUD";
    }
  }
  stepFontSize(delta) {
    const i = SIZE_ORDER.indexOf(this.settings.fontSize || "medium");
    const next = SIZE_ORDER[Math.max(0, Math.min(SIZE_ORDER.length - 1, i + delta))];
    this.pushSettings({ fontSize: next });
  }
  toggleLanguageMenu(open = !this.languageMenuOpen) {
    const menu = this.els.languageMenu;
    if (!menu || open === this.languageMenuOpen) return;
    this.languageMenuOpen = open;
    menu.classList.toggle("open", open);
    this.els.badge.setAttribute("aria-expanded", String(open));
    if (open) {
      menu.classList.remove("upward");
      if (menu.getBoundingClientRect().bottom > window.innerHeight - 8) menu.classList.add("upward");
      document.addEventListener("mousedown", this.onOutsidePointer, true);
      document.addEventListener("keydown", this.onMenuKey, true);
    } else {
      document.removeEventListener("mousedown", this.onOutsidePointer, true);
      document.removeEventListener("keydown", this.onMenuKey, true);
    }
  }
  chooseLanguage(name) {
    this.toggleLanguageMenu(false);
    if (!SOURCE_LANGUAGES[name] || name === this.settings.sourceLanguage) return;
    this.settings.sourceLanguage = name;
    this.renderLanguage();
    this.pushSettings({ sourceLanguage: name });
  }
  renderLanguage() {
    const language = sourceLanguageInfo(this.settings.sourceLanguage);
    if (this.els.badge) {
      this.els.badge.textContent = `${language.code}\u2192EN`;
      this.els.badge.title = `Spoken language: ${language.label}. Click to change.`;
    }
    if (this.els.languageMenu) {
      for (const option of this.els.languageMenu.children) {
        const selected = SOURCE_LANGUAGES[option.dataset.language] === language;
        option.classList.toggle("selected", selected);
        option.setAttribute("aria-selected", String(selected));
      }
    }
    if (this.els.dualBtn) {
      this.els.dualBtn.textContent = `${language.code}+EN`;
      this.els.dualBtn.title = `Toggle Dual Subtitles (${language.label} transcription + English translation)`;
    }
  }
  setHealth(health) {
    this.health = health;
    this.renderModel();
  }
  suggestedModel() {
    const size = this.settings.modelSize || "base";
    const health = this.health;
    if (!health || health.modelSize !== size || !MODELS[health.suggestion]) return null;
    return health.suggestion;
  }
  onModelClick() {
    const size = this.settings.modelSize || "base";
    const next = this.suggestedModel() || MODEL_SIZES[(MODEL_SIZES.indexOf(size) + 1) % MODEL_SIZES.length];
    this.health = null;
    this.pushSettings({ modelSize: next });
  }
  renderModel() {
    const btn = this.els.modelBtn;
    if (!btn) return;
    const size = MODELS[this.settings.modelSize] ? this.settings.modelSize : "base";
    const model = MODELS[size];
    const suggestion = this.suggestedModel();
    const health = this.health;
    const load = health && health.modelSize === size && typeof health.load === "number" ? ` Load: ${health.load}x real time.` : "";
    const cpuOnly = health && health.backend === "wasm" ? " No WebGPU: running on the CPU, so captions will lag." : "";
    const dual = this.settings.showDualSubtitles ? " Dual subtitles double the work; turning them off also helps." : "";
    btn.classList.remove("slower", "faster");
    if (suggestion) {
      const target = MODELS[suggestion];
      const goingDown = MODEL_SIZES.indexOf(suggestion) < MODEL_SIZES.indexOf(size);
      btn.textContent = `try ${suggestion}`;
      btn.classList.add(goingDown ? "slower" : "faster");
      btn.title = goingDown ? `Captions are falling behind on this machine.${load}${cpuOnly}${dual} Click to switch to the faster ${target.label} model (${target.downloadMB} MB download the first time).` : `This machine has power to spare.${load} Click to try the more accurate ${target.label} model (${target.downloadMB} MB download the first time).`;
    } else {
      const next = MODELS[MODEL_SIZES[(MODEL_SIZES.indexOf(size) + 1) % MODEL_SIZES.length]];
      btn.textContent = size;
      btn.title = `Model: ${model.label} (${model.note}).${load}${cpuOnly} Click to switch to ${next.label} (${next.downloadMB} MB download the first time).`;
    }
  }
  pushSettings(partial) {
    webExt.runtime.sendMessage({
      type: MESSAGE_TYPES.UPDATE_SETTINGS,
      settings: { ...this.settings, ...partial }
    });
  }
  update(settings) {
    this.settings = { ...this.settings, ...settings };
    this.render();
  }
  setStatus(text, type = "ready") {
    this.currentStatusText = text;
    this.currentStatusType = type;
    if (!this.els.statusLabel || !this.els.statusDot) return;
    this.els.statusLabel.textContent = text;
    this.els.statusDot.className = `status-dot ${type}`;
  }
  setLatency(ms) {
    this.lastLatency = ms;
    if (this.els.latencyEl) {
      this.els.latencyEl.textContent = ms != null ? `${ms}ms` : "";
    }
  }
  render() {
    if (!this.els.powerBtn) return;
    const isEnabled = !!this.settings.enabled;
    if (isEnabled) {
      this.els.powerBtn.textContent = "Disable";
      this.els.powerBtn.className = "btn btn-power enabled";
      this.els.powerBtn.title = "Click to Disable live captions";
      if (this.currentStatusType === "off") {
        this.setStatus("Listening (Ready)", "ready");
      }
    } else {
      this.els.powerBtn.textContent = "Enable";
      this.els.powerBtn.className = "btn btn-power disabled";
      this.els.powerBtn.title = "Click to Enable live captions";
      this.setStatus("Disabled", "off");
    }
    if (this.els.dualBtn) {
      this.els.dualBtn.classList.toggle("active", !!this.settings.showDualSubtitles);
    }
    if (this.els.smallerBtn) {
      this.els.smallerBtn.title = `Current size: ${FONT_SIZES[this.settings.fontSize] || "20px"}`;
    }
    this.renderModel();
    this.renderLanguage();
    this.setStatus(this.currentStatusText, this.currentStatusType);
    this.setLatency(this.lastLatency);
  }
  reparent() {
    if (!this.host) return;
    const target = document.fullscreenElement || document.documentElement;
    if (this.host.parentNode !== target) target.appendChild(this.host);
  }
  unmount() {
    this.toggleLanguageMenu(false);
    if (this.host) this.host.remove();
    this.host = null;
    this.els = {};
  }
}
