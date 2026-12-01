// Local-only fork: the desktop app keeps no analytics id and sends no daily app_active, whatever the Usage analytics
// switch says. Upstream (0.1.190) added both: an id kept in the desktop's settings file, told to this computer's page,
// and a once-a-day event sent by main while a window is in view.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createDesktopActive } from "./desktop-active.mjs";
import { registerDesktopPrefs } from "./desktop-prefs.mjs";
import { NO_LAUNCH_ANALYTICS } from "./launch-analytics.mjs";
import { LOCAL_ONLY } from "./local-only.mjs";

const MAIN = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "main.mjs"), "utf8");
const code = MAIN.split("\n").filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line)).join("\n");

test("the fork ships with the local-only flag on", () => {
  assert.equal(LOCAL_ONLY, true);
});

test("main installs the daily app_active sender only with the flag off", () => {
  const calls = [...code.matchAll(/(\S+\s+)?installDesktopActive\(/g)].filter((match) => !/import/.test(match[0]));
  assert.equal(calls.length, 1, "exactly one installDesktopActive call in main.mjs");
  assert.match(calls[0][0], /^\(!LOCAL_ONLY\) installDesktopActive\($/, "the call must sit behind if (!LOCAL_ONLY)");
  assert.match(code, /if \(!LOCAL_ONLY\) installDesktopActive\(/);
});

test("main tells the desktop's settings that every local-only run is silenced", () => {
  const silenced = code.match(/silenced: \(\) => ([^,]+?analyticsSilenced\([^)]*\))/);
  assert.ok(silenced, "registerDesktopPrefs gets a silenced() from main");
  assert.match(silenced[1], /^LOCAL_ONLY \|\| analyticsSilenced\(/);
});

function sender({ installId }) {
  const sent = [], days = [];
  const active = createDesktopActive({
    fetch: async (url, init) => { sent.push({ url, init }); return { ok: true }; }, installId, visible: () => true,
    day: { read: () => null, write: (day) => days.push(day) }, version: "0.1.190", platform: "darwin", today: () => "2026-12-01",
  });
  return { active, sent, days };
}

test("even if it were installed, the inert launch analytics gives app_active no id, so nothing is sent or kept", async () => {
  const off = sender({ installId: () => NO_LAUNCH_ANALYTICS.installId() });
  for (let i = 0; i < 3; i++) off.active.check();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(off.sent, []);
  assert.deepEqual(off.days, []);
  // The same sender with an id sends, so the id is the only thing standing between it and PostHog.
  const on = sender({ installId: () => "fork-test-install-id-0000" });
  on.active.check();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(on.sent.length, 1);
});

function desktopSettings({ silenced, saved = { analytics: true } }) {
  const listeners = new Map(), writes = [];
  let record = saved;
  registerDesktopPrefs({
    ipcMain: { handle: () => {}, on: (channel, listener) => listeners.set(channel, listener) },
    read: () => record, write: (next) => { writes.push(next); record = next; },
    page: (event) => event.page, cloudOffered: async () => false, cloudAccount: () => null, silenced,
  });
  const ask = (channel, page) => { const event = { page }; listeners.get(channel)(event); return event.returnValue; };
  return { ask, writes };
}

test("a silenced run (every local-only run) tells no page an id, makes none and keeps none", () => {
  for (const saved of [{ analytics: true }, {}, { analytics: true, analyticsId: "kept-from-an-upstream-build-0000" }]) {
    const settings = desktopSettings({ silenced: () => true, saved });
    for (const page of ["local", "cloud", "server", null]) {
      assert.equal(settings.ask("desktop-analytics:id", page), null, `${JSON.stringify(saved)} ${page}`);
      assert.notEqual(settings.ask("desktop-analytics:read", page), true, "no page is told analytics are on");
    }
    assert.equal(settings.ask("desktop-analytics:read", "local"), false, "this computer's page reads the switch as off");
    assert.deepEqual(settings.writes, [], "nothing is written to the desktop's settings file at all");
  }
});

test("with the run not silenced it is upstream's behaviour again, so the gate is the only difference", () => {
  const settings = desktopSettings({ silenced: () => false });
  const id = settings.ask("desktop-analytics:id", "local");
  assert.equal(typeof id, "string");
  assert.equal(settings.writes.length, 1);
  assert.equal(settings.writes[0].analyticsId, id, "upstream makes and keeps an id");
});
