import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";
import { LOCAL_ONLY } from "../shared/local-only.ts";
import { hostTimeout } from "./testing/host-timeout.ts";

type Row = { id: string; role: string; kind: string; text?: string; tool?: { name: string; ok?: boolean; output?: string } };
/** Every request the fake MausBot team endpoint got, on any path. */
const hits: Array<{ method: string; url: string; body: string }> = [];

let endpoint: Server | undefined;
let fixture: VerificationServer;
let script = "";
let url = "";
let scout: { id: string; threadId: string };

const api = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(url + path, { method, headers: { "content-type": "application/json", origin: url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() as any };
};
const rows = async () => (await api("GET", `/api/threads/${scout.threadId}/messages?limit=200`)).body.messages as Row[];
const idle = async () => ((await api("GET", "/api/bots")).body.bots as Array<{ id: string; busy?: boolean; activity?: string }>)
  .filter((bot) => bot.id === scout.id).every((bot) => !bot.busy && bot.activity !== "working");
const plan = (calls: unknown[], reply: string) => {
  writeFileSync(join(script, "tool-calls.json"), JSON.stringify(calls));
  writeFileSync(join(script, "reply.txt"), reply);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(done: () => Promise<boolean> | boolean, timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await done())) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(200);
  }
}
async function say(text: string, reply: string) {
  const sent = await api("POST", `/api/bots/${scout.id}/messages`, { text, threadId: scout.threadId });
  expect(sent.status, JSON.stringify(sent.body)).toBe(202);
  await until(async () => await idle() && (await rows()).some((row) => row.role === "bot" && row.kind === "text" && row.text === reply));
}
const prompt = () => JSON.stringify((JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")) as { prompt: unknown }).prompt);

beforeAll(async () => {
  const listener = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      hits.push({ method: request.method ?? "", url: request.url ?? "", body: Buffer.concat(chunks).toString("utf8") });
      // Answers as the real endpoint would, so a send that slipped through would look like a success, not a retry.
      response.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ id: `report-${hits.length}`, reports: [], notify: true }));
    });
  });
  endpoint = listener;
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  script = mkdtempSync(join(tmpdir(), "omb-devs-off-e2e-"));
  plan([], "Hello.");
  fixture = await launchVerificationServer({
    ...process.env,
    OMB_BUG_REPORT_URL: `http://127.0.0.1:${(listener.address() as AddressInfo).port}/api/bug-reports`,
    // Upstream asks about open reports at this interval; several pass during the test.
    OMB_DEVS_STATUS_MS: "1000",
    FAKE_CLAUDE_TOOL_CALLS_FILE: join(script, "tool-calls.json"),
    FAKE_CLAUDE_REPLY_FILE: join(script, "reply.txt"),
  });
  url = fixture.info.url;
  expect((await api("PATCH", "/api/config", { profile: { name: "Ada", email: "Ada@Example.com" } })).status).toBe(200);
  const created = await api("POST", "/api/bots", { name: "Scout" });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  scout = { id: created.body.bot.id, threadId: created.body.bot.mainThreadId ?? created.body.bot.threadId };
}, hostTimeout(120_000));

afterAll(async () => {
  await fixture?.close();
  const listener = endpoint;
  if (listener) await new Promise<void>((resolve) => listener.close(() => resolve()));
  if (script) rmSync(script, { recursive: true, force: true });
});

it("ships with the local-only flag on", () => {
  expect(LOCAL_ONLY).toBe(true);
});

it("sends nothing for a @devs message, and never tells the bot it is a bug report", async () => {
  plan([], "Sorry about that.");
  await say("@devs pictures never load", "Sorry about that.");
  expect(prompt()).toContain("pictures never load");
  expect(prompt()).not.toContain("bug report for the MausBot team");
  // Upstream sends a report with the server's own facts once the conversation is idle; give it several chances.
  await sleep(6_000);
  expect(hits).toEqual([]);
  expect((await rows()).some((row) => row.kind === "activity" && row.tool?.name.startsWith("notice: Sent to the MausBot team"))).toBe(false);
}, hostTimeout(120_000));

// The tool is not in the catalog, so the agents server refuses it as unknown before any call reaches this server; the
// server's own refusal behind it (410, DEVS_REPORTS_OFF_ERROR) is covered in devs-reports.local-only.test.ts.
it("refuses report_bug when a bot calls it anyway, and sends nothing", async () => {
  plan([{ name: "report_bug", server: "agents", input: { went_wrong: "Pictures never load", you_saw: "nothing unusual" } }], "Done.");
  await say("@devs the send button froze", "Done.");
  const tool = (await rows()).find((row) => row.kind === "activity" && row.tool?.name === "report_bug");
  expect(tool?.tool?.ok).not.toBe(true);
  expect(tool?.tool?.output ?? "").toContain("Unknown tool: report_bug");
  await sleep(4_000);
  expect(hits).toEqual([]);
}, hostTimeout(120_000));

it("keeps no report queue on disk and never asks the team about reports", async () => {
  expect(existsSync(join(fixture.info.dataDir, "devs-reports.json"))).toBe(false);
  expect(hits.filter((hit) => hit.url.includes("/status"))).toEqual([]);
  expect(hits).toEqual([]);
});
