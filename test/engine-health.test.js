import test from "node:test";
import assert from "node:assert/strict";
import { EngineHealth } from "../src/background/engine-health.js";

function clocked() {
  let now = 1e6;
  const health = new EngineHealth({ now: () => now });
  return { health, advance: (ms) => now += ms };
}
function feed(h, count, audioSeconds, latencyMs, extra = {}) {
  for (let i = 0; i < count; i++) {
    h.advance(3e3);
    h.health.recordResult({ audioSeconds, latencyMs, ...extra });
  }
}

test("a machine that keeps up is reported as ok, with no suggestion", () => {
  const h = clocked();
  feed(h, 10, 3, 1500);
  const s = h.health.snapshot("base");
  assert.equal(s.state, "ok");
  assert.equal(s.suggestion, null);
  assert.equal(s.load, 0.5);
});

test("nothing is concluded from one or two slow segments", () => {
  const h = clocked();
  feed(h, 2, 3, 9e3);
  assert.equal(h.health.snapshot("base").state, "ok");
});

test("sustained overload suggests the next smaller model", () => {
  const h = clocked();
  feed(h, 6, 3, 4e3);
  const s = h.health.snapshot("base");
  assert.equal(s.state, "behind");
  assert.equal(s.suggestion, "tiny");
});

test("repeated drops count as falling behind even when timings look fine", () => {
  const h = clocked();
  feed(h, 5, 3, 1e3);
  for (let i = 0; i < 3; i++) h.health.recordDrop();
  assert.equal(h.health.snapshot("small").state, "behind");
  assert.equal(h.health.snapshot("small").suggestion, "base");
});

test("the smallest model has nothing smaller to suggest", () => {
  const h = clocked();
  feed(h, 6, 3, 9e3);
  const s = h.health.snapshot("tiny");
  assert.equal(s.state, "behind");
  assert.equal(s.suggestion, null);
});

test("plenty of headroom suggests the next larger model", () => {
  const h = clocked();
  feed(h, 10, 4, 600);
  const s = h.health.snapshot("base");
  assert.equal(s.state, "headroom");
  assert.equal(s.suggestion, "small");
  assert.equal(h.health.snapshot("small").suggestion, null, "there is nothing above the largest model");
  assert.equal(h.health.snapshot("tiny").suggestion, "base");
});

test("a larger model is not suggested when it would probably fall behind", () => {
  const h = clocked();
  feed(h, 10, 4, 1800);
  const s = h.health.snapshot("base");
  assert.equal(s.state, "ok");
  assert.equal(s.suggestion, null);
});

test("a size that was too slow is never suggested again", () => {
  const h = clocked();
  feed(h, 6, 3, 5e3);
  assert.equal(h.health.snapshot("small").suggestion, "base");
  h.health.reset();
  feed(h, 10, 4, 600);
  const s = h.health.snapshot("base");
  assert.equal(s.state, "headroom");
  assert.equal(s.suggestion, null);
});

test("old measurements age out", () => {
  const h = clocked();
  feed(h, 6, 3, 5e3);
  assert.equal(h.health.snapshot("base").state, "behind");
  h.advance(5 * 6e4);
  assert.equal(h.health.snapshot("base").state, "ok");
});

test("a run of speech segments with no text trips the blank-output alarm", () => {
  const h = clocked();
  feed(h, 5, 3, 1e3, { blank: true, speechConfirmed: true });
  assert.equal(h.health.blankStreakExceeded, false);
  feed(h, 1, 3, 1e3, { blank: true, speechConfirmed: true });
  assert.equal(h.health.blankStreakExceeded, true);
  feed(h, 1, 3, 1e3, { blank: false, speechConfirmed: true });
  assert.equal(h.health.blankStreakExceeded, false, "one real caption clears it");
});

test("short or unconfirmed blank segments do not count towards the alarm", () => {
  const h = clocked();
  feed(h, 10, 0.6, 500, { blank: true, speechConfirmed: true });
  feed(h, 10, 3, 500, { blank: true, speechConfirmed: false });
  assert.equal(h.health.blankStreakExceeded, false);
});

test("the hang limit is generous and follows how slow the machine really is", () => {
  const h = clocked();
  assert.equal(h.health.hangLimitMs(), 15e4, "before anything is measured");
  feed(h, 5, 3, 1e3);
  assert.equal(h.health.hangLimitMs(), 45e3, "a fast machine still gets 45 seconds");
  h.health.reset();
  feed(h, 5, 3, 12e3);
  assert.equal(h.health.hangLimitMs(), 12e4, "a slow machine gets ten times its usual");
  h.health.reset();
  feed(h, 5, 3, 6e4);
  assert.equal(h.health.hangLimitMs(), 18e4, "capped at three minutes");
});
