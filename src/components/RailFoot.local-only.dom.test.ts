// @vitest-environment happy-dom
// Local-only fork: the window rail's foot has no Plan & billing button, even with a paid cloud account signed in on this
// desktop; Announcements and Help stay. Runs with the real LOCAL_ONLY flag (no mock).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import { setLocale } from "@/lib/i18n";
import { RailFoot } from "./RailFoot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  document.body.innerHTML = "";
  delete (window as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
});

it("ships with the local-only flag on", () => {
  expect(LOCAL_ONLY).toBe(true);
});

it.each([false, true])("draws no Plan & billing button and never asks for the plan, even with a paid cloud account (this computer: %s)", async (thisComputer) => {
  setLocale("en");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "no" }), { status: 401, headers: { "content-type": "application/json" } })));
  let tell: (unread: boolean | null) => void = () => {};
  const railAct = vi.fn(async () => {});
  const planState = vi.fn(async () => ({ status: "paid", tier: "pro", usage: { tier: "pro", resetsAt: Date.UTC(2026, 11, 8), upgrades: [], meters: [{ kind: "computerHours", used: 270, max: 300 }] } }));
  Object.assign(window, { ogb: {
    rail: { act: railAct, onUnread: (callback: (unread: boolean | null) => void) => { tell = callback; return () => {}; } },
    cloudAccount: {
      state: async () => ({ status: "connected", entitlement: { plan: "pro", status: "active", expiresAt: null, version: 1 } }),
      onState: () => () => {},
    },
    cloudPlan: { state: planState },
  } });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(RailFoot, { onMenu: vi.fn(), thisComputer })); });
  await act(async () => { tell(false); });
  expect(host.querySelector('[data-sidebar-shortcut="plan"]')).toBeNull();
  expect(host.querySelector('[data-sidebar-shortcut="announcements"]')).not.toBeNull();
  expect(host.querySelector('[data-sidebar-shortcut="help"]')).not.toBeNull();
  expect(planState).not.toHaveBeenCalled();
  expect(host.textContent ?? "").not.toMatch(/plan|billing|upgrade/i);
  await act(async () => { root.unmount(); });
});
