# OLC AI App Releases (DMG, EXE, AppImage, APK)

All installable binaries for **OLC Desktop** and **OLC Phone** are hosted on GitHub Releases:

- **Releases Page:** https://github.com/bakipakilaki-cpu/OLC-AI/releases/latest
- **macOS (Apple Silicon DMG):** `OLC.Desktop-1.0.0-arm64.dmg`
- **macOS (ZIP):** `OLC.Desktop-1.0.0-arm64-mac.zip`
- **Windows (Installer EXE):** `OLC.Desktop.Setup.1.0.0.exe`
- **Windows (Portable EXE):** `OLC.Desktop.1.0.0.exe`
- **Linux (AppImage):** `OLC.Desktop-1.0.0-arm64.AppImage`
- **Android (APK):** `OLC-Phone-1.0.0.apk`

## Automated Builds
Pushing a `v*` tag (e.g., `v1.0.1`) automatically triggers `.github/workflows/build-releases.yml` to build macOS DMG, Windows EXE, and Linux AppImage and publish them to GitHub Releases.
