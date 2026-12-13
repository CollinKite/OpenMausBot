/** An official Codex row run on one of its model's service tiers (`gpt-5.5+priority`, the catalog's Fast). The driver sends
 * the tier as turn/start's `serviceTierForTurn`, for that turn only. A plain row sends `"default"` (Standard), so it never
 * inherits a Fast tier from the thread or config, unless the model's own default tier is a fast one: that row is the model
 * at its default, so it sends no tier and keeps it. */
export const TIERED_ID = /^(.+)\+([a-z][a-z0-9_-]*)$/i;
export const SEP = "::";
export const MODEL_ID = /^[\w][\w./:+-]*$/;

/** Reserved row suffix for the Daybreak Blue cyber access program (`gpt-6-sol+daybreak-blue`). It is not a service tier. */
export const DAYBREAK_BLUE_SUFFIX = "+daybreak-blue";

/** The base model of an official Daybreak Blue row and the `cyberAccessProgram` turn/start sends for it; null for any other
 * id (provider-qualified ids keep their `+`). The driver sends it on that turn only, so a plain row stays automatic. */
export function codexCyberOf(id: string): { model: string; cyberAccessProgram: "daybreakBlue" } | null {
  if (id.includes(SEP) || !MODEL_ID.test(id) || !id.endsWith(DAYBREAK_BLUE_SUFFIX)) return null;
  const model = id.slice(0, -DAYBREAK_BLUE_SUFFIX.length);
  // No combined rows: a base that is itself a variant (`gpt-6-sol+priority+daybreak-blue`) is not a Daybreak row.
  return model && !TIERED_ID.test(model) ? { model, cyberAccessProgram: "daybreakBlue" } : null;
}

/** The base model and tier of an official Fast row; null for any other id, so a provider-qualified `local::foo+priority` keeps its `+`.
 * A Daybreak Blue row is never a tier. */
export function codexTierOf(id: string): { model: string; tier: string } | null {
  if (id.includes(SEP) || !MODEL_ID.test(id) || id.endsWith(DAYBREAK_BLUE_SUFFIX)) return null;
  const tiered = TIERED_ID.exec(id);
  return tiered ? { model: tiered[1], tier: tiered[2] } : null;
}

/** The model a Codex thread runs on for any official variant row (Fast or Daybreak Blue); the id itself when plain. */
export function codexBaseModelOf(id: string): string {
  return codexCyberOf(id)?.model ?? codexTierOf(id)?.model ?? id;
}
