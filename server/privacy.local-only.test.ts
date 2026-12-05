// Local-only fork: MausBot never hears from this install. Off the grid is always in force on the server, whatever
// config.json or the environment say, so usage data, the daily check-in and @devs feedback are off and the engines get
// their telemetry opt-outs. Runs with the real LOCAL_ONLY flag (no mock), so it fails if the fork's flag is turned off.
import { afterEach, describe, expect, it } from "vitest";

import { LOCAL_ONLY } from "../shared/local-only.ts";
import { bindPrivacy, currentPrivacy, ENGINE_TELEMETRY_OPT_OUT, forkPrivacy, usageDataOn, withEngineTelemetryChoice } from "./privacy.ts";

afterEach(() => bindPrivacy(() => ({})));

const EVERY_CONFIG = [
  undefined,
  {},
  { usageData: true, dailyCheckin: true },
  { offTheGrid: false, usageData: true, dailyCheckin: true },
  { offTheGrid: true },
  { usageData: false },
  { dailyCheckin: false },
];
const EVERY_ENV = [{}, { OMB_TELEMETRY: "1" }, { DO_NOT_TRACK: "0" }, { OMB_OFF_THE_GRID: "0" }, { OMB_DAILY_CHECKIN: "1" }];

describe("privacy in the local-only fork", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("is Off the grid with usage data and the daily check-in off, for every config.json and environment", () => {
    const cfg: { privacy?: (typeof EVERY_CONFIG)[number] } = {};
    bindPrivacy(() => cfg);
    for (const privacy of EVERY_CONFIG) {
      cfg.privacy = privacy;
      for (const env of EVERY_ENV) {
        const label = JSON.stringify({ privacy, env });
        expect(currentPrivacy(env), label).toMatchObject({ offTheGrid: true, usageData: false, dailyCheckin: false });
        expect(usageDataOn(env), label).toBe(false);
      }
    }
  });

  it("still names the environment variable that holds a switch off, so the page can say why", () => {
    expect(currentPrivacy({ OMB_OFF_THE_GRID: "1" }).offTheGridForcedBy).toBe("OMB_OFF_THE_GRID");
    expect(currentPrivacy({ DO_NOT_TRACK: "1" }).usageDataForcedBy).toBe("DO_NOT_TRACK");
    expect(currentPrivacy({}).offTheGridForcedBy).toBeUndefined();
    expect(currentPrivacy({}).usageDataForcedBy).toBeUndefined();
  });

  it("keeps the person's own kept choices as config.json has them, without saving anything", () => {
    const privacy = { usageData: false, dailyCheckin: true };
    bindPrivacy(() => ({ privacy }));
    expect(currentPrivacy({})).toMatchObject({ usageDataChoice: false, dailyCheckinChoice: true });
    expect(privacy).toEqual({ usageData: false, dailyCheckin: true });
  });

  it("forkPrivacy forces Off the grid only in the fork and leaves the other choices alone", () => {
    expect(forkPrivacy(undefined)).toEqual({ offTheGrid: true });
    expect(forkPrivacy({ offTheGrid: false, usageData: true })).toEqual({ offTheGrid: true, usageData: true });
    expect(forkPrivacy({ dailyCheckin: false }, true)).toEqual({ offTheGrid: true, dailyCheckin: false });
    expect(forkPrivacy({ usageData: true }, false)).toEqual({ usageData: true });
    expect(forkPrivacy(undefined, false)).toBeUndefined();
  });

  it("gives every engine its telemetry opt-outs by default", () => {
    bindPrivacy(() => ({ privacy: { usageData: true } }));
    expect(withEngineTelemetryChoice({ PATH: "/bin" })).toEqual({ PATH: "/bin", ...ENGINE_TELEMETRY_OPT_OUT });
  });
});
