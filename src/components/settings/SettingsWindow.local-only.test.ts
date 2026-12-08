// Local-only fork: the Settings window shows no Privacy page, section or switch (usage data, Off the grid, daily
// check-in): the fork is always Off the grid. Uses the real LOCAL_ONLY
// flag (no mock); SettingsWindow.test.ts covers upstream's window with the flag off.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale, t } from "@/lib/i18n";
import type { AppSettingsSection } from "@/state/store";
import { LOCAL_ONLY } from "../../../shared/local-only";

const fixture = vi.hoisted(() => ({ section: "general" as AppSettingsSection, advanced: false }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
  useStore: () => ({ state: { appSettingsSection: fixture.section, appSettingsPhonePairing: 0, appSettingsCloudLink: 0, instances: [], bots: [], config: {}, activeView: "chat" }, dispatch: vi.fn() }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => fixture.advanced, setAdvancedMode: vi.fn(), readAdvancedMode: () => fixture.advanced }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("../DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: { host: { platform: "darwin" } } }), windowFramed: () => false }));

import { SettingsModal } from "../SettingsModal";
import { preloadSettingsPages } from "./pages/SettingsPageBody";

// Settings pages load lazily: without this every page renders its loading cards and a "not shown" check proves nothing.
beforeAll(() => preloadSettingsPages());

const pending = { state: () => new Promise(() => {}) };

beforeEach(() => {
  fixture.section = "general";
  fixture.advanced = false;
  vi.stubGlobal("window", { ogb: { platform: "darwin", companion: pending, environments: pending, desktopAnalytics: { enabled: () => true, set: async () => {} } } });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.stubGlobal("location", { host: "127.0.0.1:4100" });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  setLocale("en");
});
afterEach(() => { vi.unstubAllGlobals(); setLocale("en"); });

const render = (section: AppSettingsSection, advanced: boolean) => {
  fixture.section = section;
  fixture.advanced = advanced;
  const html = renderToStaticMarkup(createElement(SettingsModal));
  expect(html, `${section} drew its loading cards, not the page`).not.toContain("data-settings-skeleton");
  return html;
};

describe("local-only Settings window: no usage analytics", () => {
  it("ships with the local-only flag on", () => {
    expect(LOCAL_ONLY).toBe(true);
  });

  for (const advanced of [false, true]) {
    for (const section of ["general", "app"] as AppSettingsSection[]) {
      it(`${section} in ${advanced ? "Advanced" : "Simple"} has no Privacy section and no Usage analytics switch`, () => {
        const html = render(section, advanced);
        expect(html).toContain(`data-settings-page-open="${section}"`);
        expect(html).not.toContain('data-settings-block="privacy"');
        for (const key of ["settings.privacy.usageData.title", "settings.privacy.offTheGrid.title", "settings.privacy.checkin.title"] as const) {
          expect(html).not.toContain(t(key));
        }
        expect(html).not.toContain('data-settings-page="privacy"');
        expect(html).not.toContain("docs/analytics.md");
      });
    }
  }

  it("opening the Privacy page directly shows none of its switches", () => {
    const html = render("privacy" as AppSettingsSection, true);
    expect(html).not.toContain('data-settings-page-open="privacy"');
    for (const key of ["settings.privacy.usageData.title", "settings.privacy.offTheGrid.title", "settings.privacy.checkin.title"] as const) {
      expect(html).not.toContain(t(key));
    }
  });

  it("still shows General's other sections", () => {
    expect(render("general", true)).toContain('data-settings-block="notifications"');
  });
});

// Fork feature: Settings → AI → Fallback models, an Advanced-only section on the AI page (AiPage.tsx).
describe("Fallback models on the AI page", () => {
  it("Advanced shows the Fallback models section after Backup model", () => {
    const html = render("ai", true);
    expect(html).toContain('data-settings-page-open="ai"');
    const backup = html.indexOf('data-settings-block="backup-model"'), chain = html.indexOf('data-settings-block="fallback-chain"');
    expect(backup).toBeGreaterThan(-1);
    expect(chain).toBeGreaterThan(backup);
    expect(html).toContain(t("settings.fallback.title"));
  });

  it("Simple has no Fallback models section", () => {
    const html = render("ai", false);
    expect(html).toContain('data-settings-page-open="ai"');
    expect(html).not.toContain('data-settings-block="fallback-chain"');
  });
});
