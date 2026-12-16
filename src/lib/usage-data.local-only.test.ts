// Local-only fork: the page never shares usage data, whatever this page, the desktop app or the server say. (Website
// icons always load since upstream 0.1.208, so they have no gate here.) Runs with the real LOCAL_ONLY flag.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";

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
