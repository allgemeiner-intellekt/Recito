# Security Policy

## Keys and data

Recito stores provider configurations, including API keys, only in `chrome.storage.local`. They are never synced and are sent only to the provider endpoint you configured. Recito has no analytics, telemetry or crash reporting, and makes no network requests other than to your TTS provider.

The permissions it requests are declared in [`manifest.config.ts`](./manifest.config.ts).

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's **Report a vulnerability** button on the repository's Security tab rather than in a public issue, and allow reasonable time for a fix before disclosure.
