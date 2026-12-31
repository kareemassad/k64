# k64

A local chess review app for Windows. Bring your Chess.com and Lichess games into one searchable library, review key moves with Stockfish 19 and practice mistakes that keep coming back.

![k64 reviewing the built-in Scandinavian lesson](docs/review.png)

## Getting started

Build from source using the [PowerShell commands below](#development). Run **k64.exe** from the dist/k64 folder and keep the adjacent _internal folder with it. The app requires 64-bit x86 Windows and the Microsoft Edge WebView2 Runtime. An empty library opens a Scandinavian Defense lesson that is excluded from your stats.

1. Click **Fetch** and enter either public username or both. **Save and fetch** pulls completed games with moves, including custom starts that use standard chess rules. No passwords are needed. Use the arrow beside **Fetch** to change accounts, disable automatic fetching at launch or rescan all history.
2. Use **Import games** to paste PGN, open files, or do a one-time online import. For PGNs containing both colors, supply your names separated by commas. With no username the selected side applies to every game. Only standard chess is supported. Check the imported count before relying on results. The duplicate check uses names, date, UTC time, start position and moves. Different metadata can leave duplicates or merge identical undated games.
3. Select a **Library** game or import a single new PGN. Stockfish runs on demand and saves the review. **Analyze unreviewed** is optional for a full archive. Closing k64 preserves completed reviews. Requeue unfinished games on restart.
4. Select **Start Review**. Press **Next** or Space for key moments, or use the arrows for individual moves. Click **Retry** to play a better move, **Show best** for a demonstration, or **Why?** to inspect the position. F flips the board. The three-dot menu includes **Deep review** on games with a quick review.
5. **Patterns** groups your checked mistakes across games. Click an example to jump to the move. The B01 card counts results for each color and excludes unfinished games from wins, draws and losses. **Train** accepts click-click or drag moves. A solved due position counts once per day. Showing the line disqualifies that attempt from daily credit. The example never earns credit.

## How sync works

The first pull reads the public history. Later pulls check new Chess.com months and the two most recent archives, plus recent Lichess games with a two-day overlap and older correspondence games. **Recheck full history** finds games missed due to delayed exports. Existing reviews are preserved. Each site has a separate checkpoint, so a failed pull can be retried. If a site rate-limits requests, k64 pauses before retrying.

Sync indexes positions without starting Stockfish reviews. It skips games with no moves and unsupported variants such as Crazyhouse. Games with a standard legal starting position or a valid custom start are supported. A stored site game ID takes precedence in duplicate checks. When that ID is unavailable k64 uses the PGN fingerprint.

## Your other games

A link in the review shows a matching position, a common mistake tag, or the opening family. Select a game to visit the matching move and use **Return** to resume. Counts exclude the current game. Lists show the latest 20 matching games per category.

- Positions match the board, side to move, castling and en passant rights across move orders, including games where you played the opposite side. For flagged moves, the match is the board before the decision.
- Position and opening matches work on all imported games. Mistake tags require reviewed games and count unique games. A shared tag is a lead to investigate, not proof that you had the same thought in both games.

## Positional coaching

Try the guided example in Library. Start the review and choose **Why?** at 8.Nd5, then try 8...exd5 on the board. Compare the bishop's capture with the line after 8...Qd8. Click a line to replay it, then use the arrow keys to step through the moves. Escape returns to the comparison. Step back to the position before 8.Nd5 to see how the knight masks the bishop's attack.

- **On the board** uses the reconstructed position and legal moves. Cycle through observations with the small arrows. The highlights identify the pieces or squares involved. Questions and reminders are teaching prompts. They can suggest an idea that fails tactically.
- **Compare moves** asks a dedicated local Stockfish 19 process for up to two moves using MultiPV at 130,000 nodes. It also considers the recorded next move and an optional move you play. The first move is fixed in each line. Each resulting nonterminal board gets fresh, single-thread searches with a cleared hash at 60,000 and 320,000 nodes. Scores are always from White's perspective. The displayed continuation comes from the larger search. Each variation must replay legally. Comparisons are cached locally by game history, game move, trial move and coach version.
- **Consistent preference** requires the same candidate to lead the other tested moves by at least 0.35 pawns in both searches, with no score shifting by more than 0.45 pawns. Small final gaps are labeled **Close choices**. Larger shifts or an unstable lead are **Unsettled**. Mate and single-move cases have separate labels. These thresholds are heuristics. The selected candidates can miss a move, and two searches of the same engine are not independent validation.
- **Same position in your games** finds up to 30 other games, including transpositions and either color. Trying a coaching move does not change the original game or award puzzle credit.

## Data and analysis

New installations use %LOCALAPPDATA%\k64\games.sqlite3. If an earlier TempoChess archive exists and there is no k64 archive, k64 opens that database in place. Close k64 before copying the folder for backup. Sync sends the public username to the selected site. Your games and training history stay on your computer. Anyone with access to the database can read them. The engine, board, opening data, game archive and practice records run locally. No cloud coach or telemetry is required.

Native Stockfish 19 runs at below-normal priority with at most three threads for review. A separate engine can check alternative puzzle moves while reviews run. A quick pass requests 14,000 nodes per position and rechecks larger swings at 105,000. Deep review uses 140,000 and 550,000 respectively. These are finite search budgets. A position can change evaluation with further search.

k64 uses a heuristic score of 100 / (1 + exp(-centipawns / 280)). A drop of 5, 10 or 20 points triggers an inaccuracy, mistake or blunder. The engine's first choice is always marked Best. These labels are local estimates. Only mistakes and blunders with both positions rechecked become drills. Alternative answers are compared with the saved best move using fresh 160,000-node searches and a two-point tolerance. Correct answers advance a position by 1, 3, 7, 14 or 30 days.

The two-column review adapts the MIT-licensed Rook Windows app (kw3l/rook). The graph uses Rook's chances formula from White's perspective and the accuracy table uses its weighted and harmonic means. The move labels and training thresholds remain k64's. Consequently the accuracy and the move counts are different summaries. Reviews are intended for completed games.

Tags describe features such as a loose piece, check, fork, or capture in the engine's reply. A generic phase tag can group unrelated errors. The coach can identify geometry, pawn features, potential breaks, rook files and development across openings. It cannot infer your intentions or prove a strategic cause from a score.

## Development

Built with Python 3.12 on Windows 10 x64. From PowerShell in this folder:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe assets.py
.\.venv\Scripts\python.exe k64.py
.\.venv\Scripts\python.exe -m unittest discover -v
.\.venv\Scripts\python.exe test_archive.py --bench
.\.venv\Scripts\python.exe -m PyInstaller --noconfirm --workpath .build\work k64.spec
.\dist\k64\k64.exe --smoke
```

Run assets.py before first launch to download and verify the Stockfish 19 Windows universal archive. The engine binary is excluded from Git. The opening book and SVG pieces are included. Pass --refresh to regenerate them. The benchmark uses synthetic records and measures warm SQLite calls independent of UI and engine time. The smoke test uses a temporary archive and a hidden WebView2 window and writes smoke.log, review.png, guided.png, compact.png and coach.png in the working directory.

k64 is open source under GPL-3.0-or-later. Contributions are welcome. Please include a regression test for bug fixes and use synthetic games in fixtures. See [NOTICES.txt](NOTICES.txt) and [LICENSE](LICENSE).
