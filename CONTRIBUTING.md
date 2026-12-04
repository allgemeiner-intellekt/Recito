# Contributing to Recito

1. `npm install`, then `npm run dev` and load `dist` unpacked in `chrome://extensions` (Developer mode).
2. Before opening a PR, run what CI runs: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
3. Branch from `main` and keep each PR to one concern, with tests for new behaviour.

[AGENTS.md](./AGENTS.md) describes the architecture.

## Adding a TTS provider

Implement `TTSProvider` (`src/lib/types.ts`) in `src/providers/<name>.ts`, then register it in `src/providers/registry.ts`, `src/lib/provider-support.ts` and, if it supports speed, `PROVIDER_SPEED_RANGES` in `src/lib/constants.ts`. Services that speak the OpenAI `/audio/speech` format can reuse `synthesizeSpeech` in `src/providers/openai-compatible.ts`.

## WeRead browser fixture

Run `npm run dev:weread` and open `http://127.0.0.1:5174/scripts/weread-prototype.html` to check capture, highlighting, scrolling and sentence seeking without TTS requests or touching `dist`. Click the run button, confirm `correct: true`, and use the sentence buttons or click text in both the Canvas region and the DOM tail.

The fixture uses synthetic layout. Before merging WeRead changes, also verify Chinese and English chapters in the live desktop reader, including chapter and font/layout changes, dragging, double clicks and forward/backward seeking.
