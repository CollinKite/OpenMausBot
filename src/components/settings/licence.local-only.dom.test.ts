// @vitest-environment happy-dom
// Local-only fork: a server's Settings shows no licence card and no seat banner (plan, seats and "renew from your MausBot
// account" are sales text), and never reads GET /api/license. Uses the real LOCAL_ONLY flag (no mock);
// LicenceCard.dom.test.ts covers upstream's card and banner themselves.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale, t } from "@/lib/i18n";
import type { AppSettingsSection } from "@/state/store";
import { LOCAL_ONLY } from "../../../shared/local-only";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A licence that would show both the card and the seat banner upstream: valid, from a file, over its seats.
const fixture = vi.hoisted(() => {
  const OVER_SEATS = {
    valid: true, source: "file", plan: "business-server", seats: 20, expiresAt: "2026-12-31", expiresInDays: 34, graceEndsAt: null,
    graceDaysLeft: null, seatsUsed: 23, seatDomains: [], files: true, shown: true, connected: true,
  };
  const calls: string[] = [];
  const answer = (path: string) => {
    calls.push(path);
    return path.startsWith("/api/license") ? Promise.resolve(OVER_SEATS) : new Promise(() => {});
  };
  return { section: "overview" as AppSettingsSection, advanced: false, calls, answer };
});
vi.mock("@/state/api", async (importOriginal) => ({ ...await importOriginal<typeof import("@/state/api")>(), api: vi.fn(fixture.answer) }));
vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  return {
    ...actual,
    api: vi.fn(fixture.answer),
    useStore: () => ({ state: { ...actual.initialState, appSettingsSection: fixture.section, config: { composio: { configured: false }, features: {} }, instances: [], bots: [] }, dispatch: vi.fn() }),
  };
});
vi.mock("../WindowPlaceTitle", () => ({ useWindowPlace: () => null, windowPlaceName: () => "This computer" }));
// Not this computer's own page and no Cloud home: Settings names the place a server.
vi.mock("@/lib/companion-bridge", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/companion-bridge")>(), pageIsThisComputer: () => false }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => fixture.advanced, setAdvancedMode: vi.fn(), readAdvancedMode: () => fixture.advanced }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("../DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: { host: { platform: "darwin" } } }), windowFramed: () => false }));

import { SettingsModal } from "../SettingsModal";
import { preloadSettingsPages } from "./pages/SettingsPageBody";

// Settings pages load lazily: without this a page can still be its loading cards and a "not shown" check proves nothing.
beforeAll(() => preloadSettingsPages());

const pending = { state: () => new Promise(() => {}) };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  fixture.calls.length = 0;
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  (window as { ogb?: unknown }).ogb = { platform: "darwin", companion: pending, environments: pending };
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (window as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
  setLocale("en");
});

const open = async (section: AppSettingsSection, advanced: boolean) => {
  fixture.section = section;
  fixture.advanced = advanced;
  act(() => root.render(createElement(SettingsModal)));
  for (let round = 0; round < 3; round += 1) await act(async () => {});
  expect(document.querySelector("[data-settings-skeleton]"), `${section} drew its loading cards, not the page`).toBeNull();
  return document.body.innerHTML;
};

describe("local-only Settings on a server: no licence", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  for (const advanced of [false, true]) {
    for (const section of ["overview", "general", "ai"] as AppSettingsSection[]) {
      it(`${section} in ${advanced ? "Advanced" : "Simple"} shows no licence card or seat banner and never reads the licence`, async () => {
        const html = await open(section, advanced);
        expect(html).toContain(`data-settings-page-open="${section}"`);
        expect(fixture.calls.filter((path) => path.startsWith("/api/license"))).toEqual([]);
        expect(document.querySelector("[data-seat-banner]")).toBeNull();
        for (const key of ["settings.licence.title", "settings.licence.seats", "settings.licence.pasteTitle", "settings.licence.plan.businessServer"] as const) {
          expect(document.body.textContent, key).not.toContain(t(key));
        }
        expect(document.body.textContent).not.toContain("seats on its plan");
      });
    }
  }

  it("is a server's own page, where upstream would mount the card: its Updates row shows", async () => {
    await open("overview", false);
    expect(document.body.textContent).toContain(t("settings.overview.glance"));
    expect(document.body.textContent).toContain(t("settings.updates.title"));
  });
});
