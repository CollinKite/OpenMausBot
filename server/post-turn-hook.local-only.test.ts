// Local-only fork: upstream's post-turn usage hook (config.json `postTurnHook`) stops while Off the grid is on, and the
// fork keeps Off the grid always on, so no turn's usage record is ever POSTed anywhere. This is why upstream's
// server/usage-ledger-api.test.ts hook cases fail on the fork: they launch a real server, so no mock reaches it.
// Runs with the real LOCAL_ONLY flag.
import { afterEach, describe, expect, it, vi } from "vitest";

import { LOCAL_ONLY } from "../shared/local-only.ts";
import { createPostTurnHook } from "./post-turn-hook.ts";
import { bindPrivacy, currentPrivacy } from "./privacy.ts";
import type { UsageRow } from "./usage-ledger.ts";

afterEach(() => bindPrivacy(() => ({})));

const settle = () => new Promise((done) => setImmediate(done));

const row: UsageRow = {
  at: "2026-12-24T09:00:00.000Z", botId: "b1", botName: "Scout", threadId: "t1", instanceId: "codex", driverKind: "codex",
  model: "gpt-5.5", input: 1200, output: 300, cachedInput: 900, costUsd: 0.012, costSource: "reported", billing: "metered",
  trigger: { kind: "routine", routineId: "r1", label: "Nightly", runId: "run-7" }, turnId: "turn-1", outcome: { status: "ok" },
  reasoning: 120, usageStatus: "complete",
};

describe("post-turn hook in the local-only fork", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("posts nothing, even when config.json names a hook and turns Off the grid off", async () => {
    for (const privacy of [undefined, {}, { offTheGrid: false }, { offTheGrid: false, usageData: true }]) {
      bindPrivacy(() => ({ privacy }));
      const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
      const hook = createPostTurnHook({
        config: () => ({ url: "https://hooks.example.test/usage" }),
        offTheGrid: () => currentPrivacy({}).offTheGrid === true,
        log: () => {},
        fetch: fetcher as unknown as typeof fetch,
      });
      hook.turnSettled(row);
      hook.settleWhen(Promise.resolve(true), { ...row, turnId: "turn-2" });
      await hook.drain();
      await settle();
      expect(fetcher).not.toHaveBeenCalled();
    }
  });
});
