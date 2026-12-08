// @vitest-environment happy-dom
// Local-only fork: the real Sidebar's bot menu never offers My Cloud, with the places switch off (no "Move to My Cloud"
// item) or on (no My Cloud row under "Move to", while the person's own servers still are), and bots that once moved to
// My Cloud get no "live on My Cloud" row. Runs with the real LOCAL_ONLY flag (no mock); MoveToMenu.dom.test.ts covers
// upstream's menu with the flag off.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import type { Bot } from "@/state/store";
import type { PlaceMoveState } from "@/lib/place-move";

const mode = vi.hoisted(() => ({ advanced: false }));
vi.mock("@/lib/interface-mode", async (original) => ({
  ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => mode.advanced,
}));
vi.mock("@/lib/thread-preferences", async (original) => ({
  ...await original<typeof import("@/lib/thread-preferences")>(), useShowThreads: () => mode.advanced,
}));
vi.mock("./DesktopCapabilities", async (original) => ({
  ...await original<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: false, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));

const { Sidebar } = await import("./Sidebar");
const { BotEditorStore, initialState } = await import("@/state/store");
const { resetPlaceMovesForTest } = await import("@/lib/place-move");
const { resetPlacesTogetherForTest } = await import("@/lib/places-together");
const { resetPlaceRowsForTest } = await import("@/lib/place-rows");
const { resetPlaceListForTest } = await import("@/lib/place-list");

const MINI = { key: "s0a1b2c3d", name: "Mac mini" };
const bot = (id: string, extra: Partial<Bot> = {}): Bot => ({
  id, name: id[0]!.toUpperCase() + id.slice(1), threadId: `${id}-t`, title: "", description: "", color: "green", unread: false,
  notifications: true, messages: [], modelSelection: { instanceId: "test", model: "test" },
  tasks: [{ threadId: `${id}-t`, title: "Chat", createdAt: 1 }], ...extra,
});
const movedTo = (id: string, team: { id: string; name: string }) => bot(id, { hidden: true, movedTo: { state: "moved", at: 1, team } } as Partial<Bot>);
const OWN = [bot("scout"), bot("ledger")];
const OFF: PlaceMoveState = { on: false, places: [], moves: [] };
const ON: PlaceMoveState = { on: true, places: [{ ...MINI, state: "ready" }], sources: [{ ...MINI, state: "ready" }, { key: "cloud", name: "My Cloud", state: "ready" }], moves: [], here: { name: "Work laptop" } };

const known: { now: PlaceMoveState } = { now: OFF };
const placeMove = {
  state: vi.fn(async () => known.now), facts: vi.fn(async () => null), start: vi.fn(async () => ({ started: true })),
  cancel: vi.fn(async () => ({ cancelled: true, moves: [] })), retry: vi.fn(async () => ({ moves: [] })), seen: vi.fn(async () => ({ moves: [] })),
  open: vi.fn(async () => ({ opened: true })), onChanged: vi.fn(() => () => {}),
};
// The desktop says a move to My Cloud could start now: the fork must still offer none.
const cloudSendPage = {
  botMoveState: vi.fn(async () => ({ available: true, moving: [] })), notice: vi.fn(async () => null), onNotice: vi.fn(() => () => {}),
  moveChanges: vi.fn(async () => null), moveBots: vi.fn(async () => ({ available: true, moving: [] })), openMyCloud: vi.fn(async () => {}), dismiss: vi.fn(async () => ({})),
};

let host: HTMLDivElement, root: Root;
const q = (selector: string) => document.body.querySelector<HTMLElement>(selector);
const all = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)];
const menuText = () => all("[data-bot-menu] [role^=menuitem], [data-bot-menu] button").map((item) => item.textContent?.trim() ?? "");
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
async function render(bots: Bot[] = OWN) {
  resetPlaceMovesForTest();
  await act(async () => root.render(createElement(BotEditorStore, {
    value: { state: { ...initialState, connected: true, bots, selectedId: bots[0]!.id, hydrated: true as const }, dispatch: vi.fn(),
      flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} },
    children: createElement(Sidebar, { open: true, onClose: () => {} }),
  })));
  await flush();
  await act(async () => window.dispatchEvent(new Event("focus")));
  await flush();
}
async function openMenu(botId = "scout") {
  await act(async () => q(`[data-sidebar-bot-row="${botId}"]`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 })));
  await flush();
}
const click = async (element: HTMLElement | null) => { expect(element).toBeTruthy(); await act(async () => element!.click()); await flush(); };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  known.now = OFF;
  window.ogb = { placeMove, cloudSendPage } as never;
  for (const fn of [...Object.values(placeMove), ...Object.values(cloudSendPage)]) fn.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await act(async () => root.unmount()); host.remove(); document.body.innerHTML = "";
  resetPlacesTogetherForTest(); resetPlaceRowsForTest(); resetPlaceListForTest();
  vi.unstubAllGlobals(); delete (window as { ogb?: unknown }).ogb;
});

it("ships with the local-only flag on", () => {
  expect(LOCAL_ONLY).toBe(true);
});

describe("places switch off", () => {
  it("Simple: the menu and its More have no Move to My Cloud", async () => {
    mode.advanced = false;
    await render();
    await openMenu();
    expect(q("[data-bot-menu]"), "the menu opened").toBeTruthy();
    await click(q("[data-bot-menu-more]"));
    const items = menuText();
    expect(items, "More opened").toContain("Duplicate");
    expect(items.some((label) => label.includes("My Cloud"))).toBe(false);
  });

  it("Advanced: the menu has no Move to My Cloud", async () => {
    mode.advanced = true;
    await render();
    await openMenu();
    const items = menuText();
    expect(items, "the menu opened").toContain("Duplicate");
    expect(items.some((label) => label.includes("My Cloud"))).toBe(false);
    expect(q("[data-bot-menu-place]")).toBeNull();
  });

  it.each([false, true])("advanced %s: bots that moved to My Cloud get no row; a bot on a server keeps its own", async (advanced) => {
    mode.advanced = advanced;
    await render([...OWN, movedTo("ivy", { id: "my-cloud", name: "My Cloud" }), movedTo("rover", { id: `place-${MINI.key}`, name: MINI.name })]);
    expect(q("[data-moved-to-my-cloud]")).toBeNull();
    expect(document.body.textContent).not.toContain("live on My Cloud");
    expect(all("[data-moved-to-place]").map((row) => row.textContent)).toEqual(["Rover lives on Mac mini"]);
  });
});

describe("places switch on", () => {
  it.each([false, true])("advanced %s: Move to lists the person's own server and no My Cloud", async (advanced) => {
    mode.advanced = advanced;
    known.now = ON;
    await render();
    await openMenu();
    await click(q("[data-bot-menu-place]"));
    const rows = all("[data-bot-menu-flyout=place] [data-move-to]");
    expect(rows.map((row) => row.dataset.moveTo)).toEqual([MINI.key]);
    expect(q("[data-move-to=cloud]")).toBeNull();
    expect(document.body.textContent).not.toContain("My Cloud");
    expect(cloudSendPage.moveBots).not.toHaveBeenCalled();
  });
});
