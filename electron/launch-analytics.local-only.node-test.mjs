// Local-only fork: the desktop app's launch sends no analytics, whatever the Usage analytics switch says.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LOCAL_ONLY } from "./local-only.mjs";
import { desktopLaunchAnalytics, LAUNCH_STAGES, NO_LAUNCH_ANALYTICS } from "./launch-analytics.mjs";

function desktop() {
  const dir = mkdtempSync(join(tmpdir(), "omb-launch-analytics-"));
  const sent = [];
  const app = { getPath: () => dir, getVersion: () => "0.1.184", isPackaged: true };
  const session = { defaultSession: { fetch: async (url, init) => { sent.push({ url, init }); return { ok: true }; } } };
  // The switch is on: upstream would send every stage.
  const prefs = { analytics: () => true, analyticsId: () => "fork-test-install-id-0000" };
  return { app, session, prefs, sent, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function everyStage(analytics) {
  for (const stage of LAUNCH_STAGES) analytics.stage(stage, { reason: "timeout", hidden: false });
  analytics.serverFailed("exited");
  analytics.crashed({ kind: "renderer", surface: "main-window", reason: "crashed" });
}

test("the fork ships with the local-only flag on", () => {
  assert.equal(LOCAL_ONLY, true);
});

test("a packaged launch with the switch on sends nothing", async () => {
  const f = desktop();
  try {
    const analytics = desktopLaunchAnalytics({ app: f.app, session: f.session, prefs: f.prefs, env: {} });
    assert.equal(analytics, NO_LAUNCH_ANALYTICS);
    everyStage(analytics);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.sent, []);
  } finally { f.done(); }
});

test("the inert launch analytics cannot be changed to send", () => {
  assert.equal(Object.isFrozen(NO_LAUNCH_ANALYTICS), true);
  assert.deepEqual(Object.keys(NO_LAUNCH_ANALYTICS).sort(), ["crashed", "installId", "serverFailed", "settled", "stage"]);
  assert.doesNotThrow(() => everyStage(NO_LAUNCH_ANALYTICS));
  assert.doesNotThrow(() => NO_LAUNCH_ANALYTICS.settled());
  assert.equal(NO_LAUNCH_ANALYTICS.installId(), null, "no install id to send under");
});

test("with the flag off it is upstream's launch analytics again, so the gate is the only difference", async () => {
  const f = desktop();
  try {
    const analytics = desktopLaunchAnalytics({ app: f.app, session: f.session, prefs: f.prefs, env: {}, localOnly: false });
    assert.notEqual(analytics, NO_LAUNCH_ANALYTICS);
    // Every method upstream's launch analytics has, the inert one has too, so main.mjs never calls a missing one.
    assert.deepEqual(Object.keys(NO_LAUNCH_ANALYTICS).sort(), Object.keys(analytics).sort());
    analytics.stage("started");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].url, "https://us.i.posthog.com/i/v0/e/");
    assert.equal(analytics.installId(), "fork-test-install-id-0000");
  } finally { f.done(); }
});
