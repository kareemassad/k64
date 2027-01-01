<div align="center">

<img src="assets/brand.svg" width="76" alt="">

# k64

**Find the mistakes you keep making. Play them again.**

A local chess review app for Chess.com, Lichess and PGN files.

[Build for Windows](#build-for-windows) · [How it works](docs/guide.md) · [macOS (experimental)](docs/guide.md#macos-experimental)

<img src="docs/sideline.png" width="970" alt="Playing through a missed bishop capture in the Scandinavian Defense and comparing it with a queen retreat">

</div>

## Try it

Open **Library → Sample game**. Black has just played **8...exd5**. Hit **Show miss** to see what happens to the queen. Switch to **Best** to try the other line. Use the arrow keys to step through it and Esc to get back.

## Study your games

1. **Sync** your public usernames or import a PGN.
2. **Library** lets you analyze everything or just a few games. Try filtering for losses as White in the Scandinavian.
3. **Review** takes you to the key moves. Click **Why?** to compare lines on the board.
4. **Patterns** compares your openings by color. Pick a score to see recurring mistakes, check your progress, or jump to an example.
5. **Train** starts with fresh positions. Use **Retry** or **Solved** to revisit past attempts.

Stockfish 19 runs on your computer. Your games and practice history stay in a local SQLite file. Sync contacts the sites you choose. You can use PGNs offline.

## Build for Windows

You'll need [Rust](https://rustup.rs/), the MSVC C++ build tools, the Windows SDK and WebView2 on x64 Windows. From the repo folder, run these commands in PowerShell.

```powershell
.\build.ps1
.\dist\k64-native\k64.exe
```

The build downloads and verifies Stockfish. Each build updates `dist/k64-native` in place. Keep `stockfish.exe` beside `k64.exe` and keep the license and credit files with the app.

## What's in Git

The repo includes the Rust and Tauri source, web UI, chess assets, sample game, tests, build scripts and license notices. Use Git commits to revisit earlier versions. Compiled apps, downloaded engines, synced games and practice history stay local.

[Review controls](docs/guide.md#positional-coaching) · [Engine settings and data](docs/guide.md#data-and-analysis) · [Tests](docs/guide.md#testing-and-contributions)

k64 is independent of Chess.com and Lichess. Thanks to [Rook](https://github.com/kw3l/rook) for the review UI that helped get this started.

[GPL-3.0-or-later](LICENSE) · [Credits](NOTICES.txt)
