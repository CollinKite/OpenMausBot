# OpenMausBot, local-only fork

This is an unofficial fork of [OpenMausBot](https://github.com/milind-soni/OpenMausBot) by Milind Soni and the
OpenMausBot contributors. It is not affiliated with or endorsed by the upstream project. It is kept in step with every
upstream release.

## What is different

Every change sits behind one flag, `LOCAL_ONLY` (in `shared/local-only.ts`, `electron/local-only.mjs` and
`electron/preload.cjs`), so upstream merges stay small.

- **No usage analytics.** Nothing is sent to PostHog: the library never loads, no events, no daily snapshot, no desktop
  launch events. The Usage analytics switch is removed from Settings.
- **No automatic bug reports.** `@devs` is ordinary chat text. The app does not send reports, retry queued reports, or
  poll for report status. Phone pairing and connections to your own OpenMausBot servers are available.
- **No cloud sales.** No MausBot Cloud ads, trials, plans, upsells or purchase screens, and no announcement cards.
- **No auto-updater.** The app does not download or install upstream builds. Update by pulling this repo and rebuilding.
- **Fresh model lists.** Model catalogs refresh on their own (every 15 minutes, hourly in the background, and when the
  model picker opens).
- **Fallback models.** Settings → AI → Backup model → Fallback models (Advanced): if a message fails, retry it on the
  next of up to 5 models. Off by default.
- **Daybreak Blue rows for Codex models.**

Everything else, local bots, engines, connected apps, computers, works as upstream.

## Build it (macOS, Apple silicon)

Needs Node 24+ and pnpm 10.

```sh
git clone https://github.com/CollinKite/OpenMausBot.git
cd OpenMausBot
pnpm install
OMB_MAC_SIGN_IDENTITY=<SHA-1 of your code-signing certificate> node scripts/build-mac-local.mjs
```

The app is in `release/mac-arm64/OpenMausBot.app`. Your data lives in `~/.openmausbot` and survives rebuilds.

**Keep macOS permissions across updates.** macOS ties Accessibility, Screen Recording, Microphone and Speech
Recognition to the app's code signature. Sign every build with the same certificate (any Developer ID Application or
Apple Development certificate; list yours with `security find-identity -v -p codesigning`) and the permissions carry
over to each new build. After building, the script checks the new build against `/Applications/OpenMausBot.app` and
exits non-zero if installing it would lose permissions; run the check on its own with
`node scripts/mac-signing-gate.mjs --candidate release/mac-arm64/OpenMausBot.app`. Moving to a new certificate, or from
an official upstream build, needs the permissions re-added once. Without a certificate, `node scripts/build-mac-local.mjs
--adhoc` still builds, but macOS treats every build as a new app and the permissions must be re-added after each install.

## Running the tests

`vitest` runs test files side by side here, on 60% of the cores; upstream's default is one file at a time. Set
`OMB_VITEST_WORKERS=1` for that, or another count.

## License

Apache License 2.0, the same as upstream (see `LICENSE` and `NOTICE`). Files changed by this fork are listed by
`git diff` against the upstream `main` branch.
