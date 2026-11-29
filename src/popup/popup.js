import { detectWebGPUSupport } from "../utils/webgpu-detector.js";
import { MESSAGE_TYPES, DEFAULT_SETTINGS, MODELS, SOURCE_LANGUAGES, sourceLanguageInfo } from "../utils/constants.js";
const webExt = typeof browser !== "undefined" ? browser : chrome;
const masterToggle = document.getElementById("masterToggle");
const statusPill = document.getElementById("statusPill");
const statusText = document.getElementById("statusText");
const gpuBadge = document.getElementById("gpuBadge");
const gpuDeviceName = document.getElementById("gpuDeviceName");
const backendType = document.getElementById("backendType");
const firefoxHelp = document.getElementById("firefoxHelp");
const fontSizeSelect = document.getElementById("fontSizeSelect");
const themeSelect = document.getElementById("themeSelect");
const dualSubtitlesToggle = document.getElementById("dualSubtitlesToggle");
const modelSelect = document.getElementById("modelSelect");
const languageSelect = document.getElementById("languageSelect");
const logoBadge = document.getElementById("logoBadge");
const masterSub = document.getElementById("masterSub");
const dualLabel = document.getElementById("dualLabel");
for (const [name, language] of Object.entries(SOURCE_LANGUAGES)) {
  const option = document.createElement("option");
  option.value = name;
  option.textContent = language.label;
  languageSelect.appendChild(option);
}
const modelName = document.getElementById("modelName");
const healthLine = document.getElementById("healthLine");
const openStudioBtn = document.getElementById("openStudioBtn");
let currentSettings = { ...DEFAULT_SETTINGS };
async function initPopup() {
  const gpuCheck = await detectWebGPUSupport();
  updateGPUStatus(gpuCheck);
  try {
    const response = await webExt.runtime.sendMessage({ type: MESSAGE_TYPES.GET_ENGINE_STATUS });
    if (response) {
      if (response.settings) {
        currentSettings = { ...DEFAULT_SETTINGS, ...response.settings };
        applySettingsToUI(currentSettings);
      }
      if (response.status) {
        updateEngineStatusUI(response.status);
      }
      updateHealthUI(response.health, response.halted);
    }
  } catch (err) {
    console.warn("[Popup] Background engine not ready:", err);
    statusPill.className = "status-pill checking";
    statusText.textContent = "Connecting...";
  }
  setupEventListeners();
  webExt.runtime.onMessage.addListener((message) => {
    if (message && message.type === MESSAGE_TYPES.ENGINE_STATUS_UPDATED && message.status) {
      updateEngineStatusUI(message.status);
    }
  });
}
function updateGPUStatus(gpuCheck) {
  if (gpuCheck.supported) {
    gpuBadge.textContent = "Hardware Active";
    gpuBadge.className = "gpu-badge active";
    const info = gpuCheck.gpuInfo || {};
    gpuDeviceName.textContent = info.description || info.vendor || "WebGPU Adapter Ready";
    backendType.textContent = "WebGPU encoder + CPU decoder";
    firefoxHelp.classList.add("hidden");
  } else {
    gpuBadge.textContent = "Fallback: WASM";
    gpuBadge.className = "gpu-badge warning";
    gpuDeviceName.textContent = gpuCheck.error || "No WebGPU Device";
    backendType.textContent = "CPU (WASM SIMD)";
    if (gpuCheck.isFirefox) {
      firefoxHelp.classList.remove("hidden");
    }
  }
}
function updateEngineStatusUI(status) {
  if (status.isReady) {
    statusPill.className = "status-pill ready";
    statusText.textContent = `Ready (${(status.device || "WebGPU").toUpperCase()})`;
  } else if (status.isInitializing) {
    statusPill.className = "status-pill checking";
    statusText.textContent = status.progress ? `Loading ${status.progress}%` : "Loading Model...";
  } else {
    statusPill.className = "status-pill checking";
    statusText.textContent = "Standby";
  }
  if (status.gpuInfo) {
    gpuDeviceName.textContent = status.gpuInfo.description || status.gpuInfo.vendor || "Hardware Accelerated";
  }
}
function updateHealthUI(health, halted) {
  if (halted) {
    healthLine.textContent = "Stalled: try a smaller model";
    return;
  }
  if (!health || typeof health.load !== "number") {
    healthLine.textContent = "Not measured yet";
    return;
  }
  const pace = `${health.load}x real time`;
  const hint = MODELS[health.suggestion] ? ` (try ${MODELS[health.suggestion].label})` : "";
  if (health.state === "behind") healthLine.textContent = `Falling behind, ${pace}${hint}`;
  else if (health.state === "headroom") healthLine.textContent = `Power to spare, ${pace}${hint}`;
  else healthLine.textContent = `Keeping up, ${pace}`;
}
function updateLanguageUI(settings) {
  const language = sourceLanguageInfo(settings.sourceLanguage);
  languageSelect.value = SOURCE_LANGUAGES[settings.sourceLanguage] ? settings.sourceLanguage : DEFAULT_SETTINGS.sourceLanguage;
  logoBadge.textContent = `${language.code}\u2192EN`;
  masterSub.textContent = `Translates spoken ${language.label} to English`;
  dualLabel.textContent = `Dual Subtitles (Show ${language.code} + EN)`;
}
function updateModelUI(settings) {
  const model = MODELS[settings.modelSize] || MODELS.base;
  modelSelect.value = MODELS[settings.modelSize] ? settings.modelSize : "base";
  modelName.textContent = `Whisper ${model.label} (~${model.downloadMB} MB download)`;
}
function applySettingsToUI(settings) {
  updateModelUI(settings);
  updateLanguageUI(settings);
  masterToggle.checked = !!settings.enabled;
  fontSizeSelect.value = settings.fontSize || "medium";
  themeSelect.value = settings.theme || "dark-glass";
  dualSubtitlesToggle.checked = !!settings.showDualSubtitles;
}
function setupEventListeners() {
  masterToggle.addEventListener("change", () => {
    currentSettings.enabled = masterToggle.checked;
    webExt.runtime.sendMessage({
      type: MESSAGE_TYPES.TOGGLE_EXTENSION,
      enabled: currentSettings.enabled
    });
  });
  fontSizeSelect.addEventListener("change", () => {
    currentSettings.fontSize = fontSizeSelect.value;
    saveAndBroadcastSettings();
  });
  themeSelect.addEventListener("change", () => {
    currentSettings.theme = themeSelect.value;
    saveAndBroadcastSettings();
  });
  languageSelect.addEventListener("change", () => {
    currentSettings.sourceLanguage = languageSelect.value;
    updateLanguageUI(currentSettings);
    saveAndBroadcastSettings();
  });
  modelSelect.addEventListener("change", () => {
    currentSettings.modelSize = modelSelect.value;
    updateModelUI(currentSettings);
    healthLine.textContent = "Not measured yet";
    saveAndBroadcastSettings();
  });
  dualSubtitlesToggle.addEventListener("change", () => {
    currentSettings.showDualSubtitles = dualSubtitlesToggle.checked;
    saveAndBroadcastSettings();
  });
  openStudioBtn.addEventListener("click", () => {
    webExt.runtime.sendMessage({ type: MESSAGE_TYPES.OPEN_DASHBOARD });
    window.close();
  });
  const pinBtn = document.getElementById("pinBtn");
  pinBtn.textContent = currentSettings.pinned ? "Unpin Mini Panel" : "Pin Mini Panel to Page (stays open)";
  pinBtn.addEventListener("click", async () => {
    currentSettings.pinned = !currentSettings.pinned;
    await webExt.runtime.sendMessage({ type: MESSAGE_TYPES.UPDATE_SETTINGS, settings: currentSettings });
    window.close();
  });
}
function saveAndBroadcastSettings() {
  webExt.runtime.sendMessage({
    type: MESSAGE_TYPES.UPDATE_SETTINGS,
    settings: currentSettings
  });
}
document.addEventListener("DOMContentLoaded", initPopup);
