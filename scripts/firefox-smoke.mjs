import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installExtension, launchFirefox, openExtensionChannel, sleep, waitFor } from "./lib/firefox.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionArg = process.argv.indexOf("--extension");
const DIST = extensionArg > 0 ? path.resolve(process.argv[extensionArg + 1]) : path.join(ROOT, "dist");
const WITH_ENGINE = process.argv.includes("--engine");
const SPEECH_CLIP = path.join(ROOT, ".fixtures", "speech-over-music.wav");
const ENGINE_TIMEOUT_MS = 6 * 60 * 1e3;

function makeToneWav() {
  const rate = 44100;
  const seconds = 12;
  const samples = rate * seconds;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    const on = t % 2 < 1.2;
    const value = on ? 0.8 * Math.sin(2 * Math.PI * 440 * t) : 0;
    data.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function startServer() {
  const wav = makeToneWav();
  const page = (audioAttrs) => `<!doctype html><meta charset="utf-8"><title>smoke</title>
<audio id="a" loop ${audioAttrs}></audio>
<script>document.getElementById("a").volume = 0.3;</script>`;
  const server = http.createServer((req, res) => {
    const port = server.address().port;
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === "/tone.wav") {
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length, "Accept-Ranges": "none" });
      res.end(wav);
    } else if (url.pathname === "/speech.wav" && fs.existsSync(SPEECH_CLIP)) {
      const clip = fs.readFileSync(SPEECH_CLIP);
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": clip.length, "Accept-Ranges": "none" });
      res.end(clip);
    } else if (url.pathname === "/speech.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<!doctype html><meta charset="utf-8"><title>speech</title><audio id="a" src="/speech.wav" loop></audio>`);
    } else if (url.pathname === "/same-origin.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(page(`src="/tone.wav"`));
    } else if (url.pathname === "/muted.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(page(`src="/tone.wav" muted`));
    } else if (url.pathname === "/cross-origin.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(page(`src="http://localhost:${port}/tone.wav"`));
    } else if (url.pathname === "/idle.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<!doctype html><title>idle</title><p>No media here.</p>");
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

const results = [];
function record(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const UI_STATE = `
  const panel = document.getElementById("yutranscribe-pinned");
  const overlay = document.getElementById("yutranscribe-root");
  const q = (sel) => panel && panel.shadowRoot && panel.shadowRoot.querySelector(sel);
  const a = document.getElementById("a");
  return {
    panel: !!panel,
    overlay: !!overlay,
    status: q(".status-pill") ? q(".status-pill").textContent : null,
    latency: q(".latency-badge") ? q(".latency-badge").textContent : null,
    caption: overlay && overlay.shadowRoot ? overlay.shadowRoot.querySelector(".primary-text").textContent : null,
    paused: a ? a.paused : null,
    time: a ? a.currentTime : null
  };`;
const CAPTION_SHOWN = `
  const host = document.getElementById("yutranscribe-root");
  const box = host && host.shadowRoot && host.shadowRoot.querySelector(".caption-box");
  return { visible: !!box && box.classList.contains("visible"), text: box ? box.querySelector(".primary-text").textContent : null };`;
const TAB_AUDIBLE = `return window.gBrowser.selectedTab.hasAttribute("soundplaying");`;

async function main() {
  if (!fs.existsSync(DIST)) {
    throw new Error(`${DIST} is missing. Run \`npm run build\` first.`);
  }
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await launchFirefox({
    headless: !WITH_ENGINE,
    profileDir: WITH_ENGINE ? path.join(os.tmpdir(), "yutranscribe-try-profile") : null,
    prefs: { "media.volume_scale": "0.01" }
  });
  const client = browser.client;
  try {
    console.log(`Firefox ${browser.version}, extension from ${DIST}`);
    const addon = await installExtension(client, DIST);
    record("extension installs as a temporary add-on", !!addon.id, addon.id);
    const { ask, broadcast } = await openExtensionChannel(client, addon);
    await ask({ type: "UPDATE_SETTINGS", settings: { enabled: true, pinned: true, showDualSubtitles: false, modelSize: "base" } });

    await client.send("WebDriver:Navigate", { url: `${base}/idle.html` });
    await sleep(1500);
    let ui = await client.content(UI_STATE);
    record("no UI is injected into a page without media", !ui.panel && !ui.overlay);

    {
      const shown = async () => client.content(CAPTION_SHOWN);
      await broadcast({ type: "SUBTITLE_GENERATED", subtitle: { text: "First caption" } });
      await sleep(500);
      let c = await shown();
      record("a caption is shown when it arrives", c.visible && c.text === "First caption");
      await sleep(5500);
      await broadcast({ type: "STREAM_STATE", state: "speech" });
      await broadcast({ type: "STREAM_STATE", state: "busy" });
      await sleep(500);
      c = await shown();
      record("it is still up after 6 s, while the next phrase is being translated", c.visible && c.text === "First caption");
      await broadcast({ type: "SUBTITLE_GENERATED", subtitle: { text: "Second caption" } });
      await sleep(500);
      c = await shown();
      record("the next caption replaces it with no gap", c.visible && c.text === "Second caption");
      await sleep(8e3);
      c = await shown();
      record("a new caption restarts the clock (still up 8.5 s later)", c.visible && c.text === "Second caption");
      await sleep(3e3);
      c = await shown();
      record("a caption nobody replaced goes after 10 s", !c.visible);
    }

    await client.send("WebDriver:Navigate", { url: `${base}/same-origin.html` });
    await sleep(1e3);
    ui = await client.content(UI_STATE);
    record("no UI before media starts playing", !ui.panel && !ui.overlay);
    await client.content(`return document.getElementById("a").play().then(() => true);`);
    ui = await waitFor("pinned panel", async () => {
      const s = await client.content(UI_STATE);
      return s.panel ? s : null;
    }).catch(() => null);
    record("pinned panel appears once media is captured", !!ui, ui ? ui.status : "");
    await sleep(2500);
    record("captured media is still audible", await client.chrome(TAB_AUDIBLE));
    const t1 = (await client.content(UI_STATE)).time;
    await sleep(1e3);
    const t2 = (await client.content(UI_STATE)).time;
    record("playback keeps advancing while captured", t2 > t1, `${t1.toFixed(2)}s -> ${t2.toFixed(2)}s`);
    const received = await waitFor("audio to reach the background", async () => {
      const diag = await ask({ type: "GET_ENGINE_DIAGNOSTICS" });
      return diag.success && diag.streams.audioSeconds > 1 ? diag.streams : null;
    }, 2e4, 1e3).catch(() => null);
    record("page audio is streamed to the background", !!received, received ? `${received.audioSeconds.toFixed(1)}s` : "");
    const toneStats = received && (await ask({ type: "GET_ENGINE_DIAGNOSTICS" })).streams;
    record("a plain tone is not mistaken for speech", !!toneStats && toneStats.segments === 0, toneStats ? `${toneStats.detector} detector` : "");

    await client.content(`document.getElementById("a").pause(); return true;`);
    await sleep(800);
    await client.content(`return document.getElementById("a").play().then(() => true);`);
    await sleep(2500);
    record("audible again after pause and resume", await client.chrome(TAB_AUDIBLE));

    await client.content(`document.getElementById("yutranscribe-pinned").shadowRoot.querySelector(".btn-power").click(); return true;`);
    const disabled = await waitFor("disabled status", async () => {
      const s = await client.content(UI_STATE);
      return /disabled/i.test(s.status || "") ? s : null;
    }).catch(() => null);
    record("HUD button disables captions", !!disabled);
    await sleep(4500);
    record("media is still audible after disabling captions", await client.chrome(TAB_AUDIBLE));
    await client.content(`document.getElementById("yutranscribe-pinned").shadowRoot.querySelector(".btn-power").click(); return true;`);
    const enabled = await waitFor("enabled status", async () => {
      const s = await client.content(UI_STATE);
      return s.status && !/disabled/i.test(s.status) ? s : null;
    }).catch(() => null);
    record("HUD button enables captions again", !!enabled);

    {
      const hud = (script) => client.content(`const root = document.getElementById("yutranscribe-pinned").shadowRoot; ${script}`);
      const LANGUAGE_STATE = `const menu = root.querySelector(".language-menu"); const sel = menu.querySelector(".selected");
        return { open: menu.classList.contains("open"), options: menu.children.length, selected: sel && sel.dataset.language,
          badge: root.querySelector(".brand-badge").textContent, dual: [...root.querySelectorAll(".btn")].map((b) => b.textContent).find((t) => /\\+EN$/.test(t)) };`;
      let s = await hud(LANGUAGE_STATE);
      record("the language list is closed until asked for", !s.open && s.badge.startsWith("RU") && s.dual === "RU+EN", `${s.badge}, ${s.dual}`);
      await hud(`root.querySelector(".brand-badge").click(); return true;`);
      s = await hud(LANGUAGE_STATE);
      record("clicking the badge opens the language list", s.open && s.options === 5 && s.selected === "russian", `${s.options} languages, ${s.selected} selected`);
      await client.content(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true;`);
      s = await hud(LANGUAGE_STATE);
      record("Escape closes the list without changing anything", !s.open && s.badge.startsWith("RU"));
      await hud(`root.querySelector(".brand-badge").click(); return true;`);
      await client.content(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); return true;`);
      s = await hud(LANGUAGE_STATE);
      record("clicking elsewhere on the page closes the list", !s.open);
      await hud(`root.querySelector(".brand-badge").click(); root.querySelector('.language-option[data-language="german"]').click(); return true;`);
      const switched = await waitFor("the language to change", async () => {
        const now = await hud(LANGUAGE_STATE);
        const status = await ask({ type: "GET_ENGINE_STATUS" });
        return !now.open && now.badge.startsWith("DE") && now.dual === "DE+EN" && now.selected === "german" && status.settings.sourceLanguage === "german" ? now : null;
      }, 8e3, 300).catch(() => null);
      record("choosing German switches the language, the badge and the dual-subtitle button", !!switched, switched ? `${switched.badge}, ${switched.dual}` : JSON.stringify(await hud(LANGUAGE_STATE)));
      await ask({ type: "UPDATE_SETTINGS", settings: { sourceLanguage: "russian" } });
      const back = await waitFor("the HUD to follow a change made elsewhere", async () => {
        const now = await hud(LANGUAGE_STATE);
        return now.badge.startsWith("RU") && now.dual === "RU+EN" ? now : null;
      }, 8e3, 300).catch(() => null);
      record("the HUD follows a language change made in the popup", !!back);
    }

    await client.content(`document.getElementById("a").muted = true; return true;`);
    const silenced = await waitFor("tab to go quiet", async () => !await client.chrome(TAB_AUDIBLE), 12e3, 500).catch(() => false);
    record("muting the element silences captured media", !!silenced);
    await client.content(`document.getElementById("a").muted = false; return true;`);
    const unmuted = await waitFor("tab to be audible", () => client.chrome(TAB_AUDIBLE), 12e3, 500).catch(() => false);
    record("unmuting restores sound", !!unmuted);

    if (WITH_ENGINE && !fs.existsSync(SPEECH_CLIP)) {
      console.log("skip  end-to-end captioning (run `node scripts/make-fixture.mjs` first)");
    } else if (WITH_ENGINE) {
      console.log("Captioning a speech clip (the first run downloads the models)...");
      await client.send("WebDriver:Navigate", { url: `${base}/speech.html` });
      await client.content(`return document.getElementById("a").play().then(() => true);`);
      const captioned = await waitFor("a caption", async () => {
        const state = await client.content(UI_STATE);
        return state.caption ? state : null;
      }, ENGINE_TIMEOUT_MS, 2e3).catch(() => null);
      record("speech over music produces a caption on the page", !!captioned, captioned ? JSON.stringify(captioned.caption) : "");
      const diag = await ask({ type: "GET_ENGINE_DIAGNOSTICS" });
      record("the neural speech detector is in use", diag.success && diag.streams.detector === "silero", diag.success ? diag.streams.detector : diag.error);
      record("no segment failed", diag.success && diag.stats.failed === 0 && diag.stats.processed > 0, diag.success ? `${diag.stats.processed} transcribed, ${diag.stats.dropped} dropped while loading` : "");

      const nextCaption = async (label, timeoutMs = 9e4) => {
        const before = (await client.content(UI_STATE)).caption;
        return waitFor(label, async () => {
          const state = await client.content(UI_STATE);
          return state.caption && state.caption !== before ? state.caption : null;
        }, timeoutMs, 1e3).catch(() => null);
      };
      const stats = async () => {
        const d = await ask({ type: "GET_ENGINE_DIAGNOSTICS" });
        return d.success ? d : { stats: {}, restarts: 0, status: {}, health: {} };
      };

      await ask({ type: "TEST_FAULT", kind: "fail", count: 3 });
      const rebuilt = await waitFor("a pipeline rebuild", async () => (await stats()).stats.softRestarts >= 1, 9e4, 2e3).catch(() => false);
      record("repeated inference failures rebuild the model", !!rebuilt);
      const afterFailures = await nextCaption("a caption after the rebuild");
      record("captions resume after the rebuild", !!afterFailures, afterFailures ? JSON.stringify(afterFailures) : "");

      const softBefore = (await stats()).stats.softRestarts || 0;
      await ask({ type: "TEST_FAULT", kind: "blank", count: 6 });
      const unblanked = await waitFor("a rebuild after blank output", async () => ((await stats()).stats.softRestarts || 0) > softBefore, 12e4, 2e3).catch(() => false);
      record("a model that stops producing text is rebuilt", !!unblanked);
      const afterBlank = await nextCaption("a caption after blank output");
      record("captions resume after blank output", !!afterBlank, afterBlank ? JSON.stringify(afterBlank) : "");

      const restartsBefore = (await stats()).restarts;
      await ask({ type: "TEST_FAULT", kind: "hang", count: 1, hangLimitMs: 8e3 });
      const restarted = await waitFor("a self-restart", async () => (await stats()).restarts > restartsBefore, 9e4, 2e3).catch(() => false);
      record("a hung inference triggers a self-restart", !!restarted);
      const afterHang = await nextCaption("a caption after the restart", 12e4);
      record("captions resume after the self-restart", !!afterHang, afterHang ? JSON.stringify(afterHang) : "");
      const panelAfter = await client.content(UI_STATE);
      record("the page kept its controls through the restart", panelAfter.panel && !/restarting|stalled/i.test(panelAfter.status || ""), panelAfter.status || "");

      await ask({ type: "UPDATE_SETTINGS", settings: { modelSize: "tiny" } });
      const onTiny = await waitFor("the Tiny model", async () => {
        const d = await stats();
        return d.status.modelSize === "tiny" && d.status.isReady;
      }, ENGINE_TIMEOUT_MS, 2e3).catch(() => false);
      record("the model size can be switched while captioning", !!onTiny);
      const tinyCaption = await nextCaption("a caption from the Tiny model");
      record("the switched model produces captions", !!tinyCaption, tinyCaption ? JSON.stringify(tinyCaption) : "");
      await ask({ type: "UPDATE_SETTINGS", settings: { modelSize: "base" } });
    }

    await client.send("WebDriver:Navigate", { url: `${base}/muted.html` });
    await client.content(`return document.getElementById("a").play().then(() => true);`);
    await sleep(3e3);
    ui = await client.content(UI_STATE);
    record("muted media is not captured", !ui.panel && !ui.paused);

    await client.send("WebDriver:Navigate", { url: `${base}/cross-origin.html` });
    await client.content(`return document.getElementById("a").play().then(() => true);`);
    await sleep(3500);
    ui = await client.content(UI_STATE);
    record("cross-origin media without CORS is not captured", !ui.panel && !ui.paused);
    record("cross-origin media stays audible", await client.chrome(TAB_AUDIBLE));
  } finally {
    await browser.close();
    server.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
