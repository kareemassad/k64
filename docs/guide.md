# Using k64

## Getting started

Use the [build instructions](#development) for your platform. On 64-bit x86 Windows, run **k64.exe** from dist/k64-native and keep stockfish.exe beside it. Install the Microsoft Edge WebView2 Runtime if needed. On macOS, the build produces **k64.app**. The Mac build has not been verified yet. An empty library opens a Scandinavian Defense lesson that is excluded from your stats.

1. Click **Sync** and enter either public username or both. **Save and sync** pulls completed games with moves, including custom starts that use standard chess rules. No passwords are needed. Use the arrow beside **Sync** to change accounts, disable automatic fetching at launch or rescan all history.
2. Use **Import PGN** to paste PGN, open files, or do a one-time online import. For PGNs containing both colors, supply your names separated by commas. With no username the selected side applies to every game. Only standard chess is supported. Check the imported count before relying on results. The duplicate check uses names, date, UTC time, start position and moves. Different metadata can leave duplicates or merge identical undated games.
3. Open **Library → Analyze games** or filter the library and choose **Analyze matches**. Pick a quick review or a target from depth 16 through 30. Try the latest game first to see how long your computer takes. You can also choose 10, 50, 100, 500 or all matching games, newest first.
4. Select **Start Review**. **Next** plays the intervening moves quickly and stops at the next key moment. Pause or step manually at any time. Openings, Tactics and Strategy take you to individual examples. With reduced motion enabled, Next goes directly to the destination. Click any move or the graph to skip ahead. The five controls below the graph jump to the start, step back, play or pause, step forward and jump to the end. Left and Right step one move at a time. Home and End jump to either end. Space pauses playback, advances the review or starts a retry. **Highlights** returns to the summary.
5. Select **Retry** and tap two squares or drag a piece. **Why?** opens the position before a flagged move and checks alternatives. **Best** demonstrates the recommended move. **Show miss** plays out the reply. After a retry, k64 scores the position you reached and lets you replay the continuation. Select a move to pause there. F flips the board and Escape goes back.
6. **Patterns** ranks themes by distinct games. Choose a theme, opening or color to see the actual positions. The opening results panel shows wins, draws and losses on each side. **Train set** carries your selection into practice.
7. **Train** gives you up to 12 positions per set. **Due** includes new positions. **Retry** shows misses waiting for another attempt. A solved due position earns credit once per day. Hints, solution views and the built-in example earn no daily credit.

## How sync works

The first pull reads the public history. Later pulls check new Chess.com months and the two most recent archives, plus recent Lichess games with a two-day overlap and older correspondence games. **Rescan all games** finds games missed due to delayed exports. Existing reviews are preserved. Each site has a separate checkpoint, so a failed pull can be retried. If a site rate-limits requests, k64 pauses before retrying.

Sync indexes positions without starting Stockfish reviews. It skips games with no moves and unsupported variants such as Crazyhouse. Games with a standard legal starting position or a valid custom start are supported. A stored site game ID takes precedence in duplicate checks. When that ID is unavailable k64 uses the PGN fingerprint.

## Your other games

A link in the review shows a matching position, a common mistake tag, or the opening family. Select a game to visit the matching move and use **Return** to resume. Counts exclude the current game. Lists show up to 20 games per category. Same-move examples with checked errors appear first.

- Positions match the board, side to move, castling and en passant rights across move orders, including games where you played the opposite side. For flagged moves, the match is the board before the decision.
- Position and opening matches work on all imported games. Mistake tags require reviewed games and count unique games. A shared tag describes a board pattern. Your reasons for making those moves may differ.

- Same-move counts use your first visit to the position in each other game on the same side. Only games with an indexed position and a reply count. Different move orders can match. A popular move can still be a mistake.
- Opening focus uses ECO codes. Its result counts cover imported games. The coaching prompt requires the same specific tag in at least two reviewed games of that color and code, in the first 24 half-moves. Only engine-checked drops of at least 10 points qualify. Generic decisions, simple captures and same-square recaptures are excluded. The displayed prompt uses the most frequent qualifying tag per color. Click the tag to inspect the examples.

## Positional coaching

Open **Library** → **Sample game**. At 8...exd5, choose **Show miss**. Watch the bishop take the queen on a5, then switch to **Best** and see what changes after 8...Qd8. Click a move or use the arrow keys. Space toggles playback. Home jumps to the decision and Escape takes you back. Each branch remembers where you stopped.

**Why?** checks the recorded move and alternatives. For your own idea, choose **Analyze position** from the review menu and play it on the board. Lines run for up to 12 half-moves, unless the game ends earlier. Stockfish extends short lines on demand at 160,000 nodes per search. Scores on the branch buttons describe the starting choices from White's perspective. The continuation illustrates one possible response sequence.

- **On the board** uses the reconstructed position and legal moves. Cycle through observations with the small arrows. The highlights identify the pieces or squares involved.
- **Compare moves** asks the shared local Stockfish 19 process for up to two moves using MultiPV at 130,000 nodes. It also considers the recorded next move and an optional move you play. The first move is fixed in each line. Each resulting nonterminal board gets fresh, single-thread searches with a cleared hash at 60,000 and 320,000 nodes. Scores are always from White's perspective. The displayed continuation comes from the larger search. Each variation must replay legally. Comparisons are cached locally by game history, game move, trial move and coach version.
- **Both searches prefer** requires the same candidate to lead the other tested moves by at least 0.35 pawns in both searches, with no score shifting by more than 0.45 pawns. Small final gaps are labeled **Close choices**. Larger shifts or an unstable lead are **Unsettled**. Mate and single-move cases have separate labels. These thresholds are heuristics. The selected candidates can miss a move, and two searches of the same engine are not independent validation.
- **Same position in your games** finds up to 30 other games, including transpositions and either color. Trying a coaching move does not change the original game or award puzzle credit.

## Data and analysis

New installations use %LOCALAPPDATA%\k64\games.sqlite3. If an earlier TempoChess archive exists and there is no k64 archive, k64 opens that database in place. Close k64 before copying the folder for backup. Sync sends the public username to the selected site. Your games and training history stay on your computer. Anyone with access to the database can read them. The engine, board, opening data, game archive and practice records run locally. No cloud coach or telemetry is required.

Open **Engine settings** from the sliders in Game Review or the **Stockfish 19** footer. Drag the depth slider or use the arrow keys to choose any integer from 16 through 30. Quick selects 16, Balanced 20, Deep 24 and Max 30. Existing preferences carry over. **Save** applies changes to future searches. **Save & analyze** also queues a deeper review of the open game.

Click the evaluation beside a move to inspect that position. The number after **d** shows the saved depth. If the saved analysis already reaches the target, the line opens immediately. Otherwise a single Stockfish thread searches to the chosen depth and displays the current depth, score and line as they change. **Stop** or leaving the position cancels the search. **Play line** replays the result. Inspecting a position leaves the saved grades unchanged.

When you open an unreviewed game, k64 first saves a quick review. New installations then analyze that game in the background at depth 20 with up to two workers. The footer shows progress. For an extended search on one position, turn off **Automatic review** before saving depth 30. Otherwise each new individual review will also target that depth. Library batches have their own settings. Quick review covers unreviewed games. A depth batch goes straight to the selected depth and skips games that already meet it. You can deepen a set of previously reviewed games this way.

Each worker runs a single Stockfish search at a time. Up to four workers can analyze different positions concurrently, depending on CPU availability. Each starts a separate process with a 32 MiB hash and its own engine memory. Stockfish clears the hash before each position and replays the game history. Only a complete review replaces the saved grades and drills. Positions where the game has ended need no search. **Stop** cancels the current background review. When more reviews are waiting, **Stop all** also clears those jobs. **Pause** lets the current game finish before starting another. Requeue the batch after closing k64 or stopping it.

As each depth search finishes, k64 saves its result in the library. Later reviews can reuse it at the same or a lower target if the starting FEN and every move leading to the position match. This keeps repetition history intact. The search in progress when you stop must start over. The cache grows on disk with unique positions. Older reviews made before this feature do not populate it retroactively.

Quick reviews, coaching comparisons and puzzle checks share a separate Stockfish 19 process with a 64 MiB hash. The first pass uses up to three threads and 14,000 nodes per position. For larger swings, k64 rechecks both positions at 105,000 nodes each. Those rechecks and practice scoring use one search thread and a fresh hash per position so that other games in a batch do not influence the reply used for a theme. A position can change evaluation with further search.

k64 uses a heuristic score of 100 / (1 + exp(-centipawns / 280)). A drop of 5, 10 or 20 points triggers an inaccuracy, mistake or blunder. The engine's first choice is always marked Best. These labels are local estimates. Only mistakes and blunders with both positions rechecked become drills. Alternative answers are compared with the saved best move using fresh 160,000-node searches and a two-point tolerance. Correct answers advance a position by 1, 3, 7, 14 or 30 days.

The two-column review adapts the MIT-licensed Rook Windows app (kw3l/rook). The graph uses Rook's chances formula from White's perspective and the accuracy table uses its weighted and harmonic means. The move labels and training thresholds remain k64's. Consequently the accuracy and the move counts are different summaries. Reviews are intended for completed games.

Tags describe features such as a loose piece, check, fork, or capture in the engine's reply. A generic phase tag can group unrelated errors. The coach can identify geometry, pawn features, potential breaks, rook files and development across openings. It cannot infer your intentions or prove a strategic cause from a score.

## Architecture

k64 uses Tauri 2 with a Rust backend, SQLite and local Stockfish 19 processes. Its HTML, CSS, JavaScript and chess pieces are embedded in the executable. The OS supplies WebView2 on Windows and WKWebView on macOS. No Python or Node runtime is needed.

- The Tauri bridge dispatches requests off the UI thread. Only the Rust backend opens files, contacts chess sites and launches the engine.
- pgn-reader streams games and shakmaty validates moves, reconstructs positions, and emits SAN and FEN. Sync commits small batches. The library returns 50 games at a time. The analysis queue holds game IDs and prioritizes interactive requests.
- SQLite holds PGNs, position keys, per-ply data, completed reviews, coaching results, drills and account checkpoints. Related games use the board, turn, castling rights and legal en passant square. Engine evaluation preserves the move history to account for repetitions.
- The shared engine starts on demand and exits after about 20 seconds of inactivity. Depth workers stay available across games, then exit when the queue pauses or empties. The webview and Stockfish run outside the Rust process.

## Development

Install stable Rust with Cargo. Run builds from the repository root. The platform scripts download the matching Stockfish 19 archive from its official release, verify its SHA-256 checksum and copy the engine alongside the app.

### Windows

Install the MSVC C++ build tools, Windows SDK and Microsoft Edge WebView2 Runtime. Use x86-64 PowerShell.

~~~powershell
.\build.ps1 -Test
.\dist\k64-native\k64.exe
~~~

The optional -Test switch runs the Rust tests and a hidden Tauri smoke test with synthetic games. The smoke log is written to k64-smoke.log. To measure private memory for the app, webview and engine, close other k64 test sessions and run the following command.

~~~powershell
.\measure-memory.ps1
~~~

The profiler creates a temporary SQLite copy of the existing archive, skips network sync, browses games, analyzes one unreviewed game and waits for engine shutdown. It needs a library with an unreviewed game. The CSV contains process totals and stage names. Do not commit it.

### macOS (experimental)

Build on a Mac with Xcode Command Line Tools and Rust for the same architecture. The library lives in ~/Library/Application Support/k64/games.sqlite3. This local build uses ad hoc signing and has not been notarized or tested on macOS.

~~~sh
bash build-mac.sh
open dist/k64.app
~~~

### Testing and contributions

Regular tests use synthetic data. To time depth 30 on overlapping Scandinavian lines, set `K64_TEST_ENGINE` to the absolute Stockfish executable path and run `cargo test --release --locked --manifest-path native/Cargo.toml --test desktop benchmark_shared_depth_30 -- --ignored --nocapture`. It compares cached and freshly searched scores, moves and grades. The ignored compatibility checks in native/tests/compat.rs require K64_TEST_ARCHIVE pointing to a local SQLite archive. The incremental sync check contacts saved accounts and only updates a temporary copy. Keep personal data out of fixtures and contributions.

The Rust project lives under native/. The build script stages only web assets in native/web/. Edit the original files in assets/. Cargo.lock pins dependencies. k64 is licensed under GPL-3.0-or-later. See [NOTICES.txt](../NOTICES.txt) and [LICENSE](../LICENSE).
