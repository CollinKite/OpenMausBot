// Fork: model lists that providers add to without an app release are read again on the hourly timer, and Codex's also
// when the engine list opens. Only a signed-in engine is read: a model read of the native Antigravity CLI counts as its
// sign-in, and each read starts its ~1 GB runtime.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppConfig } from "../config.ts";
import type { ProviderInstance, ProviderSnapshot } from "../contracts.ts";
import { json, readBody } from "./http.ts";
import { ProviderAuthSessions } from "../provider-auth-sessions.ts";
import { createInstanceRoutes, type InstanceRouteDeps } from "../routes/instances.ts";
import { dispatchRoutes } from "../routes/table.ts";
import { makeFakeDriver } from "../testing/fake-driver.ts";
import { MODEL_PICKER_STALE_MS, MODEL_REREAD_MS, PICKER_DISCOVERY_DRIVERS, ProviderRegistry } from "./registry.ts";

const SIGNED_IN: ProviderSnapshot = { state: "available", version: "1", authenticated: true };
const SIGNED_OUT: ProviderSnapshot = { state: "available", version: "1", authenticated: false };
const UNAVAILABLE: ProviderSnapshot = { state: "unavailable", reason: "not installed" };

const registries: ProviderRegistry[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const registry of registries.splice(0)) await registry.disposeAll();
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

type Engine = { kind: string; answer?: ProviderSnapshot; keepingList?: boolean; fail?: boolean };

/** One engine per entry, each answering its status with `answer` (changeable later through `answers`), and counting
 * every model read the registry asks of it. */
async function setup(engines: Record<string, Engine>) {
  const answers: Record<string, { answer?: ProviderSnapshot }> = Object.fromEntries(Object.entries(engines).map(([id, engine]) => [id, { answer: engine.answer }]));
  // One fake driver per kind; each instance answers its status from its own entry, looked up at read time.
  const drivers = [...new Set(Object.values(engines).map((engine) => engine.kind))].map((kind) => {
    const { driver } = makeFakeDriver({ kind });
    const create = driver.create.bind(driver);
    driver.create = async (input) => ({ ...(await create(input)), snapshot: async () => answers[input.instanceId]!.answer ?? SIGNED_IN });
    return driver;
  });
  const reads: Record<string, string[]> = Object.fromEntries(Object.keys(engines).map((id) => [id, []]));
  const registry = new ProviderRegistry(drivers);
  registries.push(registry);
  await registry.load(
    Object.fromEntries(Object.entries(engines).map(([id, engine]) => [id, { driver: engine.kind }])),
    (instance: ProviderInstance) => {
      const engine = engines[instance.instanceId]!;
      const read = (how: string) => async () => {
        reads[instance.instanceId]!.push(how);
        if (engine.fail) throw new Error("model read failed");
      };
      return {
        ...instance,
        refreshModels: read("full"),
        ...(engine.keepingList ? { refreshModelsKeepingList: read("keeping") } : {}),
      };
    },
  );
  const readStatus = async () => { registry.forgetSnapshots(); await registry.describe(); };
  const count = (id: string) => reads[id]!.length;
  return { registry, answers, reads, count, readStatus };
}

