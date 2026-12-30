// @vitest-environment happy-dom
// Local-only fork: the "move this to the cloud" card never appears, after a finished routine or after pairing a phone,
// even where everything upstream checks says show it, and nothing is counted. Runs with the real LOCAL_ONLY flag (no mock).
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import { track } from "@/lib/analytics";
import { BotEditorStore, initialState, type Message } from "@/state/store";
import { PairedSuggestion, ResultSuggestion } from "./CloudSuggestion";

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const HOUR = 3600000;
const message = { role: "bot", kind: "text", automation: { trigger: "schedule", runId: "run-1" } } as Message;
const bot = { id: "bot-1" };
const routine = { id: "routine-1", botId: bot.id, target: "bot", enabled: true, nextRunAt: Date.now() + HOUR, schedule: { type: "interval" } };
const run = { id: "run-1", botId: bot.id, target: "bot", triggerSource: "schedule", status: "completed", finishedAt: Date.now(), routineId: routine.id };
let root: Root, host: HTMLDivElement;
const dispatch = vi.fn();

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  localStorage.clear();
  Object.assign(window, { ogb: {
    remoteClient: { active: false },
    cloudAccount: { state: async () => ({ status: "signed-out" }), onState: () => () => {} },
    desktopNotices: { state: async () => ({ cloud: true, seen: [] }) },
    cloudSendPage: { moveBots: vi.fn(), botMoveState: vi.fn() },
  } });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe() { this.callback([{ isIntersecting: true, intersectionRatio: 1 }]); }
    disconnect() {}
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  Reflect.deleteProperty(window, "ogb");
});

it("ships with the local-only flag on", () => {
  expect(LOCAL_ONLY).toBe(true);
});

it.each([false, true])("shows no cloud suggestion and counts nothing (after pairing a phone: %s)", async (phone) => {
  const state = { ...initialState, config: { features: { promotions: true }, onboarding: { hintsSeen: [] } }, bots: [bot], routines: [routine], routineRuns: [run] };
  await act(async () => root.render(createElement(BotEditorStore, {
    value: { state, dispatch } as never,
    children: phone ? createElement(PairedSuggestion) : createElement(ResultSuggestion, { botId: bot.id, message }),
  })));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(host.querySelector("[data-cloud-suggestion]")).toBeNull();
  expect(host.textContent ?? "").not.toMatch(/cloud|plan|upgrade/i);
  expect(track).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
});

it("gates both places the card is mounted", () => {
  const chat = readFileSync("src/components/ChatView.tsx", "utf8");
  const devices = readFileSync("src/components/devices/AddDevicePanel.tsx", "utf8");
  expect(chat).toContain("!LOCAL_ONLY && <ResultSuggestion ");
  expect(chat.match(/<ResultSuggestion /g)).toHaveLength(1);
  expect(devices).toContain("{localPhone && !LOCAL_ONLY && <PairedSuggestion />}");
  expect(devices.match(/<PairedSuggestion /g)).toHaveLength(1);
});
