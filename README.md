# Tenji Integrated Server

Integration workspace for embedding the Seanime Go backend directly into Tenji, so Tenji can host its own library server without a separate Seanime Server Mobile installation.

## Integration included in the build

- Builds the Seanime Go backend as an iOS framework with gomobile.
- Embeds the backend web UI into the Go mobile package.
- Injects the existing Seanime native Expo module into Tenji.
- Automatically configures `http://127.0.0.1:43211` as Tenji's server URL on first launch, without showing the Change Server URL setup screen. This only configures the address; it does not start the embedded server.
- Starts and stops the embedded server manually from Settings → App → Embedded Server. The server runs only while Tenji remains in the foreground.
- Adds **Settings → App → Embedded Server**, with native process state, keep-alive state, data directory, HTTP reachability check, start, stop, and refresh controls.
- Adds **Settings → AniList Token Login**, with a token-entry flow that uses Seanime's existing `/api/v1/auth/login` and `/api/v1/auth/logout` endpoints, refreshes account-backed metadata after login, and stores the token in Seanime's server database.
- Masks the pasted access token while entering it and provides an AniList authorization link to obtain a fresh token.
- Adds **Settings → Extensions & Plugins**, using Seanime's real extension APIs and marketplace: browse and filter plugins/providers by type and language, install from marketplace or manifest, import repositories, enable/disable, uninstall, update safe extensions, approve plugin permissions, and edit extension preferences.
- Keeps the server-side plugin runtime and marketplace API in the embedded Seanime backend; the Tenji screen does not replace or emulate that runtime.
- Native Tenji can manage, install, configure, and authorize plugins. For plugins that provide custom trays or panels in Seanime's web client, the Extensions & Plugins screen also provides an **Open Seanime web interface** shortcut to the embedded server in the device browser; those custom web panels are not rendered inside Tenji's native screens.
- Preserves Tenji's existing player, manga reader, downloads, library, and offline features by keeping the original Tenji client and connecting it to the embedded backend.
- **Preserves torrent streaming end-to-end:** Tenji's existing torrent picker/controller, torrent settings and provider search, Seanime's `/api/v1/torrentstream/*` endpoints, stream-state WebSocket events, and native MPV playback handoff remain in the original Tenji app. The embedded Go backend is built from the full Seanime source (including its torrentstream, torrent client, direct-stream, and handler packages); it is not a reduced API-only server.
- The local Tenji server URL is the same origin used for torrent API requests and media stream URLs, so the torrent stream is served by the embedded Seanime process and played by Tenji's existing player. No separate Seanime Server app or manually entered server address is required for the default embedded setup.

## Build an unsigned iOS IPA

1. Open [Actions](https://github.com/PinkBlossom3/Tenji-Integrated-Server/actions).
2. Select **Build unsigned iOS IPA** and run the workflow, or use the latest push-triggered run.
3. Download the `Tenji-unsigned-IPA` artifact from a successful run.
4. Sign the IPA with your sideloading tool before installing it.

The IPA is intentionally unsigned. A successful GitHub Actions run and uploaded artifact are required before this repository can be considered build-verified.

## Source repositories

- [Seanime backend](https://github.com/5rahim/seanime)
- [Seanime Tenji](https://github.com/5rahim/seanime-tenji)
- [Seanime Server Mobile native bridge](https://github.com/5rahim/seanime-server-mobile)

## iOS limitation

The integration adds a graceful Go/Echo shutdown bridge so the Settings stop control can stop the server without closing Tenji. iOS can still suspend or terminate background apps; the mobile keep-alive is best-effort and cannot guarantee continuous server availability when Tenji is backgrounded.
