# Tenji Integrated Server

Integration workspace for embedding the Seanime Go server into Tenji.

## Current state

This repository currently contains the unsigned iOS build pipeline and native-framework integration bootstrap. It is **not yet a completed application integration**: first-launch setup, Settings → Server UI, automatic local-server lifecycle, and full runtime verification still need implementation and testing.

## Build

1. Open **Actions → Build unsigned iOS IPA → Run workflow**.
2. Download the `Tenji-unsigned-IPA` artifact from the completed run.
3. Sign the IPA with your preferred sideloading tool before installing it.

The workflow builds the Seanime Go iOS framework from the Seanime source, injects the existing mobile Expo native module into Tenji, then packages the resulting app without Apple code signing.

## Sources

- [Seanime backend](https://github.com/5rahim/seanime)
- [Seanime Tenji](https://github.com/5rahim/seanime-tenji)
- [Seanime Server Mobile](https://github.com/5rahim/seanime-server-mobile)

## Important iOS limitation

iOS may suspend background execution. The mobile server's keep-alive mechanism is best-effort and does not make iOS behave like a continuously running desktop/server OS. The IPA is unsigned and must be signed for sideloading.
