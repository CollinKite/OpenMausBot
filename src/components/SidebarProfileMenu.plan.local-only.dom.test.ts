// @vitest-environment happy-dom
// Local-only fork: no Plan & billing entry anywhere (account menu or window rail), even with a paid cloud account signed in
// on this desktop, and nothing asks the cloud for the plan. Runs with the real LOCAL_ONLY flag (no mock).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import { setLocale } from "@/lib/i18n";
import { initialState, StoreContext } from "@/state/store";
import { usePlanEntry } from "./SidebarProfileMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  document.body.innerHTML = "";
  delete (window as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
});

it("ships with the local-only flag on", () => {
  expect(LOCAL_ONLY).toBe(true);
});

it.each([false, true])("offers no Plan & billing entry and never asks for the plan, even with a paid cloud account (cloud home: %s)", async (cloudHome) => {
  setLocale("en");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "no" }), { status: 401, headers: { "content-type": "application/json" } })));
  const planState = vi.fn(async () => ({ status: "paid", tier: "pro", usage: { tier: "pro", resetsAt: Date.UTC(2026, 11, 8), upgrades: [], meters: [{ kind: "computerHours", used: 270, max: 300 }] } }));
  Object.assign(window, { ogb: {
    cloudAccount: {
      state: async () => ({ status: "connected", entitlement: { plan: "pro", status: "active", expiresAt: null, version: 1 } }),
      onState: () => () => {},
    },
    cloudPlan: { state: planState },
  } });
  const seen: unknown[] = [];
  function Probe() { seen.push(usePlanEntry(null)); return null; }
  const state = { ...initialState, config: { ...initialState.config, cloudHome } } as typeof initialState;
  const value = { state, dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(StoreContext.Provider, { value }, createElement(Probe))); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((entry) => entry === null)).toBe(true);
  expect(planState).not.toHaveBeenCalled();
  await act(async () => { root.unmount(); });
});
