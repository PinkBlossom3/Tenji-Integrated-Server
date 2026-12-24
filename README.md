# Tenji Integrated Server

Integration workspace for embedding the Seanime Go backend directly into Tenji, so Tenji can host its own library server without a separate Seanime Server Mobile installation.

## Integration included in the build

- Builds the Seanime Go backend as an iOS framework with gomobile.
- Embeds the backend web UI into the Go mobile package.
- Injects the existing Seanime native Expo module into Tenji.
- Starts the embedded server automatically on first launch when Tenji has no server URL configured.
- Connects Tenji to the local server at `http://127.0.0.1:43211`.
- Adds **Settings → App → Embedded Server**, with native process state, keep-alive state, data directory, HTTP reachability check, start, stop, and refresh controls.
- Preserves Tenji's existing player, manga reader, downloads, library, and offline features by keeping the original Tenji client and connecting it to the embedded backend.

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

The native bridge's iOS stop operation exits Tenji because the current Go server bridge does not expose a graceful in-process shutdown. The Settings screen warns before stopping. iOS can also suspend or terminate background apps; the mobile keep-alive is best-effort and cannot guarantee continuous server availability when Tenji is backgrounded.