describe("reading model lists again (fork)", () => {
  it("rereads hourly and treats a list as stale after 15 minutes; the engine list rereads Codex only", () => {
    expect(MODEL_REREAD_MS).toBe(60 * 60_000);
    expect(MODEL_PICKER_STALE_MS).toBe(15 * 60_000);
    expect([...PICKER_DISCOVERY_DRIVERS]).toEqual(["codex"]);
  });

  it("reads each signed-in Codex and Antigravity list once, then not again until it is older than the limit", async () => {
    const { registry, count, readStatus } = await setup({ codex: { kind: "codex" }, antigravity: { kind: "antigravityAgent" } });
    await readStatus();
    const now = 1_000_000_000;
    registry.refreshStaleModels(MODEL_PICKER_STALE_MS, now);
    await settle();
    expect([count("codex"), count("antigravity")]).toEqual([1, 1]);

    registry.refreshStaleModels(MODEL_PICKER_STALE_MS, now + MODEL_PICKER_STALE_MS - 1);
    await settle();
    expect([count("codex"), count("antigravity")]).toEqual([1, 1]);

    registry.refreshStaleModels(MODEL_PICKER_STALE_MS, now + MODEL_PICKER_STALE_MS);
    await settle();
    expect([count("codex"), count("antigravity")]).toEqual([2, 2]);
  });

  it("never reads an engine that is not a live-discovery one", async () => {
    const { registry, count, readStatus } = await setup({ claude: { kind: "claudeAgent" }, other: { kind: "fake" } });
    await readStatus();
    registry.refreshStaleModels(0, 1);
    registry.refreshModelsOnOpen(1);
    await settle();
    expect([count("claude"), count("other")]).toEqual([0, 0]);
  });

  it("opening the engine list reads Codex but never starts Antigravity, however often it opens", async () => {
    const { registry, count, readStatus } = await setup({ codex: { kind: "codex" }, antigravity: { kind: "antigravityAgent" } });
    await readStatus();
    let now = 1_000_000_000;
    for (let open = 0; open < 10; open += 1) {
      registry.refreshModelsOnOpen(now);
      now += MODEL_PICKER_STALE_MS;
    }
    await settle();
    expect(count("codex")).toBe(10);
    expect(count("antigravity")).toBe(0);
  });

  it("never reads a signed-out, unavailable or not yet read engine", async () => {
    const { registry, count, readStatus } = await setup({
      out: { kind: "antigravityAgent", answer: SIGNED_OUT },
      missing: { kind: "codex", answer: UNAVAILABLE },
      codexOut: { kind: "codex", answer: SIGNED_OUT },
    });
    registry.refreshStaleModels(0, 1);
    registry.refreshModelsOnOpen(1);
    await settle();
    expect([count("out"), count("missing"), count("codexOut")]).toEqual([0, 0, 0]);

    await readStatus();
    registry.refreshStaleModels(0, 2);
    registry.refreshModelsOnOpen(2);
    await settle();
    expect([count("out"), count("missing"), count("codexOut")]).toEqual([0, 0, 0]);
  });

  it("an engine skipped while signed out is read as soon as a status read finds it signed in", async () => {
    const { registry, answers, count, readStatus } = await setup({ antigravity: { kind: "antigravityAgent", answer: SIGNED_OUT } });
    await readStatus();
    registry.refreshStaleModels(MODEL_PICKER_STALE_MS, 1_000_000_000);
    await settle();
    expect(count("antigravity")).toBe(0);

    answers.antigravity!.answer = SIGNED_IN;
    await readStatus();
    registry.refreshStaleModels(MODEL_PICKER_STALE_MS, 1_000_000_001);
    await settle();
    expect(count("antigravity")).toBe(1);
  });

  it("stops reading an engine once a status read finds it signed out", async () => {
    const { registry, answers, count, readStatus } = await setup({ codex: { kind: "codex" } });
    await readStatus();
    registry.refreshModelsOnOpen(1_000_000_000);
    await settle();
    expect(count("codex")).toBe(1);

    answers.codex!.answer = SIGNED_OUT;
    await readStatus();
    registry.refreshModelsOnOpen(1_000_000_000 + MODEL_PICKER_STALE_MS);
    await settle();
    expect(count("codex")).toBe(1);
  });

  it("keeps the shown list while it reads when the engine can, and a failed read neither throws nor stops the others", async () => {
    const { registry, reads, readStatus } = await setup({
      kept: { kind: "codex", keepingList: true, fail: true },
      plain: { kind: "antigravityAgent" },
    });
    await readStatus();
    expect(() => registry.refreshStaleModels(0, 1)).not.toThrow();
    await settle();
    expect(reads).toEqual({ kept: ["keeping"], plain: ["full"] });
  });

  it("a background read leaves every engine's status, and the last run's, as they were, and the new models show at once", async () => {
    const { registry, readStatus } = await setup({ codex: { kind: "codex" }, other: { kind: "fake" } });
    await readStatus();
    // The engine whose list the read replaces: the fields are read-only to callers, not to the engine itself.
    const codex = registry.get("codex") as { -readonly [Key in keyof ProviderInstance]: ProviderInstance[Key] };
    codex.refreshModels = async () => { codex.models = { default: "new-model", options: [{ id: "new-model", label: "New" }] }; };
    const forgot = vi.spyOn(registry, "forgetSnapshots");
    const before = { codex: registry.knownSnapshot("codex"), other: registry.knownSnapshot("other") };
    registry.refreshStaleModels(0, 1);
    await settle();
    expect(forgot).not.toHaveBeenCalled();
    expect({ codex: registry.knownSnapshot("codex"), other: registry.knownSnapshot("other") }).toEqual(before);
    const listed = (await registry.describe()).find((engine) => engine.instanceId === "codex")!;
    expect(listed.models.options.map((option) => option.id)).toEqual(["new-model"]);
  });

  it("a list read on request counts as fresh, so the next stale check does not read it again", async () => {
    const { registry, count, readStatus } = await setup({ codex: { kind: "codex" } });
    await readStatus();
    await registry.refreshModels("codex");
    expect(count("codex")).toBe(1);
    registry.refreshModelsOnOpen();
    await settle();
    expect(count("codex")).toBe(1);
  });

  it("GET /api/instances asks for the engine-list reread", async () => {
    const { registry } = await setup({ codex: { kind: "codex" } });
    const opened = vi.spyOn(registry, "refreshModelsOnOpen");
    const deps = {
      store: { bots: [], tasks: () => [] },
      cfg: { instances: { codex: { driver: "codex" } } } as unknown as AppConfig,
      registry,
      sessions: { isLive: () => true },
      providerAuthSessions: new ProviderAuthSessions(),
      hostedModels: false,
      providerConfigBusy: { get: () => false, set: () => {} },
      providerInstancesChanging: new Set<string>(),
      describeInstances: () => registry.describe(),
      threadBusy: () => false,
      botForThread: () => null,
      activeGroupTurnForBot: () => null,
    } as unknown as InstanceRouteDeps;
    const routes = [createInstanceRoutes(deps)];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: { kind: "loopback", scopes: ["admin"] }, json, readBody });
      if (!handled) json(res, 404, {});
    });
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/instances`);
    expect(response.status).toBe(200);
    expect(opened).toHaveBeenCalledTimes(1);
  });
});
