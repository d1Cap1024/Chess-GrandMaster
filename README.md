<img src="assets/icon.png" width="64" height="64" alt="">

# GM

A local web app for getting better at chess by training on **your own mistakes**.

GM imports your Chess.com games, runs Stockfish on every move, and turns each mistake or blunder you made
into a puzzle from that exact position. You drill them with spaced repetition until you stop making them,
and the insights page shows where your points actually go.

## Quick start

```bash
npm install
npm start            # http://127.0.0.1:5177
```

Requires Node.js 22.13 or newer. Stockfish 19 (WASM) ships in `node_modules`, so there is nothing else to install.

1. **Setup** (gear icon): enter your Chess.com username and import a few months of games.
2. **Analyse**: Stockfish reviews the games on your CPU (about 10–30 s per blitz game per core; it uses up to 8 cores).
3. **Train** and **Learn** every day. Re-import and analyse after you play more.

### On your phone (Tailscale)

GM runs as a systemd user service (`~/.config/systemd/user/gm.service`, listening on 127.0.0.1:5177) and is
published to the tailnet only with Tailscale Serve:

```bash
tailscale serve --bg --https=5177 http://127.0.0.1:5177   # -> https://<machine>.<tailnet>.ts.net:5177
systemctl --user restart gm      # after changing server code (frontend changes need only a reload)
tailscale serve --https=5177 off # to stop publishing it
```

On the phone, open the URL and use *Add to Home Screen* for an app-like icon.
Anyone on your tailnet can open it; it is not on the public internet.

## What's in it

| Page | What it does |
| --- | --- |
| **Learn** | For beginners: opening principles, a small repertoire (Italian Game as White; 1...e5 and 1...d5 as Black, plus how to stop Scholar's Mate) drilled move by move from memory with spaced repetition, and key positions (queen, rook and ladder mates, back-rank mate, pawn promotion and the opposition) played out against Stockfish. |
| **Train** | Puzzles from your own games. Find the move you missed; a wrong move tells you what it allows and gives a clue that gets more specific with each try, and you can retry as often as you like (only the first try is scored). Then see the best line and what happened after your move. Misses return after 10 minutes and at least six other puzzles, then tomorrow; solved puzzles return at growing intervals until they're "mastered" (3+ weeks). Filter by phase or by mistake pattern. Any move the engine rates as good as the best one counts. |
| **Insights** | How you lose (on time, resigned, checkmated), where your clock goes, accuracy trend, rating, error rate by game phase and by clock, recurring mistake patterns (hung material, missed captures, thrown-away wins, …), and a ranked list of what to work on, each linking to the matching puzzles. |
| **Games** | Every imported game. Open one for a move-by-move review with an evaluation graph and the engine's best move. |
| **Openings** | A tree of the openings you actually play, as White and Black: how each move scores for you and where you've gone wrong in it. |
| **Play** | Play Stockfish from very weak (≈200, hangs pieces) upward while a full-strength coach watches. It stops you before mistakes and blunders, and an optional clock (with tips when you spend too long on opening moves) trains you to stop losing on time. |

## How moves are judged

Evaluations are converted to winning chances (the Lichess model). A move that loses 5 / 10 / 15+ percentage points
of winning chances is an inaccuracy / mistake / blunder. A mistake or blunder becomes a puzzle only if a deeper
multi-line search confirms a clearly better move existed.

## Configuration

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `5177` | |
| `HOST` | `127.0.0.1` | |
| `GM_WORKERS` | cores − 2, max 8 | Stockfish processes used for analysis |
| `GM_DB` | `data/gm.sqlite` | All your data lives in this one file |

## Development

```bash
npm test
```

No build step: the server is plain Node (`src/`), the frontend is ES modules (`public/`) with
[chessground](https://github.com/lichess-org/chessground) and [chess.js](https://github.com/jhlywa/chess.js).
Licensed GPL-3.0-or-later (Stockfish and chessground are GPL).
