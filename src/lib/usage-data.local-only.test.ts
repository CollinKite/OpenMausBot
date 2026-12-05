// Local-only fork: the page never shares usage data, whatever this page, the desktop app or the server say. Website
// icons stay on as before the merge, unless the server's environment opts out. Runs with the real LOCAL_ONLY flag.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import type { PrivacyStatus } from "../../shared/privacy";

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};

async function fresh() {
  vi.resetModules();
  return import("./usage-data");
}

/** What the fork's server reports: always Off the grid (server/privacy.ts forkPrivacy). */
const forkServer = (extra: Partial<PrivacyStatus> = {}): PrivacyStatus =>
  ({ offTheGrid: true, usageDataChoice: true, dailyCheckinChoice: true, usageData: false, dailyCheckin: false, ...extra });

beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { ogb: { desktopAnalytics: { enabled: () => true, set: async () => {} } } });
});
afterEach(() => vi.unstubAllGlobals());

describe("usage data in the local-only fork", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("is off before the server answers, with every switch on, and once turned on", async () => {
    const usage = await fresh();
    expect(usage.usageDataOn()).toBe(false);
    usage.serverPrivacyArrived({ usageData: true, dailyCheckin: true });
    expect(usage.usageDataOn()).toBe(false);
    await usage.setLocalUsageChoice(true);
    expect(usage.usageDataOn()).toBe(false);
    usage.settleAnalyticsChoice();
    expect(usage.usageDataOn()).toBe(false);
  });

  it("is off with an older server that reports no privacy at all", async () => {
    const usage = await fresh();
    usage.serverPrivacyArrived(undefined);
    expect(usage.usageDataOn()).toBe(false);
  });
});

describe("website icons in the local-only fork", () => {
  it("wait for the server's settings", async () => {
    const usage = await fresh();
    expect(usage.remoteIconsAllowed()).toBe(false);
  });

  it("stay on while the fork is Off the grid, and with an older server", async () => {
    const usage = await fresh();
    usage.serverPrivacyArrived(forkServer());
    expect(usage.remoteIconsAllowed()).toBe(true);
    usage.serverPrivacyArrived(undefined);
    expect(usage.remoteIconsAllowed()).toBe(true);
  });

  it("stay on whatever this page's own choice says", async () => {
    const usage = await fresh();
    usage.serverPrivacyArrived(forkServer());
    await usage.setLocalUsageChoice(false);
    expect(usage.remoteIconsAllowed()).toBe(true);
  });

  it("go off when the server's environment opts out", async () => {
    const usage = await fresh();
    usage.serverPrivacyArrived(forkServer({ usageDataForcedBy: "DO_NOT_TRACK" }));
    expect(usage.remoteIconsAllowed()).toBe(false);
    usage.serverPrivacyArrived(forkServer({ usageDataForcedBy: "OMB_TELEMETRY" }));
    expect(usage.remoteIconsAllowed()).toBe(false);
    usage.serverPrivacyArrived(forkServer({ offTheGridForcedBy: "OMB_OFF_THE_GRID" }));
    expect(usage.remoteIconsAllowed()).toBe(false);
  });
});
