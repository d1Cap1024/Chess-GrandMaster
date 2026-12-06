<img src="assets/icon.png" width="64" height="64" alt="">

# GM

[![test](https://github.com/d1Cap1024/Chess-GrandMaster/actions/workflows/test.yml/badge.svg)](https://github.com/d1Cap1024/Chess-GrandMaster/actions/workflows/test.yml)

A local web app for getting better at chess by training on **your own mistakes**, at any level from first games to master.

GM imports your Chess.com or Lichess games, runs Stockfish on every move, and turns each mistake or blunder you
made into a puzzle from that exact position. You drill them with spaced repetition until you stop making them,
and the insights page shows where your points actually go. Everything runs on your computer; no account, no
cloud, no AI model.

<p>
  <img src="docs/screenshots/train-desktop.png" width="58%" alt="Train: a puzzle from one of your own games">
  <img src="docs/screenshots/today-phone.png" width="19%" alt="Today on a phone: the daily routine">
  <img src="docs/screenshots/learn-phone.png" width="19%" alt="Learn on a phone">
</p>
<img src="docs/screenshots/insights-desktop.png" width="58%" alt="Insights: this week's progress and what to work on">

## Quick start

```bash
npm install
npm start            # http://127.0.0.1:5177
```

Requires Node.js 22.13 or newer. Stockfish 19 (WASM) ships in `node_modules`, so there is nothing else to install.
(The optional Lichess puzzle set is unpacked with the `zstd` program if you have it, otherwise with Node 22.15+.)

Or with Docker:

```bash
docker build -t gm https://github.com/d1Cap1024/Chess-GrandMaster.git
docker run -d --name gm -p 5177:5177 -v gm-data:/data -e TZ=America/New_York gm   # http://localhost:5177
```

(`TZ` sets when your day starts, for streaks and reminders; use your own time zone.)

1. **Setup** (gear icon): pick Chess.com or Lichess, enter your username and import a few months of games.
   GM analyses the newest 50 right away.
2. Open **Today** every day and do the short routine: fix your last game, a few puzzles, a timed drill and one
   opening line (for beginners, a game of opening principles instead). New games are fetched and analysed automatically every 6 hours while GM runs.
3. Optionally, download the **Lichess puzzle set** in Setup, so Train always has something for you when your own
   puzzles are done.

### On your phone (Tailscale)

GM runs as a systemd user service (`~/.config/systemd/user/gm.service`, listening on 127.0.0.1:5177) and is
published to the tailnet only with Tailscale Serve:

```bash
tailscale serve --bg --https=5177 http://127.0.0.1:5177   # -> https://<machine>.<tailnet>.ts.net:5177
systemctl --user restart gm      # after changing server code (frontend changes need only a reload)
tailscale serve --https=5177 off # to stop publishing it
```

On the phone, open the URL and use *Add to Home Screen* for an app-like icon. Then turn on the **daily reminder** in
Setup: one notification at the hour you pick, only on days you haven't trained yet. Reminders need the https
address (on iPhone, open GM from the Home Screen icon first); they use your browser's own push service.

Several people can share one GM: each adds themselves in Setup with their Chess.com or Lichess username and gets their
own games, puzzles and progress. Each phone or computer remembers who it belongs to (tap the name in the header to
switch), and anyone can protect their profile with a PIN so other devices must enter it first.
Anyone on your tailnet can open GM itself; it is not on the public internet. When several people share a GM, Today
shows a weekly comparison (puzzles solved, days trained, games, streak); each player can opt out in Setup.

## What's in it

| Page | What it does |
| --- | --- |
| **Today** | The home page. A ten-minute routine with a check for each part (fix your last game, puzzles, a time-trouble drill, one opening line, or for beginners the opening principles game), your streak over the last two weeks, the moments that decided your last game, and the weekly comparison. |
| **Learn** | Three levels, preset from your rating. **Beginner**: opening principles, a small repertoire (Italian Game; 1...e5 and 1...d5, plus how to stop Scholar's Mate) and the basic mates and pawn endings. **Club**: Ruy Lopez, Open Sicilian, French and Caro-Kann Advance, Chigorin, QGD Tartakower; Lucena, Philidor, two-bishop mate, queen against a pawn. **Advanced**: Najdorf 6.Bg5, King's Indian Mar del Plata, Open Catalan, Berlin endgame; bishop-and-knight mate, Vancura defence. Beginners start with the **opening principles game**: ten moves against a weak Stockfish, with a comment on every move (centre, development, castling, hanging pieces, wasted moves) and a score out of 6 at the end. Lines are drilled from memory with spaced repetition, and a few of your moves ask **why** the move is played (multiple choice, the idea against ideas from other moves); at Beginner level any principled move that hangs nothing counts, and GM then shows the line's move; positions are played out against full-strength Stockfish. GM also checks your games against the lines you've learned and tells you where you (or your opponents) leave them, and that turns up in Insights when you keep forgetting the same move. |
| **Train** | Puzzles from your own games. Find the move you missed; a wrong move tells you what it allows and gives a clue that gets more specific with each try, and you can retry as often as you like (only the first try is scored). Then see the best line, **why it works** in plain words (it mates, wins a loose piece, forks, saves your piece, stops their threat) and what happened after your move. With **Think first** on (the default below 1800), each puzzle first asks what your opponent is threatening, with the engine's answer and its line if you ignore it. Misses return after 10 minutes and at least six other puzzles, then tomorrow, preceded once by a fresh Lichess puzzle with the same idea, so you learn the pattern and not just the position; solved puzzles return at growing intervals until they're "mastered" (3+ weeks). Filter by phase or by mistake pattern, or switch on a 15 / 30 / 60 second timer to practise finding moves under pressure. The **time-trouble drill** serves positions you reached short of time, with as long as you could really afford: your clock in the game spread over about 20 more moves. With the Lichess puzzle set installed you can also **practise one theme** (forks, pins, skewers, mates in 1–3, rook endgames, …). Any move the engine rates as good as the best one counts. When you have nothing of your own due, Train serves puzzles from the Lichess puzzle database (CC0) that train your most common mistakes, a little above your rating. |
| **Insights** | Your rating over time, marked where you started training with GM, this week against last week (games, win rate, losses on time, accuracy, puzzles solved, rating), how you lose (on time, resigned, checkmated), where your clock goes, accuracy trend, rating, error rate by game phase and by clock, recurring mistake patterns (hung material, missed captures, thrown-away wins, …), and a ranked list of what to work on, each linking to the matching puzzles. |
| **Games** | Every imported game. Open one for a move-by-move review with an evaluation graph and the engine's best move. |
| **Openings** | A tree of the openings you actually play, as White and Black: how each move scores for you and where you've gone wrong in it. |
| **Play** | Play Stockfish from ≈200 (hangs pieces) through calibrated 1400–3000 up to full strength, preset a little above your rating, while a full-strength coach watches. Choose whether it stops you before blunders, mistakes or every inaccuracy. An optional clock (with tips when you spend too long on opening moves) trains you to stop losing on time. |

## How moves are judged

Evaluations are converted to winning chances (the Lichess model). A move that loses 5 / 10 / 15+ percentage points
of winning chances is an inaccuracy / mistake / blunder. A mistake or blunder becomes a puzzle only if a deeper
multi-line search confirms a clearly better move existed.

## Configuration

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `5177` | |
| `HOST` | `127.0.0.1` | |
| `LAN_PORT` | off | Also serve GM to your local network (e.g. home Wi-Fi) on this port. Anyone on that network can open it; profiles without a PIN can be used by anyone. |
| `GM_SYNC_HOURS` | `6` | How often each player's new games are fetched and analysed automatically; `0` turns it off |
| `GM_BACKUPS` | `7` | Daily copies of the database kept in `data/backups/`; `0` turns them off |
| `TZ` | system | When a day starts, for streaks and reminders (set it in Docker) |

## Your data

Everything is in one SQLite file (`data/gm.sqlite`, or `GM_DB`). GM copies it to `data/backups/` once a day and keeps a
week. In Setup, each player can download their games and their puzzles as PGN, which Lichess, Chess.com and any chess
program can open, and on this computer or over Tailscale you can download a full backup. To restore one, stop GM and
put it in place of `data/gm.sqlite`.
| `GM_WORKERS` | cores − 2, max 8 | Stockfish processes used for analysis |
| `GM_DB` | `data/gm.sqlite` | All your data lives in this one file |

## Development

```bash
npm test
```

Tests run on GitHub Actions for every push (Node 22 and 24). See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is
laid out and what makes a good change, and [CHANGELOG.md](CHANGELOG.md) for what changed in each release.

No build step: the server is plain Node (`src/`), the frontend is ES modules (`public/`) with
[chessground](https://github.com/lichess-org/chessground) and [chess.js](https://github.com/jhlywa/chess.js).
Licensed GPL-3.0-or-later (Stockfish and chessground are GPL).
