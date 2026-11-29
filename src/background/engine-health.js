import { MODEL_SIZES } from "../utils/constants.js";

const WINDOW_MS = 9e4;
const MAX_SAMPLES = 40;
const BEHIND_LOAD = 1.05;
const BEHIND_MIN_SAMPLES = 4;
const BEHIND_DROPS = 3;
const NEXT_SIZE_COST = { tiny: 1.5, base: 2.5 };
const HEADROOM_TARGET = 0.75;
const HEADROOM_MIN_SAMPLES = 8;
const BLANK_STREAK_LIMIT = 6;
const BLANK_MIN_SECONDS = 1.2;
const HANG_FACTOR = 10;
const HANG_MIN_MS = 45e3;
const HANG_MAX_MS = 18e4;
const HANG_DEFAULT_MS = 15e4;

export class EngineHealth {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.tooSlow = new Set();
    this.hangLimitOverride = null;
    this.reset();
  }
  reset() {
    this.samples = [];
    this.drops = [];
    this.blankStreak = 0;
  }
  recordResult({ audioSeconds, latencyMs, blank = false, speechConfirmed = false }) {
    this.samples.push({ at: this.now(), audioSeconds, latencyMs });
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    if (blank && speechConfirmed && audioSeconds >= BLANK_MIN_SECONDS) this.blankStreak += 1;
    else if (!blank) this.blankStreak = 0;
  }
  recordDrop() {
    this.drops.push(this.now());
    if (this.drops.length > MAX_SAMPLES) this.drops.shift();
  }
  get blankStreakExceeded() {
    return this.blankStreak >= BLANK_STREAK_LIMIT;
  }
  clearBlankStreak() {
    this.blankStreak = 0;
  }
  recent() {
    const since = this.now() - WINDOW_MS;
    return {
      samples: this.samples.filter((s) => s.at >= since),
      drops: this.drops.filter((t) => t >= since).length
    };
  }
  hangLimitMs() {
    if (this.hangLimitOverride) return this.hangLimitOverride;
    if (this.samples.length < 3) return HANG_DEFAULT_MS;
    const sorted = this.samples.map((s) => s.latencyMs).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return Math.min(HANG_MAX_MS, Math.max(HANG_MIN_MS, median * HANG_FACTOR));
  }
  snapshot(modelSize) {
    const { samples, drops } = this.recent();
    const audio = samples.reduce((sum, s) => sum + s.audioSeconds, 0);
    const busy = samples.reduce((sum, s) => sum + s.latencyMs, 0) / 1e3;
    const load = audio > 0 ? busy / audio : null;
    let state = "ok";
    if (samples.length >= BEHIND_MIN_SAMPLES && load > BEHIND_LOAD || drops >= BEHIND_DROPS) state = "behind";
    else if (samples.length >= HEADROOM_MIN_SAMPLES && drops === 0 && NEXT_SIZE_COST[modelSize] && load * NEXT_SIZE_COST[modelSize] < HEADROOM_TARGET) state = "headroom";
    const index = MODEL_SIZES.indexOf(modelSize);
    let suggestion = null;
    if (state === "behind") {
      this.tooSlow.add(modelSize);
      if (index > 0) suggestion = MODEL_SIZES[index - 1];
    } else if (state === "headroom" && index >= 0 && index < MODEL_SIZES.length - 1) {
      const larger = MODEL_SIZES[index + 1];
      if (!this.tooSlow.has(larger)) suggestion = larger;
    }
    return {
      state,
      load: load === null ? null : Math.round(load * 100) / 100,
      samples: samples.length,
      drops,
      suggestion
    };
  }
}
