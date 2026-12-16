// @vitest-environment happy-dom
// Local-only fork: the Automations page never offers a Cloud. Upstream 0.1.207 added a missed-runs line ("A Cloud runs
// your automations while this computer is off. Add a Cloud") and a Cloud line beside the keep-awake switch; in the fork
// neither shows, nothing is counted, and nothing is saved, even for someone upstream would offer one to with Promotional
// messages on. Uses the real LOCAL_ONLY flag (no mock).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoutineRun } from "@/lib/routines";
import { LOCAL_ONLY } from "../../../shared/local-only";

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/components/onboarding/WelcomeGate", () => ({ localDesktopPage: () => true }));
vi.mock("@/components/ProIntroduction", () => ({ useCloudPlan: () => ({ view: { kind: "signed-out" }, account: { status: "signed-out" } }) }));
const saved = vi.hoisted(() => ({ bodies: [] as unknown[] }));
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  api: vi.fn(async (_path: string, init: { body: string }) => { saved.bodies.push(JSON.parse(init.body)); return {}; }),
}));

const { track } = await import("@/lib/analytics");
const { BotEditorStore, initialState } = await import("@/state/store");
const { KeepAwakeCloudLine, MissedRunsLine, resetMissedRunsLineForTest } = await import("./MissedRunsLine");

const HOUR = 3_600_000;
const missed = (count: number): RoutineRun => {
  const finishedAt = Date.now() - HOUR, firstAt = finishedAt - 5 * HOUR;
  return { id: `m${count}`, routineId: "r1", routineName: "Brief", target: "bot", botId: "b1", runOn: "maus", scheduledFor: firstAt, status: "missed", manual: false,
    createdAt: finishedAt, finishedAt, errorParams: { count, why: "routines.server.part.computerOff" }, skipped: { count, firstAt, lastAt: finishedAt - HOUR } };
};
const ROUTINES = [{ id: "r1", target: "bot" as const, runOn: "maus" as const }] as never[];
const BOTS = [{ id: "b1" }];

let host: HTMLDivElement, root: Root, dispatch: ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
async function render(runs: RoutineRun[]) {
  // Everything upstream's gates ask for: this computer's own page, a desktop that sells a Cloud, signed out, no team,
  // and the Promotional messages switch saved on.
  (window as unknown as { ogb: unknown }).ogb = {
    remoteClient: { active: false }, cloudAccount: {},
    desktopNotices: { state: async () => ({ seen: [], cloud: true }) },
  };
  const state = { ...initialState, connected: true, hydrated: true as const, config: { features: { promotions: true }, onboarding: { hintsSeen: [] } } as never };
  const lines = { runs, routines: ROUTINES, bots: BOTS };
  await act(async () => root.render(createElement(BotEditorStore, {
    value: { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} } as never,
    children: createElement(Fragment, null, createElement(KeepAwakeCloudLine, lines), createElement(MissedRunsLine, lines)),
  })));
  await flush();
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  dispatch = vi.fn();
  saved.bodies = [];
  resetMissedRunsLineForTest();
  vi.mocked(track).mockClear();
});
afterEach(() => { act(() => root.unmount()); host.remove(); delete (window as unknown as { ogb?: unknown }).ogb; });

describe("local-only: no Cloud lines on the Automations page", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  for (const [name, runs] of [["with missed runs", [missed(3)]], ["with none missed", []]] as const) {
    it(`shows neither line ${name}, and counts and saves nothing`, async () => {
      await render([...runs]);
      expect(document.body.querySelector("[data-missed-runs-line]")).toBeNull();
      expect(document.body.querySelector("[data-keep-awake-cloud-line]")).toBeNull();
      expect(document.body.textContent).not.toMatch(/Cloud/);
      expect(vi.mocked(track)).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
      expect(saved.bodies).toEqual([]);
    });
  }

  it("the gate is the fork flag itself, not only the Promotional messages switch", () => {
    const source = readFileSync(join(process.cwd(), "src", "components", "automations", "cloud-offered.ts"), "utf8");
    expect(source).toMatch(/return !LOCAL_ONLY && here && configLoaded && cloudOfferFor\(/);
  });
});
