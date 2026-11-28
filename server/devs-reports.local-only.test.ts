import type { ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

import { LOCAL_ONLY } from "../shared/local-only.ts";
import { windowEntries } from "./app-settings/registry-window.ts";
import type { SettingEntry, WindowPref } from "./app-settings/registry.ts";
import { availableTools, catalogProfileFromEnv } from "./drivers/agents-catalog.ts";
import { DEVS_REPORT_PATH, DEVS_TOOL_DEFINITIONS } from "./drivers/agents-devs-tools.ts";
import { DEVS_REPORTS_OFF_ERROR, noDevsReports } from "./host/devs-reports-off.ts";
import { PASS } from "./routes/table.ts";

const FULL_CATALOG = {
  OMB_COMPUTER_SELECTION: "1", OMB_X_RESEARCH: "1", OMB_RESEARCH: "1", OMB_TEAM_PEOPLE: "1", OMB_IMAGE_GENERATION: "1", OMB_APP_HOSTING: "1",
  OMB_MEETINGS: "1", OMB_MAUSBOT: "1", OMB_TEAM_BOARD: "1",
};
const toolNames = (env: Record<string, string>) => availableTools(catalogProfileFromEnv(env)).map((tool) => tool.name);

function context(path: string, method = "POST") {
  const json = vi.fn();
  const readBody = vi.fn(async () => ({ went_wrong: "it broke" }));
  return { ctx: { method, path, res: {} as ServerResponse, json, botId: "bot", threadId: "thread", readBody }, json, readBody };
}

const entryIds = () => {
  const windowPref = ((id: string, label: string) => ({ id, label }) as unknown as SettingEntry) as unknown as WindowPref;
  return windowEntries(windowPref, () => undefined).map((entry) => entry.id);
};

describe("bug reports in the local-only fork", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("offers bots no report_bug tool, in any catalog profile", () => {
    expect(DEVS_TOOL_DEFINITIONS).toEqual([]);
    for (const env of [FULL_CATALOG, {}, { ...FULL_CATALOG, OMB_TEAM_PEOPLE: "0", OMB_CLOUD_HOME: "1" }]) {
      const names = toolNames(env);
      expect(names.length).toBeGreaterThan(10);
      expect(names).not.toContain("report_bug");
    }
  });

  it("adds no bug-report note to any turn", () => {
    const reports = noDevsReports();
    expect(reports.note("thread", true)).toBe("");
    expect(reports.note("thread", false)).toBe("");
  });

  it("refuses the internal report call without reading it, and says nothing was sent", async () => {
    const { ctx, json, readBody } = context(DEVS_REPORT_PATH);
    expect(await noDevsReports().internal(ctx)).toBeUndefined();
    expect(json).toHaveBeenCalledWith(ctx.res, 410, { error: DEVS_REPORTS_OFF_ERROR });
    expect(readBody).not.toHaveBeenCalled();
    expect(DEVS_REPORTS_OFF_ERROR).toContain("Nothing was sent");
  });

  it("refuses the report call whatever its method", async () => {
    const { ctx, json } = context(DEVS_REPORT_PATH, "GET");
    await noDevsReports().internal(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 410, { error: DEVS_REPORTS_OFF_ERROR });
  });

  it("passes every other internal path on untouched", async () => {
    for (const path of ["/api/internal/other", `${DEVS_REPORT_PATH}/extra`, "/api/bug-reports"]) {
      const { ctx, json } = context(path);
      expect(await noDevsReports().internal(ctx)).toBe(PASS);
      expect(json).not.toHaveBeenCalled();
    }
  });

  it("runs no timer and is safe to tick, forget, settle and stop, more than once", async () => {
    const reports = noDevsReports();
    expect(() => { reports.tick(); reports.forget("someone"); reports.stop(); reports.stop(); }).not.toThrow();
    await expect(reports.idle()).resolves.toBeUndefined();
  });
});

describe("tracking-only settings in the local-only fork", () => {
  it("hides usage analytics and product emails while keeping phone and remote access settings", () => {
    const ids = entryIds();
    expect(ids).not.toContain("general.analytics");
    expect(ids).not.toContain("account.productEmails");
    expect(ids).toEqual(expect.arrayContaining(["remote.wifi", "remote.relay", "remote.tailscale", "remote.keepAwake"]));
  });
});
