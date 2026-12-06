# Recito

Open-source Chrome extension that reads web pages aloud with word-by-word highlighting. Bring your own key for Xiaomi MiMo, OpenAI, or any OpenAI-compatible text-to-speech service. Keys stay in your browser.

## What it does

- Reads the main content of a page, an email in Gmail, a WeRead chapter, or just the text you select.
- Highlights the spoken word and sentence, follows along as you read, and lets you click any sentence to jump there.
- Remembers your place on each page for a week.
- Fails over to another key for the same provider when one is rate-limited, out of quota or unreachable.

Shortcuts: `Alt+Shift+Space` play/pause, `Alt+Shift+Right`/`Left` skip. Change them at `chrome://extensions/shortcuts`.

## Providers

- **Xiaomi MiMo** uses `mimo-v2.5-tts` and its built-in voices. It has no speed control. Saved configurations on the official endpoint move to v2.5 automatically; if your saved voice is no longer offered, pick a new one in Settings. `mimo_default` is whichever voice the deployment cluster defaults to.
- **OpenAI** uses the Realtime API (`gpt-realtime-2.1-mini`). An OpenAI configuration pointing at another host keeps using `/audio/speech`.
- **Custom** works with any service exposing OpenAI-compatible `/audio/speech` (and optionally `/audio/voices`). Set the base URL, model and key.

Add several keys for one provider to enable failover; custom keys fail over to each other only when they share a base URL. Groq and ElevenLabs are no longer supported: old configurations show as unsupported in Settings until you delete them.

## Install

**From a cloud build** (no Node.js needed): open [Actions → CI](https://github.com/allgemeiner-intellekt/Recito/actions/workflows/ci.yml), pick a successful `main` run (or **Run workflow** for a fresh one), download the **recito-chrome** artifact, unzip it somewhere permanent, then in `chrome://extensions` enable Developer mode and **Load unpacked** that folder. To update, replace the folder's contents and click **Reload**.

**Ardia on macOS**: with [GitHub CLI](https://cli.github.com) signed in, run [`update-extension.command`](./update-extension.command). It downloads the latest `main` build into this repository's `dist` folder without touching it on failure. Load `dist` unpacked once; afterwards just click **Reload** in `chrome://extensions`.

**From source**: `npm install && npm run build`, then load `dist` unpacked. `npm run dev` rebuilds on change.

## More

- [CONTRIBUTING.md](./CONTRIBUTING.md) for development
- [SECURITY.md](./SECURITY.md) for how keys are handled
- MIT [license](./LICENSE)
