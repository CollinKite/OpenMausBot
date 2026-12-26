// @vitest-environment happy-dom
// Local-only fork: the Customers page never names the MausBot SDK plan or links to it, licensed or not.
// Uses the real LOCAL_ONLY flag (no mock); CustomersPage.dom.test.ts covers upstream's page.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Customer, CustomersView } from "../../../../shared/customers";
import { LOCAL_ONLY } from "../../../../shared/local-only";
import { setLocale } from "@/lib/i18n";
import { SDK_PLAN_URL } from "@/lib/app-links";
import { initialState, StoreContext } from "@/state/store";
import { fullContext } from "../settings-index";
import { SettingsShellContext, type SettingsShell } from "../settings-shell";
import { CustomersPage } from "./CustomersPage";

vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Shown = Extract<CustomersView, { shown: true }>;
const north = (): Customer => ({ id: "north", bots: [{ botId: "piper", name: "Piper", state: "on", answers: 1, failures: 0, waiting: 0 }] });
const shown = (over: Partial<Shown>): Shown => ({ shown: true, locked: null, used: 1, limit: 25, licensed: true, customers: [north()], engines: ["claude"], ...over });

let host: HTMLDivElement;
let root: Root;
let view: CustomersView;

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const text = () => document.body.textContent!.replaceAll("\u00a0", " ");

async function open(next: CustomersView) {
  view = next;
  const shell: SettingsShell = { ctx: fullContext({ customers: true }), place: { name: "acme", kind: "server", color: null, named: false } as never, page: "customers", anchor: null, go: vi.fn(), setHeaderAction: vi.fn(), setSub: vi.fn() } as never;
  const state = { ...initialState, instances: [], config: { customers: true }, appSettingsSection: "customers" };
  await act(async () => root.render(createElement(StoreContext.Provider, { value: { state, dispatch: vi.fn() } as never },
    createElement(SettingsShellContext.Provider, { value: shell }, createElement(CustomersPage)))));
  await settle();
}

beforeEach(() => {
  setLocale("en");
  vi.stubGlobal("fetch", vi.fn(async (input: string) => new URL(String(input), "http://127.0.0.1").pathname === "/api/customers" ? Response.json(view) : Response.json({})));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Customers page in the local-only fork", () => {
  it("runs with the real flag on", () => expect(LOCAL_ONLY).toBe(true));

  it.each([
    ["one free customer, no licence", { used: 1, limit: 1, licensed: false }],
    ["lapsed licence with more customers", { used: 3, limit: 1, licensed: false, customers: [north(), { ...north(), id: "south" }, { ...north(), id: "west" }] }],
    ["licensed and full", { used: 25, limit: 25, licensed: true }],
    ["licensed with room", { used: 1, limit: 25, licensed: true }],
  ] as const)("%s: shows the customer but no SDK plan line or link", async (_name, over) => {
    await open(shown(over as Partial<Shown>));
    expect(document.querySelector('[data-customer="north"]')).not.toBeNull();
    expect(text()).not.toMatch(/SDK plan|See the plan|MausBot SDK/);
    expect([...document.querySelectorAll<HTMLAnchorElement>("a")].some((a) => a.href.startsWith(SDK_PLAN_URL))).toBe(false);
  });
});
