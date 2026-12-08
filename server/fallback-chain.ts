// Fallback models: when a person's own turn fails, that one message is run again on the next model of a chain the person
// listed in Settings. Off unless the person turned it on and listed a model. The thread is moved to the fallback only for
// that message and put back on its own model afterwards (FallbackRuns), so the next message goes to the thread's own model.
import { classifyError } from "./drivers/retry.ts";
import type { ModelSelection } from "./contracts.ts";
import { ownRequest, type QuotaRequest, type SettledTurn } from "./quota-switch.ts";
import { conversationLanguage, serverLine } from "./server-lines.ts";

export interface FallbackChainConfig { enabled: boolean; chain: ModelSelection[] }

/** The chain that applies now: empty unless it is on, so every caller is a no-op while it is off. */
export function activeChain(config: FallbackChainConfig | undefined): ModelSelection[] {
  return config?.enabled && config.chain.length ? config.chain : [];
}

export const samePair = (a: Pick<ModelSelection, "instanceId" | "model">, b: Pick<ModelSelection, "instanceId" | "model">): boolean =>
  a.instanceId === b.instanceId && a.model === b.model;

const TRIGGERS: ReadonlySet<string> = new Set([
  "rate_limited", "overloaded", "server_error", "connection_reset", "timeout", // provider 5xx / 429 / overloaded
  "quota", "auth", "unknown_model", "not_found", // limit, sign-in, model missing or refused
  "terminal_exit", "unknown", // the engine died without a reason of its own
  "missing_cli", "invalid_credentials", "inactive_subscription", "insufficient_funds", "quota_or_region_restriction", "upstream_outage", "model_catalog_outage",
]);

/** Whether a failure of this kind is worth another model: never a stop by the person, a tool's own error, a provider's
 * safety block or a malformed request, which the next model would meet the same way. */
export function fallbackTrigger(failure: { text?: string; stopReason?: string | null }): { trigger: boolean; reason: string } {
  if (failure.stopReason === "tool_error") return { trigger: false, reason: "tool_error" };
  if (failure.stopReason === "interrupted" || failure.stopReason === "cancelled") return { trigger: false, reason: "interrupted" };
  const { reason } = classifyError({ text: failure.text ?? "" });
  return { trigger: TRIGGERS.has(reason), reason };
}

/** What happened to one person's message on its way down the chain. */
export interface FallbackRun {
  messageId: string;
  /** The thread's own model, which it goes back to. */
  original: ModelSelection;
  /** The model answering now, once moved. */
  active?: ModelSelection;
  /** Every model this message has run on or been refused by, as instance + model pairs. */
  tried: ModelSelection[];
  /** The answer is in (or the chain ran out): the next turn of the thread puts the thread back on `original`. */
  done: boolean;
}

/** One walk per thread at a time. A run outlives its fallback turn until the thread is put back. */
export class FallbackRuns {
  readonly #byThread = new Map<string, FallbackRun>();

