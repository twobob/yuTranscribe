import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installExtension, launchFirefox, openExtensionChannel, sleep, waitFor } from "./lib/firefox.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
function option(name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
}
function options(name) {
  const out = [];
  argv.forEach((arg, i) => {
    if (arg === name) out.push(argv[i + 1]);
  });
  return out;
}
let url = argv.find((a) => /^https?:\/\//.test(a));
const filePath = option("--file", null);
const referencePath = option("--reference", null);
let seconds = Number(option("--seconds", "90"));
const headed = argv.includes("--headed");
const extensionPath = path.resolve(option("--extension", path.join(ROOT, "dist")));
const jsonPath = option("--json", null);
const settings = {};
if (argv.includes("--dual")) settings.showDualSubtitles = true;
for (const pair of options("--set")) {
  const [key, raw] = pair.split("=");
  settings[key] = raw === "true" ? true : raw === "false" ? false : Number.isNaN(Number(raw)) ? raw : Number(raw);
}

const PAGE_STATE = `
  const panel = document.getElementById("yutranscribe-pinned");
  const q = (sel) => panel && panel.shadowRoot && panel.shadowRoot.querySelector(sel);
  const media = [...document.querySelectorAll("video, audio")].map((m) => ({
    tag: m.tagName, paused: m.paused, muted: m.muted, volume: m.volume,
    ready: m.readyState, time: Math.round(m.currentTime * 10) / 10,
    src: (m.currentSrc || "").slice(0, 40), stream: !!m.srcObject
  }));
  return { panel: !!panel, status: q(".status-pill") ? q(".status-pill").textContent : null, media };`;

const CAPTION_STATE = `
  const host = document.getElementById("yutranscribe-root");
  if (!host) return { host: false };
  const box = host.shadowRoot && host.shadowRoot.querySelector(".caption-box");
  if (!box) return { host: true, box: false };
  const r = box.getBoundingClientRect();
  const shown = box.classList.contains("visible");
  const onScreen = r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  const top = document.elementFromPoint(Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2)), Math.max(0, Math.min(innerHeight - 1, r.top + r.height / 2)));
  return {
    host: true, box: true, connected: host.isConnected, parent: host.parentNode && host.parentNode.nodeName,
    shown, onScreen, covered: shown && onScreen && top !== host ? (top ? top.nodeName + "." + String(top.className).slice(0, 30) : "nothing") : null,
    text: box.querySelector(".primary-text").textContent, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], view: [innerWidth, innerHeight]
  };`;

const START_PLAYBACK = `
  const click = (sel) => { const el = document.querySelector(sel); if (el) el.click(); return !!el; };
  click('[data-a-target="content-classification-gate-overlay-start-watching-button"]');
  click('[data-a-target="player-overlay-mature-accept"]');
  for (const m of document.querySelectorAll("video, audio")) {
    if (m.muted && !click('[data-a-target="player-mute-unmute-button"]')) m.muted = false;
    if (m.paused) m.play().catch(() => {});
  }
  return true;`;

function serveFile(file) {
  const data = fs.readFileSync(file);
  const byteRate = data.readUInt32LE(28);
  const duration = (data.length - 44) / byteRate;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/clip")) {
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": data.length, "Accept-Ranges": "none" });
      res.end(data);
    } else {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<!doctype html><meta charset="utf-8"><title>clip</title><audio id="a" src="/clip.wav" autoplay></audio>`);
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    resolve({ server, duration, url: `http://127.0.0.1:${server.address().port}/` });
  }));
}

function words(text) {
  return text.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
}

