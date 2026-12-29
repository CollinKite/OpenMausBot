import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { activeChain, createFallbackChain, fallbackTrigger, FallbackRuns, type FallbackChainDeps } from "./fallback-chain.ts";
import { startupBackups } from "./automatic-recovery.ts";
import { parseConfigPatch, parseStoredConfig } from "./config.ts";
import type { ModelSelection } from "./contracts.ts";

const pair = (instanceId: string, model: string) => ({ instanceId, model }) as ModelSelection & Record<string, string>;
const A = pair("claude", "a"), B = pair("codex", "b"), C = pair("gemini", "c"), D = pair("qwen", "d");

describe("fallbackChain config", () => {
  it("is absent by default and round-trips, keeping other keys", () => {
    expect(parseStoredConfig({}).fallbackChain).toBeUndefined();
    const fallbackChain = { enabled: true, chain: [{ ...B, effort: "high" }, { ...C }] };
    expect(parseStoredConfig({ fallbackChain, profile: { name: "x" } }).fallbackChain).toEqual(fallbackChain);
    expect(parseConfigPatch({ fallbackChain })).toEqual({ fallbackChain });
    expect(parseConfigPatch({ fallbackChain: { enabled: false, chain: [] } }).fallbackChain).toEqual({ enabled: false, chain: [] });
  });
  it("refuses more than five entries and unknown keys", () => {
    expect(() => parseConfigPatch({ fallbackChain: { enabled: true, chain: Array(6).fill(B) } })).toThrow("fallbackChain");
    expect(() => parseConfigPatch({ fallbackChain: { enabled: true, chain: [], extra: 1 } })).toThrow("fallbackChain");
  });
});

describe("fallback triggers", () => {
  it("fires for provider and engine failures only", () => {
    for (const text of ["HTTP 503 service unavailable", "429 too many requests", "overloaded_error", "You have hit your usage limit", "not signed in, please log in", "model not found"]) {
      expect(fallbackTrigger({ text }).trigger, text).toBe(true);
    }
    expect(fallbackTrigger({ text: "503", stopReason: "tool_error" }).trigger).toBe(false);
    expect(fallbackTrigger({ text: "503", stopReason: "cancelled" }).trigger).toBe(false);
    expect(fallbackTrigger({ text: "503", stopReason: "interrupted" }).trigger).toBe(false);
  });
});

describe("startupBackups with a chain", () => {
  it("appends the chain after ordinary backups and is unchanged without one", () => {
    expect(startupBackups({ fallback: [B] }, undefined, [C])).toEqual([B, C]);
    expect(startupBackups({}, { enabled: true, backup: D }, [C])).toEqual([D, C]);
    expect(startupBackups({}, undefined, [C])).toEqual([C]);
    expect(startupBackups({ fallback: [B] })).toEqual([B]);
  });
});

describe("activeChain", () => {
  it("is empty unless enabled with entries", () => {
    expect(activeChain(undefined)).toEqual([]);
    expect(activeChain({ enabled: false, chain: [B] })).toEqual([]);
    expect(activeChain({ enabled: true, chain: [] })).toEqual([]);
    expect(activeChain({ enabled: true, chain: [B] })).toEqual([B]);
  });
});

function harness(over: { enabled?: boolean; chain?: ModelSelection[]; cause?: string; stopReason?: string; refuse?: string[]; latest?: string; stopped?: boolean; ranWork?: boolean } = {}) {
  let model = A;
  const runs = new FallbackRuns();
  const request = { generations: new Set<string>(), messageId: "m1", turnId: "t1", origin: { kind: "user" }, ...(over.stopped ? { stopped: true } : {}) };
  const notices: string[] = [], resent: ModelSelection[] = [];
  const deps = {
    config: () => ({ enabled: over.enabled ?? true, chain: over.chain ?? [A, B, C] }), runs,
    request: () => request, cause: () => over.cause ?? "HTTP 503 service unavailable",
    current: () => model, latestUserMessageId: () => over.latest ?? "m1", relayed: () => false, ranWork: () => over.ranWork ?? false,
    refusal: (_b, _t, _f, entry) => over.refuse?.includes(entry.model) ? { error: "parity" } : { selection: entry },
    moveAndResend: vi.fn(async (_b, _t, _f, to) => { model = to; resent.push(to); }),
    restore: vi.fn((_b, _t, _f, to) => { model = to; }),
    notice: (_t, text) => notices.push(text), name: (s) => s.model,
  } as FallbackChainDeps;
  const chain = createFallbackChain(deps);
  const event = { threadId: "th", turnId: "t1", stopReason: over.stopReason ?? "error" } as never;
  return { chain, event, notices, resent, runs, deps, model: () => model };
}

