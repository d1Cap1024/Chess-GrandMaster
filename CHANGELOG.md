# Changelog

## 0.3.0

Understanding over memorising:

- **Think first**: before you move in a puzzle, say what your opponent is threatening. GM finds the real threat with
  Stockfish (as if you could pass) and shows the line if you ignored it. On by default below 1800; a chip in Train
  turns it off.
- **Why it works**: after each puzzle, the reason in plain words: mate, a free piece, a fork, saving your piece,
  stopping their threat, material won by the end of the line.
- **Same idea, new position**: a puzzle you missed is preceded, once, by a fresh Lichess puzzle with the same idea.
- **Opening principles game** for beginners, with a comment on every move and a score at the end. It replaces the
  daily opening line on Today for beginners.
- **Why questions** in opening drills: a few of your moves ask for the idea behind them. At Beginner level, any
  principled move that hangs nothing is accepted, and GM shows the line's move after.

## 0.2.0

- **Today** is the new home page: a ten-minute routine (fix your last game, puzzles, a timed drill, one opening
  line), a daily streak, and the moments that decided your last game.
- **Time-trouble drill**: positions from your own games against the clock you really had, at about 20 moves to go.
- **Practise one Lichess theme** (forks, pins, mates in 2, rook endgames, …) from Train.
- **Daily reminders**: an optional notification at the hour you pick, only on days you haven't trained (web push,
  no third-party service besides your browser's own).
- **Weekly comparison** between players sharing one GM (each player can opt out in Setup).
- **Rating chart** marks when you started training and shows the change since.
- **Your data**: export games and puzzles as PGN; download a full backup; daily backups kept in `data/backups`.
- Contributing guide, issue templates and this changelog.

## 0.1.0

- Import games from Chess.com or Lichess, analyse them with Stockfish, and drill every mistake as a puzzle with
  spaced repetition.
- Insights, opening tree, game review, Learn (openings and endgames at three levels) and Play with a coach.
- Player profiles with optional PINs, home-network access, automatic sync, timed puzzles, weekly progress,
  opening-deviation alerts and the Lichess puzzle set.
- Docker image and tests on GitHub Actions.