function wordRecall(reference, output) {
  const pool = new Map();
  for (const w of words(output)) pool.set(w, (pool.get(w) || 0) + 1);
  const ref = words(reference);
  let hit = 0;
  for (const w of ref) {
    const left = pool.get(w) || 0;
    if (left > 0) {
      hit += 1;
      pool.set(w, left - 1);
    }
  }
  return { hit, total: ref.length };
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function main() {
  let served = null;
  if (filePath) {
    served = await serveFile(path.resolve(filePath));
    url = served.url;
    if (!argv.includes("--seconds")) seconds = Math.ceil(served.duration + 14);
  }
  if (!url) {
    console.error("Usage: node scripts/firefox-try.mjs <url | --file clip.wav> [--seconds N] [--headed] [--dual] [--set key=value]");
    process.exit(2);
  }
  const browser = await launchFirefox({
    headless: !headed,
    profileDir: path.join(os.tmpdir(), "yutranscribe-try-profile"),
    prefs: { "media.volume_scale": String(option("--volume", "0.01")) }
  });
  const client = browser.client;
  const log = [];
  try {
    const addon = await installExtension(client, extensionPath);
    console.log(`Firefox ${browser.version}${headed ? "" : " (headless)"}, extension ${addon.id}`);
    const { ask, setStorage } = await openExtensionChannel(client, addon);
    const engineOverride = option("--engine", null);
    await setStorage("engineOverride", engineOverride ? JSON.parse(engineOverride) : null);
    if (engineOverride) console.log(`Engine override: ${engineOverride}`);
    if (Object.keys(settings).length) {
      const res = await ask({ type: "UPDATE_SETTINGS", settings });
      console.log("Settings applied:", JSON.stringify(settings), res.success ? "" : JSON.stringify(res));
    }

    console.log(`Opening ${url}`);
    await client.send("WebDriver:Navigate", { url }).catch((err) => console.log(`Navigation: ${err.message}`));
    const started = Date.now();
    const stamp = () => `[${((Date.now() - started) / 1e3).toFixed(0).padStart(3)}s]`;
    await waitFor("captured media", async () => {
      await client.content(START_PLAYBACK).catch(() => {
      });
      const state = await client.content(PAGE_STATE).catch(() => null);
      return state && state.panel ? state : null;
    }, 45e3, 1500).catch(() => null);
    const first = await client.content(PAGE_STATE);
    console.log(`${stamp()} media: ${JSON.stringify(first.media)}`);
    console.log(`${stamp()} panel: ${first.panel ? first.status : "not shown (nothing captured)"}`);

    let seen = 0;
    let lastStatus = "";
    const onPage = [];
    const pageProblems = new Map();
    let lastPageText = "";
    const samplePage = async () => {
      const c = await client.content(CAPTION_STATE).catch(() => null);
      if (!c || !c.box) return;
      if (c.shown && c.text && c.text !== lastPageText) {
        lastPageText = c.text;
        onPage.push({ at: Date.now(), text: c.text, onScreen: c.onScreen, covered: c.covered });
        const problem = !c.connected ? "overlay removed from the page" : !c.onScreen ? `caption box off screen at ${c.rect} in ${c.view}` : c.covered ? `caption covered by ${c.covered}` : null;
        if (problem) pageProblems.set(problem, (pageProblems.get(problem) || 0) + 1);
      }
    };
    const deadline = Date.now() + seconds * 1e3;
    while (Date.now() < deadline) {
      for (let i = 0; i < 4; i++) {
        await sleep(1e3);
        await samplePage();
      }
      const diag = await ask({ type: "GET_ENGINE_DIAGNOSTICS" });
      if (!diag.success) {
        console.log(`${stamp()} diagnostics unavailable: ${diag.error}`);
        continue;
      }
      if (diag.status.status !== lastStatus && !diag.status.isReady) {
        lastStatus = diag.status.status;
        console.log(`${stamp()} engine: ${lastStatus}`);
      }
      const fresh = diag.recent.filter((r) => r.at > seen);
      for (const r of fresh) {
        seen = r.at;
        log.push(r);
        const head = `${stamp()} ${r.audioSeconds.toFixed(1)}s audio, ${String(r.latencyMs).padStart(4)}ms (+${r.waitMs}ms queued)`;
        if (r.text) {
          console.log(`${head}  EN: ${r.text}`);
          if (r.originalText) console.log(`${" ".repeat(head.length)}  SRC: ${r.originalText}`);
        } else {
          console.log(`${head}  (filtered) raw: ${JSON.stringify(r.rawText)}`);
        }
      }
    }

    const diag = await ask({ type: "GET_ENGINE_DIAGNOSTICS", timeline: true });
    const page = await client.content(PAGE_STATE).catch(() => null);
    if (diag.success && diag.timeline && diag.timeline.length) {
      console.log("\n--- Speech detector, one character per second (. none  - low  + borderline  # speech) ---");
      const mark = (p) => p >= 0.5 ? "#" : p >= 0.35 ? "+" : p >= 0.15 ? "-" : ".";
      const t0 = diag.timeline[0].at;
      for (let i = 0; i < diag.timeline.length; i += 60) {
        const row = diag.timeline.slice(i, i + 60);
        const caps = row.map((s) => onPage.some((c) => Math.abs(c.at - s.at) < 600) ? "C" : " ").join("");
        console.log(`${String(Math.round((row[0].at - t0) / 1e3)).padStart(4)}s  ${row.map((s) => mark(s.p)).join("")}`);
        console.log(`       ${caps}   (C = a new caption appeared on the page)`);
      }
      const borderline = diag.timeline.filter((s) => s.p >= 0.15 && s.p < 0.5).length;
      const speech = diag.timeline.filter((s) => s.p >= 0.5).length;
      console.log(`Seconds with speech: ${speech}, borderline: ${borderline}, neither: ${diag.timeline.length - speech - borderline}`);
    }
    console.log("\n--- Summary ---");
    {
      const produced = log.filter((r) => r.text).length;
      console.log(`Captions: ${produced} produced by the engine, ${onPage.length} seen on the page`);
      for (const [problem, count] of pageProblems) console.log(`  PAGE PROBLEM (${count}x): ${problem}`);
    }
    if (diag.success) {
      const { stats, status } = diag;
      const lat = log.map((r) => r.latencyMs);
      const len = log.map((r) => r.audioSeconds);
      console.log(`Backend: ${status.device}${status.gpuInfo ? ` (${status.gpuInfo.description || status.gpuInfo.vendor})` : ""}, model ${status.model}`);
      console.log(`Chunks: ${stats.processed} transcribed, ${stats.filtered} filtered as noise or hallucination, ${stats.dropped} dropped (engine too slow), ${stats.failed} failed, ${stats.noSpeech || 0} skipped as no speech`);
      console.log(`Chunk length: median ${median(len).toFixed(1)}s, max ${Math.max(0, ...len).toFixed(1)}s`);
      console.log(`Latency: median ${median(lat)}ms, max ${Math.max(0, ...lat)}ms`);
      if (stats.audioSeconds > 0) {
        console.log(`Speed: ${(stats.latencyMs / 1e3 / stats.audioSeconds).toFixed(2)}x real time (below 1 keeps up)`);
        console.log(`Speech sent for transcription: ${stats.audioSeconds.toFixed(0)}s of ${seconds}s watched`);
      }
    }
    if (diag.success && diag.streams) {
      const st = diag.streams;
      console.log(`Stream: ${st.audioSeconds.toFixed(0)}s of audio received, ${st.segments} speech segments (${st.segmentSeconds.toFixed(0)}s) found by the ${st.detector} detector, ${st.discardedSeconds.toFixed(0)}s discarded as backlog`);
    }
    if (page) console.log(`Final media state: ${JSON.stringify(page.media)}`);
    if (argv.includes("--bench")) {
      await client.send("WebDriver:SetTimeouts", { script: 18e4 });
      const bench = await ask({ type: "BENCHMARK_ENGINE" });
      if (bench.success) {
        const runs = bench.benchmark.runs;
        const best = (n) => Math.min(...runs.filter((r) => r.maxNewTokens === n).map((r) => r.ms));
        console.log(`Benchmark on a ${bench.benchmark.audioSeconds.toFixed(1)}s chunk: ${runs.map((r) => `${r.maxNewTokens}tok=${r.ms}ms`).join(", ")}`);
        console.log(`  fixed cost about ${best(1)}ms, about ${Math.round((best(40) - best(12)) / 28)}ms per extra token`);
      } else {
        console.log(`Benchmark failed: ${bench.error}`);
      }
    }
    if (referencePath) {
      const reference = fs.readFileSync(referencePath, "utf8");
      const russian = log.map((r) => r.originalText).join(" ");
      const { hit, total } = wordRecall(reference, russian);
      console.log(`Words recognised in the spoken language: ${hit} of ${total} (${Math.round(100 * hit / total)}%)${russian ? "" : "  [needs --dual]"}`);
    }
    if (jsonPath) {
      fs.writeFileSync(jsonPath, JSON.stringify({ url, settings, diag, log }, null, 2));
      console.log(`Full log written to ${jsonPath}`);
    }
  } finally {
    await browser.close();
    if (served) served.server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
