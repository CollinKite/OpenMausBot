// Local-only fork: there is no @devs, so the composer never holds a message to ask for an email address, whoever is
// signed in and whatever the store says. Uses the real LOCAL_ONLY flag (no mock).
import { describe, expect, it } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import { asksDevsEmail, mayAskDevsEmail, type DevsContactFacts } from "./devs-contact";

const facts = (over: Partial<DevsContactFacts>): DevsContactFacts => ({ session: { kind: "loopback" }, profileEmail: "", team: false, usageData: true, ...over });

describe("local-only: no @devs email ask", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("never asks, for any owner, address, team or usage-data state", () => {
    const sessions: DevsContactFacts["session"][] = [{ kind: "loopback" }, null,
      { kind: "session", id: "s", label: "Mac", scopes: ["admin"], expiresAt: 0 },
      { kind: "session", id: "s", label: "Mac", scopes: ["admin"], expiresAt: 0, email: "not an address" }];
    for (const session of sessions) {
      for (const profileEmail of ["", undefined, "not an address"]) {
        for (const team of [false, true]) {
          for (const usageData of [true, false]) {
            const one = facts({ session, profileEmail, team, usageData });
            expect(mayAskDevsEmail(one), JSON.stringify(one)).toBe(false);
            expect(asksDevsEmail(one), JSON.stringify(one)).toBe(false);
          }
        }
      }
    }
  });
});
