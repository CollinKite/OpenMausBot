// Fork: the Fallback models notice ("<model> failed — answered with <model>") comes from the language packs, in the
// conversation's language, like the server's other lines. It uses a made-up pack so it loads no real translation (that
// would make it a locale test, scripts/ci-scope.mjs); fallback-words.test.ts beside the packs checks every real one.
import { afterEach, describe, expect, it } from "vitest";
import { createFallbackChain, FallbackRuns, type FallbackChainDeps } from "./fallback-chain.ts";
import type { ModelSelection } from "./contracts.ts";
import { addServerLinePacks, setConversationLanguage } from "./server-lines.ts";

const A = { instanceId: "one", model: "alpha" } as ModelSelection, B = { instanceId: "two", model: "beta" } as ModelSelection;
addServerLinePacks({ zz: { "server.fallback.answered": "[{from}] -> [{to}]" } });

async function noticesIn(language: string | undefined, thread = "th"): Promise<string[]> {
  setConversationLanguage((threadId) => (threadId === thread ? language : undefined));
  let model = A;
  const notices: string[] = [];
  const request = { generations: new Set<string>(), messageId: "m1", turnId: "t1", origin: { kind: "user" } };
  const chain = createFallbackChain({
    config: () => ({ enabled: true, chain: [A, B] }), runs: new FallbackRuns(),
    request: () => request, cause: () => "HTTP 503 service unavailable",
    current: () => model, latestUserMessageId: () => "m1", relayed: () => false, ranWork: () => false,
    refusal: (_b, _t, _f, entry) => ({ selection: entry }),
    moveAndResend: async (_b, _t, _f, to) => { model = to; }, restore: () => undefined,
    notice: (_t, text) => notices.push(text), name: (s) => s.model,
  } as FallbackChainDeps);
  expect(await chain.turnFailed("bot", { threadId: "th", turnId: "t1", stopReason: "error" } as never, false)).toBe(true);
  return notices;
}

afterEach(() => setConversationLanguage(() => undefined));

describe("the Fallback models notice in the conversation's language", () => {
  it("reads in English with no language set, as before", async () => {
    expect(await noticesIn(undefined)).toEqual(["recovery: alpha failed — answered with beta"]);
  });
  it("reads in the conversation's own language, with both model names filled in", async () => {
    expect(await noticesIn("zz")).toEqual(["recovery: [alpha] -> [beta]"]);
  });
  it("asks the language of the failing turn's own conversation, not another one", async () => {
    expect(await noticesIn("zz", "another-thread")).toEqual(["recovery: alpha failed — answered with beta"]);
  });
  it("falls back to English for a language with no pack", async () => {
    expect(await noticesIn("xx")).toEqual(["recovery: alpha failed — answered with beta"]);
  });
});