describe("fallback chain walk", () => {
  it("skips the current model, answers on the next and puts the thread back afterwards", async () => {
    const h = harness();
    expect(await h.chain.turnFailed("bot", h.event, false)).toBe(true);
    expect(h.resent).toEqual([B]);
    expect(h.notices).toEqual(["recovery: a failed — answered with b"]);
    h.chain.turnEnded("bot", "th");
    expect(h.model()).toEqual(A);
  });
  it("skips parity failures and models already tried, then stops at the end", async () => {
    const h = harness({ refuse: ["b"] });
    expect(await h.chain.turnFailed("bot", h.event, false)).toBe(true);
    expect(h.resent).toEqual([C]);
    // the fallback fails too: nothing left (A current/original, B refused, C tried)
    expect(await h.chain.turnFailed("bot", h.event, false)).toBe(false);
    expect(h.resent).toEqual([C]);
  });
  it("walks onward when the fallback fails and ends once the chain is spent", async () => {
    const h = harness();
    await h.chain.turnFailed("bot", h.event, false);
    expect(await h.chain.turnFailed("bot", h.event, false)).toBe(true);
    expect(h.resent).toEqual([B, C]);
    expect(await h.chain.turnFailed("bot", h.event, false)).toBe(false);
  });
  it("does nothing when disabled or empty", async () => {
    for (const h of [harness({ enabled: false }), harness({ chain: [] })]) {
      expect(await h.chain.turnFailed("bot", h.event, false)).toBe(false);
      expect(h.deps.moveAndResend).not.toHaveBeenCalled();
    }
  });
  it("does not trigger on a stop, tool error, safety block, newer message, internal turn or work already done", async () => {
    for (const h of [harness({ stopped: true }), harness({ stopReason: "tool_error" }), harness({ stopReason: "cancelled" }),
      harness({ cause: "HTTP 503: blocked by the provider's safety systems" }), harness({ latest: "m2" }), harness({ ranWork: true })]) {
      expect(await h.chain.turnFailed("bot", h.event, false)).toBe(false);
      expect(h.deps.moveAndResend).not.toHaveBeenCalled();
    }
    const h = harness();
    expect(await h.chain.turnFailed("bot", h.event, true)).toBe(false);
  });
});

describe("server/index.ts wiring: Continue by itself waits for the Fallback models chain", () => {
  // A settled failed turn sets up upstream's continue-after-limit only once the chain declined it, so a message a
  // fallback model already answered is never run again when the limit resets.
  const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  it("calls continueAfterLimit.turnStopped for a settled turn only from the chain's declined branch", () => {
    const declined = "void fallbackChain.turnFailed(bot.id, event, internal, Promise.all([settledAll, switched])).then((took) => { if (!took) { fallbackChain.turnEnded(bot.id, event.threadId); ";
    expect(source).toContain(declined);
    const branch = source.slice(source.indexOf(declined) + declined.length).split("\n")[0];
    expect(branch).toMatch(/^if \(!coordinator\.assignerOf\(event\.threadId\)\) continueAfterLimit\.turnStopped\(bot\.id, event\.threadId, facts, /);
    expect(source.match(/continueAfterLimit\.turnStopped\(bot\.id, event\.threadId/g), "no direct call outside the declined branch").toHaveLength(1);
    expect(source).not.toContain("continueLater");
  });
});
