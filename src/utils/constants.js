export const MODELS = {
  tiny: {
    id: "onnx-community/whisper-tiny",
    revision: "ff4177021cc41f7db950912b73ea4fdf7d01d8e7",
    decoderDtype: "fp32",
    downloadMB: 150,
    label: "Tiny",
    note: "fastest, least accurate"
  },
  base: {
    id: "onnx-community/whisper-base",
    revision: "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c",
    decoderDtype: "fp32",
    downloadMB: 290,
    label: "Base",
    note: "balanced"
  },
  small: {
    id: "onnx-community/whisper-small",
    revision: "36050c46d777d46dc4b5f43f6d90574fc38f8732",
    decoderDtype: "q8",
    downloadMB: 510,
    label: "Small",
    note: "most accurate, needs a fast machine"
  }
};
export const MODEL_SIZES = Object.keys(MODELS);
export const SOURCE_LANGUAGES = {
  russian: { code: "RU", label: "Russian" },
  german: { code: "DE", label: "German" },
  spanish: { code: "ES", label: "Spanish" },
  italian: { code: "IT", label: "Italian" },
  portuguese: { code: "PT", label: "Portuguese" }
};
export const DEFAULT_SOURCE_LANGUAGE = "russian";
export function sourceLanguageInfo(name) {
  return SOURCE_LANGUAGES[name] || SOURCE_LANGUAGES[DEFAULT_SOURCE_LANGUAGE];
}
export const DEFAULT_MODEL_SIZE = "base";
export const VAD_MODEL_ID = "onnx-community/silero-vad";
export const VAD_MODEL_REVISION = "e71cae966052b992a7eca6b17738916ce0eca4ec";
export const TARGET_SAMPLE_RATE = 16e3;
export const MAX_STREAM_BATCH_SAMPLES = TARGET_SAMPLE_RATE * 2;
export const MIN_CHUNK_SAMPLES = TARGET_SAMPLE_RATE * 0.2;
export const MAX_CHUNK_SAMPLES = TARGET_SAMPLE_RATE * 30;
export const MAX_CAPTION_HOLD_SECONDS = 10;
export const MESSAGE_TYPES = {
  CHECK_WEBGPU: "CHECK_WEBGPU",
  GET_ENGINE_STATUS: "GET_ENGINE_STATUS",
  INIT_ENGINE: "INIT_ENGINE",
  ENGINE_STATUS_UPDATED: "ENGINE_STATUS_UPDATED",
  GET_ENGINE_DIAGNOSTICS: "GET_ENGINE_DIAGNOSTICS",
  BENCHMARK_ENGINE: "BENCHMARK_ENGINE",
  TEST_FAULT: "TEST_FAULT",
  PROCESS_AUDIO_CHUNK: "PROCESS_AUDIO_CHUNK",
  STREAM_AUDIO: "STREAM_AUDIO",
  STREAM_STATE: "STREAM_STATE",
  SUBTITLE_GENERATED: "SUBTITLE_GENERATED",
  CLEAR_SUBTITLES: "CLEAR_SUBTITLES",
  TOGGLE_EXTENSION: "TOGGLE_EXTENSION",
  GET_EXTENSION_STATE: "GET_EXTENSION_STATE",
  UPDATE_SETTINGS: "UPDATE_SETTINGS",
  OPEN_DASHBOARD: "OPEN_DASHBOARD",
  MEDIA_ACTIVE: "MEDIA_ACTIVE",
  PING: "PING"
};
export const DEFAULT_SETTINGS = {
  enabled: true,
  sourceLanguage: DEFAULT_SOURCE_LANGUAGE,
  targetLanguage: "english",
  task: "translate",
  showDualSubtitles: false,
  fontSize: "medium",
  theme: "dark-glass",
  chunkTargetSeconds: 5,
  chunkMaxSeconds: 8,
  captionHoldSeconds: MAX_CAPTION_HOLD_SECONDS,
  preferWebGPU: true,
  modelSize: DEFAULT_MODEL_SIZE,
  pinned: true
};
export const FONT_SIZES = {
  small: "16px",
  medium: "20px",
  large: "26px",
  xlarge: "32px"
};
export const THEMES = ["dark-glass", "high-contrast-yellow", "pure-white"];
const isBool = (v) => typeof v === "boolean";
const oneOf = (list) => (v) => typeof v === "string" && list.includes(v);
const inRange = (min, max) => (v) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const SETTING_VALIDATORS = {
  enabled: isBool,
  sourceLanguage: oneOf(Object.keys(SOURCE_LANGUAGES)),
  targetLanguage: oneOf(["english"]),
  task: oneOf(["translate", "transcribe"]),
  showDualSubtitles: isBool,
  fontSize: oneOf(Object.keys(FONT_SIZES)),
  theme: oneOf(THEMES),
  chunkTargetSeconds: inRange(2, 15),
  chunkMaxSeconds: inRange(3, 25),
  captionHoldSeconds: inRange(1, MAX_CAPTION_HOLD_SECONDS),
  preferWebGPU: isBool,
  modelSize: oneOf(MODEL_SIZES),
  pinned: isBool
};
export function sanitizeSettings(input) {
  const clean = {};
  if (!input || typeof input !== "object") return clean;
  for (const key of Object.keys(SETTING_VALIDATORS)) {
    if (Object.prototype.hasOwnProperty.call(input, key) && SETTING_VALIDATORS[key](input[key])) {
      clean[key] = input[key];
    }
  }
  return clean;
}
