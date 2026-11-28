# OpenMausBot, local-only fork

This is an unofficial fork of [OpenMausBot](https://github.com/milind-soni/OpenMausBot) by Milind Soni and the
OpenMausBot contributors. It is not affiliated with or endorsed by the upstream project. It is kept in step with every
upstream release.

## What is different

Every change sits behind one flag, `LOCAL_ONLY` (in `shared/local-only.ts`, `electron/local-only.mjs` and
`electron/preload.cjs`), so upstream merges stay small.

- **No usage analytics.** Nothing is sent to PostHog: the library never loads, no events, no daily snapshot, no desktop
  launch events. The Usage analytics switch is removed from Settings.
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
pnpm package:prepare && pnpm build:speech && pnpm build:cua
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dir --arm64
codesign --force --deep --sign - release/mac-arm64/OpenMausBot.app
```

The app is in `release/mac-arm64/OpenMausBot.app`. Your data lives in `~/.openmausbot` and survives rebuilds.

## License

Apache License 2.0, the same as upstream (see `LICENSE` and `NOTICE`). Files changed by this fork are listed by
`git diff` against the upstream `main` branch.
