// Fork: with the real LOCAL_ONLY flag, a bot that can't take meeting notes names only the local fix, never MausBot Cloud.
import { describe, expect, it } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only.ts";
import { meetingsUnavailablePrompt, MEETINGS_NEED_CLOUD_COMPUTER } from "./prompt.ts";

describe("meeting notes unavailable, local-only fork", () => {
  it("runs with the real flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });
  it("points at the Boat key only, with no cloud upsell", () => {
    expect(MEETINGS_NEED_CLOUD_COMPUTER).toBe("Meeting notes run on a cloud computer, and none is set up here. Add a Boat key in Settings → Desktops & browser.");
    const prompt = meetingsUnavailablePrompt({ agentsTools: true, cloudComputer: false });
    expect(prompt).toContain(MEETINGS_NEED_CLOUD_COMPUTER);
    expect(prompt).not.toMatch(/MausBot Cloud|My Cloud|upgrade|subscribe/i);
  });
});
