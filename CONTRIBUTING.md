# Contributing to GM

Thanks for helping. GM is a small, local-first chess trainer, and the bar for changes is simple: they should help
players improve, at any level, using their own games.

## Getting started

```bash
git clone https://github.com/d1Cap1024/Chess-GrandMaster.git
cd Chess-GrandMaster
npm install
npm start      # http://127.0.0.1:5177
npm test
```

Use a separate database while you work so you don't touch your own progress:

```bash
GM_DB=/tmp/gm-dev.sqlite GM_SYNC_HOURS=0 PORT=5180 npm start
```

## How the code is laid out

| Path | What lives there |
| --- | --- |
| `src/server.js` | HTTP server, JSON API, background jobs (import, analysis, sync), reminders, backups |
| `src/db.js` | SQLite schema, migrations and queries (`node:sqlite`) |
| `src/analysis.js`, `src/evaluate.js`, `src/engine.js` | Stockfish analysis: move classification, puzzles, accuracy |
| `src/insights.js`, `src/today.js`, `src/repertoire.js`, `src/habits.js` | What the data says: insights, the daily routine and streaks, opening deviations, hung pieces and self-review |
| `src/metrics.js`, `src/skills.js`, `src/baselines.js`, `scripts/baselines.js` | Your skills: habits per game, measured the same way for you and for the rating baselines built from the Lichess open database (`npm run baselines` writes `src/data/`) |
| `src/safety.js`, `src/prep.js`, `src/sparring.js`, `src/coach.js`, `src/ask.js` | Is it safe?, opening prep, the human-like sparring partner's book, coach mode and homework, Ask GM |
| `src/chesscom.js`, `src/lichess.js`, `src/publicPuzzles.js` | Chess.com and Lichess games, the Lichess puzzle set |
| `src/push.js`, `src/backup.js` | Web push reminders (RFC 8291/8292), backups and PGN export |
| `public/` | The frontend: plain ES modules, no build step. One file per page in `public/js/views/` |
| `public/js/why.js`, `public/js/principles.js`, `public/js/clock.js` | Explanations in words: threats, why a move works, opening principles (also used by the server and tests) |
| `test/` | `node:test` tests; `npm test` runs them all |

## Guidelines

- **No build step and few dependencies.** The frontend is served as-is; prefer Node's standard library on the server.
- **Everything stays local.** GM must never send a player's data anywhere except to fetch their own public games and
  deliver their own reminders. No analytics, no accounts. Language models are optional and local only: Ask GM works
  without one, a model may only word facts Stockfish has worked out, and the moves it names are checked.
- **Every level.** Don't write copy or features only for beginners; scale them (see the levels in
  `public/js/curriculum.js`).
- **Understanding over memorising.** Wherever GM gives an answer, it should also say why, in plain words.
- **Phones first.** Check new screens at phone width (390 px) as well as on a desktop.
- **Tests.** Add or update tests for logic you change, and run `npm test` before opening a pull request.
- **Database changes** go in `migrate()` in `src/db.js` so existing databases keep working.

## Reporting bugs and ideas

Open an issue with the templates provided. For bugs, include what you did, what you expected, what happened, and the
server log if there is an error (`journalctl --user -u gm` if you run it as a service).

## Security

If you find a security problem (for example a way around profile PINs), please open an issue without exploit details
first and ask for a private way to share them.

## License

By contributing you agree that your contributions are licensed under the GPL-3.0-or-later, like the rest of GM.
