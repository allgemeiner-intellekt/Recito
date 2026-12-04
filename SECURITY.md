# Security Policy

## Keys and data

Recito stores provider configurations, including API keys, in `chrome.storage.local`. They are never synced and are sent only to the provider endpoint you configured. **Export** in Settings writes your keys in plain text to `recito-settings.json`; treat that file like a password. Recito has no analytics, telemetry or crash reporting, and makes no network requests other than to your TTS provider.

The permissions it requests are declared in [`manifest.config.ts`](./manifest.config.ts).

## Reporting a vulnerability

Please keep vulnerability details out of public issues. Open an issue asking the maintainers for a private contact, share the details there once one is given, and allow reasonable time for a fix before disclosure.
