// Local-only fork: the cloud backend picker offers only a self-hosted VPS button, never Boat, whichever is saved. Runs with the
// real LOCAL_ONLY flag (no mock).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL_ONLY } from "../../shared/local-only";

const fixture = vi.hoisted(() => ({ config: null as unknown }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, config: fixture.config }, dispatch: vi.fn() }) };
});

const { CloudBackendPicker } = await import("./CloudBackendPicker");
const picker = (value: "box" | "vps") => renderToStaticMarkup(createElement(CloudBackendPicker, { value, onChange: () => {} }));

describe("CloudBackendPicker in the local-only fork", () => {
  afterEach(() => { fixture.config = null; });

  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  it.each(["box", "vps"] as const)("offers only a self-hosted VPS, with %s saved", (value) => {
    fixture.config = { cloudHome: false };
    const buttons = [...picker(value).matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
    expect(buttons).toEqual(["Self-hosted VPS"]);
  });
});
