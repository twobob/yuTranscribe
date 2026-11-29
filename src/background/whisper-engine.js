import { pipeline, env } from "@huggingface/transformers";
import { detectWebGPUSupport } from "../utils/webgpu-detector.js";
import { DEFAULT_MODEL_SIZE, DEFAULT_SOURCE_LANGUAGE, MODELS } from "../utils/constants.js";
import { cleanCaption, isBlank } from "./caption-filter.js";
import { EngineHealth } from "./engine-health.js";
const INIT_RETRY_COOLDOWN_MS = 15e3;
const MAX_CONSECUTIVE_FAILURES = 3;
const MAX_GPU_REBUILDS = 2;
const MAX_QUEUED_CHUNKS = 3;
const MAX_QUEUE_WAIT_MS = 2e4;
const PROGRESS_NOTIFY_INTERVAL_MS = 250;
const RECENT_RESULTS_KEPT = 60;
const MIN_SPEECH_SECONDS = 0.3;
const REPEAT_WINDOW_MS = 2e4;
const SOFT_RESTART_WINDOW_MS = 5 * 6e4;
const HYBRID_DEVICE = { encoder_model: "webgpu", decoder_model_merged: "wasm" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export class WhisperEngine {
  constructor() {
    this.modelSize = DEFAULT_MODEL_SIZE;
    this.pipelineInstance = null;
    this.initPromise = null;
    this.isInitializing = false;
    this.isReady = false;
    this.device = "unknown";
    this.gpuInfo = null;
    this.loadingProgress = 0;
    this.loadingStatus = "Uninitialized";
    this.lastProgressAt = 0;
    this.lastInitError = null;
    this.lastInitFailureAt = 0;
    this.webgpuDisabled = false;
    this.gpuRebuilds = 0;
    this.consecutiveFailures = 0;
    this.lastSoftRestartAt = 0;
    this.lastProgressNotifyAt = 0;
    this.processingQueue = [];
    this.isProcessing = false;
    this.inflight = null;
    this.health = new EngineHealth();
    this.stats = { processed: 0, failed: 0, dropped: 0, filtered: 0, noSpeech: 0, softRestarts: 0, audioSeconds: 0, latencyMs: 0 };
    this.detector = null;
    this.lastCaption = { text: "", at: 0 };
    this.recent = [];
    this.lastAudio = null;
    this.override = null;
    this.fault = null;
    this.onProgress = null;
    this.onSubtitle = null;
    this.onFatal = null;
    this.setupEnvironment();
  }
  get model() {
    return MODELS[this.modelSize];
  }
  get modelId() {
    return this.model.id;
  }
  setupEnvironment() {
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    const rt = (typeof browser !== "undefined" ? browser : chrome).runtime;
    env.backends.onnx.wasm.wasmPaths = rt.getURL("wasm/");
    env.backends.onnx.wasm.proxy = false;
    env.backends.onnx.wasm.numThreads = 1;
  }
  notifyProgress(force = false) {
    this.lastProgressAt = Date.now();
    if (!this.onProgress) return;
    const now = Date.now();
    if (!force && now - this.lastProgressNotifyAt < PROGRESS_NOTIFY_INTERVAL_MS) return;
    this.lastProgressNotifyAt = now;
    try {
      this.onProgress({
        status: this.loadingStatus,
        progress: this.loadingProgress,
        device: this.device
      });
    } catch (err) {
      console.warn("[WhisperEngine] Progress listener failed:", err);
    }
  }
  async setModel(size) {
    if (!MODELS[size] || size === this.modelSize) return;
    this.modelSize = size;
    this.health.reset();
    this.lastInitError = null;
    for (const item of this.processingQueue.splice(0)) {
      item.reject(new Error("Model changed"));
    }
    if (this.initPromise) {
      try {
        await this.initPromise;
      } catch (e) {
      }
    }
    for (let waited = 0; this.isProcessing && waited < 3e4; waited += 50) await sleep(50);
    if (this.pipelineInstance || this.isReady) await this.reset(false);
    this.loadingProgress = 0;
    this.loadingStatus = "Uninitialized";
    this.notifyProgress(true);
  }
  init(preferWebGPU = true) {
    if (this.isReady) {
      return Promise.resolve({ success: true, device: this.device, gpuInfo: this.gpuInfo });
    }
    if (this.initPromise) return this.initPromise;
    if (this.lastInitError && Date.now() - this.lastInitFailureAt < INIT_RETRY_COOLDOWN_MS) {
      return Promise.reject(this.lastInitError);
    }
    this.initPromise = this.load(preferWebGPU).finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }
  async load(preferWebGPU) {
    const size = this.modelSize;
    const dtype = { encoder_model: "fp32", decoder_model_merged: this.model.decoderDtype };
    this.isInitializing = true;
    this.loadingProgress = 0;
    this.loadingStatus = "Checking WebGPU Support...";
    this.notifyProgress(true);
    try {
      const gpuCheck = await detectWebGPUSupport();
      const useWebGPU = preferWebGPU && gpuCheck.supported && !this.webgpuDisabled;
      this.override = await this.readOverride();
      if (this.override) {
        await this.createPipeline("custom", this.override.device, this.override.dtype);
        this.gpuInfo = gpuCheck.gpuInfo;
      } else if (useWebGPU) {
        try {
          await this.createPipeline("webgpu", HYBRID_DEVICE, dtype);
          this.gpuInfo = gpuCheck.gpuInfo;
        } catch (err) {
          console.warn("[WhisperEngine] WebGPU pipeline failed, retrying on WASM:", err);
          this.webgpuDisabled = true;
          this.gpuInfo = null;
          await this.createPipeline("wasm", "wasm", dtype);
        }
      } else {
        if (preferWebGPU && !gpuCheck.supported) {
          console.warn("[WhisperEngine] WebGPU not available, using WASM:", gpuCheck.error || gpuCheck.recommendation);
        }
        this.gpuInfo = null;
        await this.createPipeline("wasm", "wasm", dtype);
      }
      await this.warmUp();
      if (size !== this.modelSize) {
        const stale = this.pipelineInstance;
        this.pipelineInstance = null;
        if (stale && typeof stale.dispose === "function") stale.dispose().catch(() => {
        });
        throw new Error("Model changed during loading");
      }
      this.isReady = true;
      this.lastInitError = null;
      this.consecutiveFailures = 0;
      this.loadingProgress = 100;
      this.loadingStatus = `Ready (${this.device.toUpperCase()})`;
      return { success: true, device: this.device, gpuInfo: this.gpuInfo };
    } catch (err) {
      console.error("[WhisperEngine] Initialization error:", err);
      this.isReady = false;
      this.pipelineInstance = null;
      if (size === this.modelSize) {
        this.lastInitError = err instanceof Error ? err : new Error(String(err));
        this.lastInitFailureAt = Date.now();
        this.loadingStatus = `Error: ${this.lastInitError.message}`;
      }
      throw err;
    } finally {
      this.isInitializing = false;
      this.notifyProgress(true);
    }
  }
  async readOverride() {
    try {
      const api = typeof browser !== "undefined" ? browser : chrome;
      const { engineOverride } = await api.storage.local.get("engineOverride");
      if (engineOverride && engineOverride.device && engineOverride.dtype) return engineOverride;
    } catch (e) {
    }
    return null;
  }
  async createPipeline(label, device, dtype) {
    this.device = label;
    this.deviceDetail = device;
    if (this.detector) this.detector.load();
    this.loadingStatus = `Loading ${this.model.label} model on ${label.toUpperCase()}...`;
    this.notifyProgress(true);
    this.pipelineInstance = await pipeline(
      "automatic-speech-recognition",
      this.model.id,
      {
        device,
        dtype,
        revision: this.model.revision,
        progress_callback: (progressData) => {
          if (progressData.status === "progress") {
            this.loadingProgress = Math.round(progressData.progress || 0);
            this.loadingStatus = `Downloading ${progressData.file || "model"}: ${this.loadingProgress}%`;
          } else if (progressData.status === "done") {
            this.loadingStatus = `Loaded ${progressData.file || "component"}`;
          } else if (progressData.status === "initiate") {
            this.loadingStatus = `Fetching ${progressData.file || "model files"}...`;
          }
          this.notifyProgress();
        }
      }
    );
  }
  async warmUp() {
    this.loadingStatus = "Warming up...";
    this.notifyProgress(true);
    try {
      await this.pipelineInstance(new Float32Array(16e3), {
        language: "russian",
        task: "translate",
        return_timestamps: false,
        max_new_tokens: 1
      });
    } catch (err) {
      console.warn("[WhisperEngine] Warm-up inference failed:", err);
    }
  }
  async reset(disableWebGPU) {
    const broken = this.pipelineInstance;
    this.pipelineInstance = null;
    this.isReady = false;
    this.consecutiveFailures = 0;
    this.health.clearBlankStreak();
    if (disableWebGPU) this.webgpuDisabled = true;
    this.loadingStatus = "Restarting engine...";
    this.notifyProgress(true);
    if (broken && typeof broken.dispose === "function") {
      try {
        await broken.dispose();
      } catch (err) {
        console.warn("[WhisperEngine] Error disposing pipeline:", err);
      }
    }
  }
  dropItem(item, reason) {
    this.stats.dropped += 1;
    this.health.recordDrop();
    item.reject(new Error(reason));
  }
  async queueAudio(audioFloat32Array, options = {}) {
    if (!this.isReady) {
      await this.init(options.preferWebGPU ?? true);
    }
    return new Promise((resolve, reject) => {
      if (this.processingQueue.length >= MAX_QUEUED_CHUNKS) {
        this.dropItem(this.processingQueue.shift(), "Dropped audio chunk to keep real-time synchronization");
      }
      this.processingQueue.push({
        audio: audioFloat32Array,
        options,
        resolve,
        reject,
        queuedAt: Date.now(),
        queuedPerf: performance.now()
      });
      this.processNextInQueue();
    });
  }
  async infer(audio, options) {
    if (this.fault && this.fault.remaining > 0) {
      this.fault.remaining -= 1;
      if (this.fault.kind === "hang") return new Promise(() => {
      });
      if (this.fault.kind === "fail") throw new Error("Simulated inference failure");
      if (this.fault.kind === "blank") return { text: "" };
    }
    return this.pipelineInstance(audio, options);
  }
  async processNextInQueue() {
    if (this.isProcessing || this.processingQueue.length === 0) {
      return;
    }
    this.isProcessing = true;
    const item = this.processingQueue.shift();
    const startTime = performance.now();
    let ranInference = false;
    try {
      if (startTime - item.queuedPerf > MAX_QUEUE_WAIT_MS) {
        this.dropItem(item, "Dropped audio chunk that waited too long");
        return;
      }
      this.lastAudio = item.audio;
      if (!this.isReady || !this.pipelineInstance) {
        await this.init(item.options.preferWebGPU ?? true);
      }
      this.inflight = { startedAt: Date.now() };
      const sourceLanguage = item.options.sourceLanguage || DEFAULT_SOURCE_LANGUAGE;
      const showDual = item.options.showDualSubtitles || false;
      const seconds = item.audio.length / 16e3;
      let speechConfirmed = item.options.speechChecked === true;
      if (!speechConfirmed && this.detector && await this.detector.load()) {
        const speech = await this.detector.speechSeconds(item.audio);
        if (speech < MIN_SPEECH_SECONDS) {
          this.stats.noSpeech += 1;
          item.resolve({ text: "", originalText: "", latencyMs: Math.round(performance.now() - startTime), device: this.device, timestamp: Date.now(), skipped: "no-speech" });
          return;
        }
        speechConfirmed = true;
      }
      ranInference = true;
      const maxNewTokens = Math.min(220, Math.ceil(seconds * 12) + 24);
      const translationResult = await this.infer(item.audio, {
        language: sourceLanguage,
        task: "translate",
        return_timestamps: false,
        max_new_tokens: maxNewTokens
      });
      const rawText = (translationResult.text || "").trim();
      let originalText = "";
      let translatedText = cleanCaption(rawText);
      if (translatedText) {
        const key = translatedText.toLowerCase();
        const now = Date.now();
        if (key === this.lastCaption.text && now - this.lastCaption.at < REPEAT_WINDOW_MS) translatedText = "";
        this.lastCaption = { text: key, at: now };
      }
      if (showDual && translatedText.length > 0) {
        try {
          const transcriptionResult = await this.infer(item.audio, {
            language: sourceLanguage,
            task: "transcribe",
            return_timestamps: false,
            max_new_tokens: maxNewTokens
          });
          originalText = cleanCaption(transcriptionResult.text || "");
        } catch (e) {
          console.warn("[WhisperEngine] Dual transcription error:", e);
        }
      }
      this.consecutiveFailures = 0;
      const latencyMs = Math.round(performance.now() - startTime);
      this.stats.processed += 1;
      this.stats.audioSeconds += seconds;
      this.stats.latencyMs += latencyMs;
      if (!translatedText) this.stats.filtered += 1;
      this.health.recordResult({ audioSeconds: seconds, latencyMs, blank: isBlank(rawText), speechConfirmed });
      this.recent.push({
        at: Date.now(),
        audioSeconds: Math.round(seconds * 100) / 100,
        latencyMs,
        waitMs: Math.round(startTime - item.queuedPerf),
        rawText,
        text: translatedText,
        originalText
      });
      if (this.recent.length > RECENT_RESULTS_KEPT) this.recent.shift();
      const result = {
        text: translatedText,
        originalText,
        latencyMs,
        device: this.device,
        timestamp: Date.now()
      };
      item.resolve(result);
      if (this.onSubtitle && translatedText.length > 0) {
        this.onSubtitle(result);
      }
      if (this.health.blankStreakExceeded) await this.recoverFromBlankOutput();
    } catch (err) {
      console.error("[WhisperEngine] Inference error:", err);
      this.stats.failed += 1;
      item.reject(err);
      if (ranInference) {
        this.consecutiveFailures += 1;
        if (this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) await this.recoverFromFailures();
      }
    } finally {
      this.inflight = null;
      this.isProcessing = false;
      setTimeout(() => this.processNextInQueue(), 10);
    }
  }
  async recoverFromFailures() {
    this.stats.softRestarts += 1;
    if (this.device === "webgpu" && this.gpuRebuilds < MAX_GPU_REBUILDS) {
      this.gpuRebuilds += 1;
      console.warn("[WhisperEngine] Repeated failures, rebuilding the pipeline on WebGPU");
      await this.reset(false);
    } else if (this.device === "webgpu") {
      console.warn("[WhisperEngine] WebGPU keeps failing, moving to the CPU");
      await this.reset(true);
    } else if (this.onFatal) {
      this.onFatal("The model keeps failing");
    } else {
      await this.reset(false);
    }
  }
  async recoverFromBlankOutput() {
    const now = Date.now();
    const repeated = now - this.lastSoftRestartAt < SOFT_RESTART_WINDOW_MS;
    this.lastSoftRestartAt = now;
    this.stats.softRestarts += 1;
    if (repeated && this.onFatal) {
      this.onFatal("The model stopped producing text");
      return;
    }
    console.warn("[WhisperEngine] The model stopped producing text, rebuilding the pipeline");
    await this.reset(false);
  }
  injectFault(kind, count = 1) {
    this.fault = kind ? { kind, remaining: count } : null;
  }
  getHealth() {
    return {
      ...this.health.snapshot(this.modelSize),
      modelSize: this.modelSize,
      backend: this.device,
      hangLimitMs: this.health.hangLimitMs()
    };
  }
  async benchmark() {
    if (!this.isReady || !this.lastAudio) throw new Error("Nothing to benchmark yet");
    const out = { audioSeconds: this.lastAudio.length / 16e3, device: this.device, runs: [] };
    for (const maxNewTokens of [1, 1, 12, 12, 40, 40]) {
      const t0 = performance.now();
      const res = await this.pipelineInstance(this.lastAudio, {
        language: "russian",
        task: "translate",
        return_timestamps: false,
        max_new_tokens: maxNewTokens
      });
      out.runs.push({ maxNewTokens, ms: Math.round(performance.now() - t0), chars: (res.text || "").length });
    }
    return out;
  }
  getDiagnostics() {
    return { status: this.getStatus(), stats: { ...this.stats }, health: this.getHealth(), recent: this.recent.slice() };
  }
  getStatus() {
    return {
      isReady: this.isReady,
      isInitializing: this.isInitializing,
      device: this.device,
      model: this.modelId,
      modelSize: this.modelSize,
      status: this.loadingStatus,
      progress: this.loadingProgress,
      gpuInfo: this.gpuInfo,
      queueLength: this.processingQueue.length,
      isProcessing: this.isProcessing
    };
  }
}
export const whisperEngine = new WhisperEngine();
