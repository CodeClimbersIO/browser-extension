# Ebb Browser Monitor

Browser extension that lets the [Ebb OS Monitor](https://github.com/CodeClimbersIO/os-monitor)
block distracting websites.

The OS Monitor can block native applications on its own, but it cannot see or
control what happens inside the browser. This extension is the bridge: it
reports the active tab's URL to the OS Monitor over a local WebSocket and
redirects any tab the OS Monitor decides to block.

## How it works

1. The background service worker discovers the OS Monitor's local WebSocket
   server (ports 8080–8090) and connects to it.
2. On every tab change or navigation it sends the active tab's URL to the OS
   Monitor.
3. When a URL is blocked, the OS Monitor replies with a `redirect_tab` message
   and the extension navigates that tab to the configured redirect URL.

The OS Monitor is the single source of truth for blocking decisions; the
extension keeps no blocklist of its own and clears any dynamic rules when it
disconnects.

The toolbar popup shows whether the extension is currently connected to the OS
Monitor.

## Development

```bash
npm install
npm run build          # builds dist/chrome and dist/firefox
npm run build:chrome
npm run build:firefox
npm run dev            # watch build via nodemon
```

Load the unpacked extension from `dist/chrome` (Chrome) or `dist/firefox`
(Firefox) while the Ebb OS Monitor is running.

## License

MIT. Originally forked from
[wakatime/browser-wakatime](https://github.com/wakatime/browser-wakatime).
