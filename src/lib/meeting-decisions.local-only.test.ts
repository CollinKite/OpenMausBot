// Local-only fork: "Who answers in meetings" offers only the person's own Jev key, never a Cloud plan, a plans page or
// a Cloud sign-in, whatever the desktop reports about an account. Runs with the real LOCAL_ONLY flag.
import { describe, expect, it } from "vitest";
import type { ConfigStatus } from "@/state/store";
import { LOCAL_ONLY } from "../../shared/local-only";
import type { CloudPlanView } from "./cloud-plan";
import { meetingDecisionsView } from "./meeting-decisions";

type Meetings = NonNullable<NonNullable<ConfigStatus["decider"]>["meetings"]>;
const config = (meetings: Meetings, enabled = false) => ({
  decider: { provider: "jev", configured: false, enabled, jobs: { roomRouting: true }, meetings },
}) as ConfigStatus;
const plan = (view: CloudPlanView, tier?: string) => ({
  view, account: view.kind === "paid" ? { entitlement: { plan: "pro" as const, status: "active" as const, expiresAt: null, version: 1, ...(tier ? { tier } : {}) } } : null,
});
const nothing = config({ enabled: false });

describe("meeting decisions in the local-only fork", () => {
  it("runs with the fork's flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("offers only the person's own key, whatever the account state", () => {
    const states = [
      null,
      plan({ kind: "signed-out" }),
      plan({ kind: "free" }),
      plan({ kind: "free", invited: true }),
      plan({ kind: "reauth", label: "Pro", reason: "expired" }),
      plan({ kind: "unknown" }),
      plan({ kind: "paid", label: "Pro", checking: false }, "starter"),
      plan({ kind: "paid", label: "Pro", checking: false }, "max"),
    ];
    for (const state of states) {
      const view = meetingDecisionsView(nothing, state as never);
      expect(view).toEqual({ line: "decider.meetings.own", addKey: true });
      expect(view).not.toHaveProperty("plans");
      expect(view).not.toHaveProperty("signIn");
    }
  });

  it("still says a key is in use, or that fast decisions are off", () => {
    expect(meetingDecisionsView(config({ by: "key", enabled: true }, true), plan({ kind: "free" }))).toEqual({ ready: true, line: "decider.meetings.byKey" });
    expect(meetingDecisionsView(config({ by: "key", enabled: false }), plan({ kind: "signed-out" }))).toEqual({ line: "decider.meetings.masterOff" });
  });

  it("shows nothing on a Team Cloud or hosted workspace, as upstream does", () => {
    expect(meetingDecisionsView({ ...nothing, team: { id: "t", name: "T", role: "owner" } } as ConfigStatus, null)).toBeNull();
    expect(meetingDecisionsView({ ...nothing, hostedWorkspace: true } as ConfigStatus, null)).toBeNull();
  });

  it("on a personal Cloud page offers only the own key, never the Pro and Max plan line", () => {
    expect(meetingDecisionsView({ ...nothing, cloudHome: true } as ConfigStatus, plan({ kind: "free" }) as never)).toEqual({ line: "decider.meetings.own", addKey: true });
    const byPlan = meetingDecisionsView({ ...config({ by: "plan", enabled: false }), cloudHome: true } as ConfigStatus, null);
    expect(byPlan?.line).not.toBe("decider.meetings.byCloud");
    expect(byPlan).not.toHaveProperty("plans");
  });
});
