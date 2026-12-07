// @vitest-environment happy-dom
// Local-only fork: no bot is ever offered a move to My Cloud, in its own menu or in Lives on's Change, even when the
// desktop says a move could start now. Runs with the real LOCAL_ONLY flag (no mock).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import { setLocale } from "@/lib/i18n";
import type { Bot } from "@/state/store";
import { useMoveToMyCloud } from "./MoveToMyCloud";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  document.body.innerHTML = "";
  delete (window as { ogb?: unknown }).ogb;
});

const BOT = { id: "scout", name: "Scout" } as Bot;

it("ships with the local-only flag on", () => {
  expect(LOCAL_ONLY).toBe(true);
});

it.each([
  ["a move could start now", { available: true, moving: [] as string[] }],
  ["a move is not possible", { available: false, moving: [] as string[] }],
])("never offers Move to My Cloud when %s, and never starts one", async (_case, state) => {
  setLocale("en");
  const botMoveState = vi.fn(async () => state);
  const moveBots = vi.fn(async () => {});
  window.ogb = { cloudSendPage: { botMoveState, moveChanges: vi.fn(async () => null), moveBots } } as never;
  const seen: Array<{ can: boolean; items: number }> = [];
  function Probe() {
    const move = useMoveToMyCloud();
    seen.push({ can: move.can(BOT), items: move.items(BOT, (_icon, label) => label).length });
    return move.dialog;
  }
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(Probe)); });
  await act(async () => { await Promise.resolve(); });
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((entry) => !entry.can && entry.items === 0)).toBe(true);
  expect(document.body.querySelector("[data-bot-move-confirm]")).toBeNull();
  expect(moveBots).not.toHaveBeenCalled();
  await act(async () => { root.unmount(); });
});
