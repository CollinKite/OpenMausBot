// Fork: Daybreak Blue turns on the fake CLI (a `<model>+daybreak-blue` row sends cyberAccessProgram on turn/start).
// Kept out of upstream's codex-turns*.test.ts so upstream merges stay small; the fixture is server/testing/codex-driver-turns.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { useCodexTurns } from "../testing/codex-driver-turns.ts";

vi.mock("./codex-release.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("./codex-release.ts")>(),
  readLatestCodexRelease: async () => "0.156.1",
}));

describe("CodexDriver Daybreak Blue turns (fake app-server)", () => {
  const fx = useCodexTurns();

  it("runs a Daybreak Blue row on its base model and sends cyberAccessProgram on that turn only", async () => {
    await fx.create();
    const dump = join(fx.scratch, "daybreak.json");
    process.env.FAKE_CODEX_DUMP = dump;

    await fx.instance.adapter.sendTurn({ threadId: "t-daybreak", text: "hi", model: "gpt-6-sol+daybreak-blue" });
    await fx.recorder.until((e) => e.type === "turn.completed" && e.threadId === "t-daybreak");

    const seen = JSON.parse(readFileSync(dump, "utf8"));
    const threadStart = seen.calls.find((c: any) => c.method === "thread/start");
    const turnStart = seen.calls.find((c: any) => c.method === "turn/start");
    expect(threadStart.params).toMatchObject({ model: "gpt-6-sol", modelProvider: "openai" });
    expect(threadStart.params).not.toHaveProperty("cyberAccessProgram");
    // Like a plain row, it runs at Standard for the turn so it never inherits a Fast tier from the thread or config.
    expect(turnStart.params).toMatchObject({ cyberAccessProgram: "daybreakBlue", serviceTierForTurn: "default" });
    expect(turnStart.params).not.toHaveProperty("serviceTier");

    const plainDump = join(fx.scratch, "daybreak-plain.json");
    process.env.FAKE_CODEX_DUMP = plainDump;
    await fx.instance.adapter.sendTurn({ threadId: "t-daybreak-plain", text: "hi", model: "gpt-6-sol" });
    await fx.recorder.until((e) => e.type === "turn.completed" && e.threadId === "t-daybreak-plain");
    const plainSeen = JSON.parse(readFileSync(plainDump, "utf8"));
    expect(plainSeen.calls.find((c: any) => c.method === "thread/start").params.model).toBe("gpt-6-sol");
    expect(plainSeen.calls.find((c: any) => c.method === "turn/start").params).not.toHaveProperty("cyberAccessProgram");
  });

  it("resumes the same native thread on the base model when switching between the plain and Daybreak Blue rows", async () => {
    await fx.create({ mode: "resume" });
    const callsOf = (file: string) => JSON.parse(readFileSync(file, "utf8")).calls;
    const run = async (model: string, file: string) => {
      process.env.FAKE_CODEX_DUMP = join(fx.scratch, file);
      const { turnId } = await fx.instance.adapter.sendTurn({ threadId: "t-switch", text: "hi", model, resumeCursor: "codex-thread-1", effort: "high" });
      await fx.recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const calls = callsOf(join(fx.scratch, file));
      return { resume: calls.find((c: any) => c.method === "thread/resume"), start: calls.find((c: any) => c.method === "thread/start"), turn: calls.find((c: any) => c.method === "turn/start") };
    };

    const daybreak = await run("gpt-6-sol+daybreak-blue", "switch-daybreak.json");
    expect(daybreak.start).toBeUndefined();
    expect(daybreak.resume.params).toMatchObject({ threadId: "codex-thread-1", model: "gpt-6-sol", modelProvider: "openai" });
    expect(daybreak.turn.params).toMatchObject({ threadId: "codex-thread-1", cyberAccessProgram: "daybreakBlue", effort: "high" });

    const plain = await run("gpt-6-sol", "switch-plain.json");
    expect(plain.start).toBeUndefined();
    expect(plain.resume.params).toMatchObject({ threadId: "codex-thread-1", model: "gpt-6-sol", modelProvider: "openai" });
    expect(plain.turn.params).not.toHaveProperty("cyberAccessProgram");
    expect(plain.turn.params).toMatchObject({ threadId: "codex-thread-1", effort: "high" });
  });

  it("surfaces Codex's Daybreak refusal once, with no retry and no silent run without Daybreak", async () => {
    await fx.create();
    process.env.FAKE_CODEX_DAYBREAK_REFUSED = "1";
    const dump = join(fx.scratch, "daybreak-refused.json");
    process.env.FAKE_CODEX_DUMP = dump;
    try {
      const { turnId } = await fx.instance.adapter.sendTurn({ threadId: "t-daybreak-refused", text: "hi", model: "gpt-6.2-sol+daybreak-blue" });
      const done = await fx.recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      expect(done).toMatchObject({ ok: false });
      const errors = fx.recorder.events.filter((e) => e.type === "runtime.error" && e.turnId === turnId);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ message: expect.stringContaining("Daybreak isn't available for this model") });
      expect(fx.recorder.events.some((e) => e.type === "turn.retrying" && e.turnId === turnId)).toBe(false);
      const turnStarts = JSON.parse(readFileSync(dump, "utf8")).calls.filter((c: any) => c.method === "turn/start");
      expect(turnStarts).toHaveLength(1);
      expect(turnStarts[0].params).toMatchObject({ cyberAccessProgram: "daybreakBlue" });
    } finally {
      delete process.env.FAKE_CODEX_DAYBREAK_REFUSED;
    }
  });

  it("sends a provider-qualified id ending in +daybreak-blue as that provider's model, without cyberAccessProgram", async () => {
    await fx.create();
    const dump = join(fx.scratch, "daybreak-qualified.json");
    process.env.FAKE_CODEX_DUMP = dump;
    const { turnId } = await fx.instance.adapter.sendTurn({ threadId: "t-daybreak-qualified", text: "hi", model: "local::gpt-6-sol+daybreak-blue" });
    await fx.recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    const calls = JSON.parse(readFileSync(dump, "utf8")).calls;
    expect(calls.find((c: any) => c.method === "thread/start").params).toMatchObject({ model: "gpt-6-sol+daybreak-blue", modelProvider: "local" });
    expect(calls.find((c: any) => c.method === "turn/start").params).not.toHaveProperty("cyberAccessProgram");
  });
});
