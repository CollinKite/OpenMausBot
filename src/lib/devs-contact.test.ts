import { describe, expect, it, vi } from "vitest";
// Upstream behaviour: the fork's LOCAL_ONLY is off here (devs-contact.local-only.test.ts covers the fork).
vi.mock("../../shared/local-only", () => ({ LOCAL_ONLY: false }));
import { asksDevsEmail, mayAskDevsEmail, type DevsContactFacts } from "./devs-contact";
import type { SessionState } from "./session";

const owner = (email?: string): SessionState => ({ kind: "session", id: "s", label: "Mac", scopes: ["admin"], expiresAt: 0, ...(email ? { email } : {}) });
const facts = (over: Partial<DevsContactFacts>): DevsContactFacts => ({ session: { kind: "loopback" }, profileEmail: "", team: false, usageData: true, ...over });

describe("asksDevsEmail", () => {
  it("asks the desktop owner who has no profile email, or an unusable one", () => {
    expect(asksDevsEmail(facts({}))).toBe(true);
    expect(asksDevsEmail(facts({ profileEmail: "not an address" }))).toBe(true);
    expect(asksDevsEmail(facts({ profileEmail: " Ada@Example.com " }))).toBe(false);
  });

  it("asks an owner's session only when neither its own address nor the profile's is known", () => {
    expect(asksDevsEmail(facts({ session: owner() }))).toBe(true);
    expect(asksDevsEmail(facts({ session: owner("ada@example.com") }))).toBe(false);
    expect(asksDevsEmail(facts({ session: owner(), profileEmail: "ada@example.com" }))).toBe(false);
  });

  it("never asks who cannot save the owner's profile, or when no report would be sent", () => {
    expect(asksDevsEmail(facts({ session: { kind: "session", id: "s", label: "Guest", scopes: [], expiresAt: 0 } }))).toBe(false);
    expect(asksDevsEmail(facts({ team: true }))).toBe(false);
    expect(asksDevsEmail(facts({ usageData: false }))).toBe(false);
    expect(asksDevsEmail(facts({ session: null }))).toBe(false);
    expect(asksDevsEmail(facts({ session: { kind: "unreachable", error: "down" } }))).toBe(false);
    expect(asksDevsEmail(facts({ session: { kind: "loopback", trust: "service" } }))).toBe(false);
  });

  it("lets the store alone rule out asking, before any session is read", () => {
    expect(mayAskDevsEmail({ profileEmail: "", team: false, usageData: true })).toBe(true);
    expect(mayAskDevsEmail({ profileEmail: "ada@example.com", team: false, usageData: true })).toBe(false);
    expect(mayAskDevsEmail({ profileEmail: "", team: true, usageData: true })).toBe(false);
    expect(mayAskDevsEmail({ profileEmail: "", team: false, usageData: false })).toBe(false);
  });
});
