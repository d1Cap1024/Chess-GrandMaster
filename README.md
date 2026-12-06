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
  <img src="docs/screenshots/train-phone.png" width="19%" alt="Train on a phone">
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
docker run -d --name gm -p 5177:5177 -v gm-data:/data gm   # http://localhost:5177
```

1. **Setup** (gear icon): pick Chess.com or Lichess, enter your username and import a few months of games.
   GM analyses the newest 50 right away.
2. **Train** and **Learn** every day. New games are fetched and analysed automatically every 6 hours while GM runs.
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

On the phone, open the URL and use *Add to Home Screen* for an app-like icon.

Several people can share one GM: each adds themselves in Setup with their Chess.com or Lichess username and gets their
own games, puzzles and progress. Each phone or computer remembers who it belongs to (tap the name in the header to
switch), and anyone can protect their profile with a PIN so other devices must enter it first.
Anyone on your tailnet can open GM itself; it is not on the public internet.

## What's in it

| Page | What it does |
| --- | --- |
| **Learn** | Three levels, preset from your rating. **Beginner**: opening principles, a small repertoire (Italian Game; 1...e5 and 1...d5, plus how to stop Scholar's Mate) and the basic mates and pawn endings. **Club**: Ruy Lopez, Open Sicilian, French and Caro-Kann Advance, Chigorin, QGD Tartakower; Lucena, Philidor, two-bishop mate, queen against a pawn. **Advanced**: Najdorf 6.Bg5, King's Indian Mar del Plata, Open Catalan, Berlin endgame; bishop-and-knight mate, Vancura defence. Lines are drilled from memory with spaced repetition; positions are played out against full-strength Stockfish. GM also checks your games against the lines you've learned and tells you where you (or your opponents) leave them, and that turns up in Insights when you keep forgetting the same move. |
| **Train** | Puzzles from your own games. Find the move you missed; a wrong move tells you what it allows and gives a clue that gets more specific with each try, and you can retry as often as you like (only the first try is scored). Then see the best line and what happened after your move. Misses return after 10 minutes and at least six other puzzles, then tomorrow; solved puzzles return at growing intervals until they're "mastered" (3+ weeks). Filter by phase or by mistake pattern, or switch on a 15 / 30 / 60 second timer to practise finding moves under pressure. Any move the engine rates as good as the best one counts. When you have nothing of your own due, Train serves puzzles from the Lichess puzzle database (CC0) that train your most common mistakes, a little above your rating. |
| **Insights** | This week against last week (games, win rate, losses on time, accuracy, puzzles solved, rating), how you lose (on time, resigned, checkmated), where your clock goes, accuracy trend, rating, error rate by game phase and by clock, recurring mistake patterns (hung material, missed captures, thrown-away wins, …), and a ranked list of what to work on, each linking to the matching puzzles. |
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
| `GM_WORKERS` | cores − 2, max 8 | Stockfish processes used for analysis |
| `GM_DB` | `data/gm.sqlite` | All your data lives in this one file |

## Development

```bash
npm test
```

Tests run on GitHub Actions for every push (Node 22 and 24).

No build step: the server is plain Node (`src/`), the frontend is ES modules (`public/`) with
[chessground](https://github.com/lichess-org/chessground) and [chess.js](https://github.com/jhlywa/chess.js).
Licensed GPL-3.0-or-later (Stockfish and chessground are GPL).
