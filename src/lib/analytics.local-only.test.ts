// Local-only fork: no usage analytics leave the app, whatever the switch, storage or desktop say.
// Runs with the real LOCAL_ONLY flag (no mock), so this suite fails if the fork's flag is ever turned off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";

// `loads` counts evaluations of posthog-js; `calls` is anything that would reach PostHog.
const ph = vi.hoisted(() => {
  const ph = {
    loads: 0,
    calls: [] as string[],
    module: () => {
      ph.loads += 1;
      const record = (name: string) => (..._args: unknown[]) => void ph.calls.push(name);
      return {
        default: {
          init: record("init"), capture: record("capture"), register: record("register"), unregister: record("unregister"),
          identify: record("identify"), opt_in_capturing: record("opt_in_capturing"), opt_out_capturing: record("opt_out_capturing"),
          has_opted_out_capturing: () => false,
        },
      };
    },
  };
  return ph;
});
vi.mock("posthog-js", () => ph.module());

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};
const desktopSet = vi.fn(async (_enabled: boolean) => {});

async function freshAnalytics() {
  vi.resetModules();
  vi.doMock("posthog-js", () => ph.module());
  return import("./analytics");
}

beforeEach(() => {
  store.clear();
  ph.loads = 0;
  ph.calls = [];
  desktopSet.mockClear();
  vi.stubGlobal("localStorage", storage);
  // The desktop app says analytics are on: the fork must still send nothing.
  vi.stubGlobal("window", { ogb: { environments: {}, desktopAnalytics: { enabled: () => true, set: desktopSet } } });
  vi.stubGlobal("navigator", { userAgent: "Electron" });
});
afterEach(() => vi.unstubAllGlobals());

describe("usage analytics in the local-only fork", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("is off on a fresh install, with the desktop switch on, and with storage saying on", async () => {
    const analytics = await freshAnalytics();
    expect(analytics.analyticsEnabled()).toBe(false);
    store.set("omb-analytics-opt-out", "0");
    expect(analytics.analyticsEnabled()).toBe(false);
  });

  it("is off when storage throws, rather than falling back to on", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } });
    vi.stubGlobal("window", {});
    const analytics = await freshAnalytics();
    expect(analytics.analyticsEnabled()).toBe(false);
  });

  it("never loads posthog-js or sends an event on start", async () => {
    const analytics = await freshAnalytics();
    await analytics.initAnalytics();
    await analytics.initAnalytics();
    expect(ph.loads).toBe(0);
    expect(ph.calls).toEqual([]);
  });

  it("stays off when something switches it on", async () => {
    const analytics = await freshAnalytics();
    analytics.setAnalyticsEnabled(true);
    await analytics.initAnalytics();
    expect(analytics.analyticsEnabled()).toBe(false);
    expect(ph.loads).toBe(0);
    expect(ph.calls).toEqual([]);
  });

  it("drops every tracked event, before and after start", async () => {
    const analytics = await freshAnalytics();
    analytics.track("before_start", { n: 1 });
    await analytics.initAnalytics();
    analytics.track("after_start", { n: 2 });
    analytics.track("app_snapshot");
    expect(ph.loads).toBe(0);
    expect(ph.calls).toEqual([]);
  });

  it("sends no daily snapshot and reads nothing to build one", async () => {
    vi.resetModules();
    vi.doMock("posthog-js", () => ph.module());
    const { sendDailySnapshot } = await import("./usage-snapshot");
    const request = vi.fn(async () => ({}));
    const connectedApps = vi.fn(async () => []);
    const sent = await sendDailySnapshot(
      { config: {}, bots: [], instances: [] } as never,
      { request, connectedApps, companion: null, cloudAccount: null, cloudPlan: null, platform: "desktop", remoteClient: false } as never,
    );
    expect(sent).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(connectedApps).not.toHaveBeenCalled();
    expect(ph.loads).toBe(0);
  });
});