  get(threadId: string): FallbackRun | undefined { return this.#byThread.get(threadId); }

  /** The run a failing turn belongs to: the one already walking this thread (its resend carries a new message id), else a new one. */
  begin(threadId: string, messageId: string, current: ModelSelection): FallbackRun {
    const held = this.#byThread.get(threadId);
    if (held && !held.done && held.active && samePair(held.active, current)) {
      held.messageId = messageId;
      return held;
    }
    const run: FallbackRun = { messageId, original: current, tried: [current], done: false };
    this.#byThread.set(threadId, run);
    return run;
  }

  /** The first chain entry that is neither the current model nor one already tried; null at the end of the chain. */
  next(run: FallbackRun, chain: readonly ModelSelection[], current: ModelSelection): ModelSelection | null {
    if (!run.tried.some((pair) => samePair(pair, current))) run.tried.push(current);
    return chain.find((entry) => !samePair(entry, current) && !run.tried.some((pair) => samePair(pair, entry))) ?? null;
  }

  skip(run: FallbackRun, entry: ModelSelection): void { run.tried.push(entry); }

  moved(run: FallbackRun, to: ModelSelection): void { run.active = to; run.tried.push(to); }

  /** The message is settled, answered or not. The thread goes back at its next turn, or at once when it can. */
  finish(threadId: string): FallbackRun | undefined {
    const run = this.#byThread.get(threadId);
    if (run && run.active) run.done = true;
    else if (run) this.#byThread.delete(threadId);
    return run;
  }

  /** A run that has finished and not yet been put back: the turn start or the settle puts it back, then forgets it. */
  pendingRestore(threadId: string): FallbackRun | undefined {
    const run = this.#byThread.get(threadId);
    return run?.done && run.active ? run : undefined;
  }

  forget(threadId: string): void { this.#byThread.delete(threadId); }
}

export interface FallbackChainDeps {
  config: () => FallbackChainConfig | undefined;
  runs: FallbackRuns;
  request: (threadId: string) => QuotaRequest | undefined;
  /** The turn's own last error, else its stop reason in words. */
  cause: (event: SettledTurn) => string | undefined;
  /** The model the thread runs on now. */
  current: (botId: string, threadId: string) => ModelSelection | undefined;
  /** The latest message of the person's in this thread. */
  latestUserMessageId: (threadId: string) => string | undefined;
  /** The message is one a bot delivered, which is never resent in the person's name. */
  relayed: (threadId: string, messageId: string | undefined) => boolean;
  /** Part of the request already ran (a tool, a file, text): another model would repeat it. */
  ranWork: (threadId: string, request: QuotaRequest, event: SettledTurn, cause: string | undefined) => boolean;
  /** Null when `entry` can take this thread now (enabled, same tools and workspace, allowed), else why not. */
  refusal: (botId: string, threadId: string, from: ModelSelection, entry: ModelSelection) => { selection: ModelSelection } | { error: string };
  /** Moves the thread to `to` and puts the message in again there. Throws when it cannot. */
  moveAndResend: (botId: string, threadId: string, from: ModelSelection, to: ModelSelection, request: QuotaRequest) => Promise<void>;
  /** Moves the thread back to its own model, when it is still on `from`. */
  restore: (botId: string, threadId: string, from: ModelSelection, to: ModelSelection) => void;
  notice: (threadId: string, text: string) => void;
  name: (selection: ModelSelection) => string;
}

export interface FallbackChain {
  /** After a turn failed past its own retries. Resolves true when another model took the message. Never rejects. */
  turnFailed(botId: string, event: SettledTurn, internal: boolean, settled?: Promise<unknown>): Promise<boolean>;
  /** The turn ended without a further fallback: the thread goes back to its own model. */
  turnEnded(botId: string, threadId: string): void;
}

export function createFallbackChain(deps: FallbackChainDeps): FallbackChain {
  const turnFailed = async (botId: string, event: SettledTurn, internal: boolean, settled?: Promise<unknown>): Promise<boolean> => {
    const chain = activeChain(deps.config());
    if (!chain.length) return false;
    const { threadId } = event;
    try {
      // Read before any await: the record is this turn's only now.
      const request = deps.request(threadId);
      const cause = deps.cause(event);
      if (!ownRequest(request, event.turnId, internal) || !request.messageId || deps.relayed(threadId, request.messageId)) return false;
      if (!fallbackTrigger({ ...(cause ? { text: cause } : {}), stopReason: event.stopReason }).trigger) return false;
      const from = deps.current(botId, threadId);
      if (!from) return false;
      await settled;
      if (deps.request(threadId) !== request || request.stopped || deps.current(botId, threadId) === undefined) return false;
      // Another path (a limit takeover) already moved the thread, or a newer message arrived: nothing to retry.
      const now = deps.current(botId, threadId)!;
      if (!samePair(now, from) || deps.latestUserMessageId(threadId) !== request.messageId) return false;
      if (deps.ranWork(threadId, request, event, cause)) return false;
      const run = deps.runs.begin(threadId, request.messageId, from);
      for (let entry = deps.runs.next(run, chain, from); entry; entry = deps.runs.next(run, chain, from)) {
        const checked = deps.refusal(botId, threadId, from, entry);
        if ("error" in checked) { deps.runs.skip(run, entry); continue; }
        deps.runs.moved(run, checked.selection);
        const answered = serverLine(conversationLanguage(threadId), "server.fallback.answered", { from: deps.name(from), to: deps.name(checked.selection) });
        deps.notice(threadId, `recovery: ${answered}`);
        try {
          await deps.moveAndResend(botId, threadId, from, checked.selection, request);
          return true;
        } catch {
          run.active = undefined;
          continue;
        }
      }
      deps.runs.finish(threadId);
      return false;
    } catch (error) {
      console.warn(`fallback chain: could not continue ${threadId}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };

  const turnEnded = (botId: string, threadId: string): void => {
    const run = deps.runs.finish(threadId);
    if (!run?.active) return;
    try {
      deps.restore(botId, threadId, run.active, run.original);
      deps.runs.forget(threadId);
    } catch { /* the next turn start tries again */ }
  };

  return { turnFailed, turnEnded };
}
