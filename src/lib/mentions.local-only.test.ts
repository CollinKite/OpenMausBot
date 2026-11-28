import { describe, expect, it } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";
import { mentionRanges } from "./mentions";

const tagged = (text: string, peers: Parameters<typeof mentionRanges>[1] = []) =>
  mentionRanges(text, peers).map((range) => text.slice(range.start, range.end));

describe("@devs in the local-only fork", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it("draws no @devs tag, in any case or position", () => {
    expect(tagged("@devs the page froze, @Devs! and @DEVS")).toEqual([]);
    expect(tagged("@devs")).toEqual([]);
  });

  it("still draws bots and @everyone as tags", () => {
    expect(tagged("@devs ask @Scout", [{ name: "Scout" }])).toEqual(["@Scout"]);
    expect(mentionRanges("hi @everyone", [], true)).toEqual([{ start: 3, end: 12 }]);
  });

  it("draws a bot that is named Devs, with its colour", () => {
    expect(mentionRanges("@devs hi", [{ name: "Devs", color: "blue" }]).map((range) => range.color)).toEqual(["#377FE6"]);
  });
});
