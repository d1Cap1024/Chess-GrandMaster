# Changelog

## 0.4.1

Phone fixes. Every screen was tested on a phone-sized browser; what moved, jumped or stopped responding:

- **Boards**: a swipe that starts on a look-only board (Review, Is it safe?, a puzzle after you've moved) scrolls the
  page; a board you're moving on doesn't. Playing as Black works again after the board flips.
- **Review**: the arrows step through the game without moving the page; the move list follows the current move and
  the panel under the board keeps its height.
- **Back and Forward** return to where you were on the page, even after a reload; pages that start something new
  (a puzzle, a game, a drill) open at the top. A slow page no longer draws over the one you moved on to.
- **Train**: the line above the board says what happened (wrong move, checking, result), so the board stays in
  view; Show answer tapped while a move is being checked isn't lost; the board comes back after the threat question.
- **Is it safe?**: the move, the board and both answers fit on one screen; the verdict, then Next, then the details.
- **Key positions and the principles game** show the board while Stockfish starts, and stop it if you leave.
  Leaving Play while the engines load stops them too.
- **Setup**: a finished import or analysis no longer wipes what you're typing or have changed in another form.
- **Play**: a long warning no longer zooms the page out; the coach's choices appear above the tab bar.
- Ask GM answers always match the move on the board; chart tooltips close when you tap elsewhere; text fields don't
  zoom the page on iPhone.

## 0.4.0

A coach that knows how players at each rating really play, and training that turns into results in your real games:

- **Your skills** (Insights): seven habits (keeping your pieces safe, spotting free material, finishing mates,
  avoiding blunders, the opening, the clock, winning won games) measured from your games and placed among rated rapid
  players at each rating, from the Lichess open database, with the next level's number as your target.
  `npm run baselines` rebuilds the data.
- **A routine that coaches**: Today plans the day around your two weakest skills, with the drill for each.
- **Is it safe?** (Train): moves from your games, judged as fast as you can: does it leave a piece to be taken?
- **Your opening prep** (Learn): what players at your level answer to your moves, what you've faced, how you scored,
  which answers you can punish, and the traps your level falls into.
- **A human-like sparring partner** (Play, the new default): opens with your own opponents' moves (and the ones that
  caught you) and what players at its rating play, then chooses among Stockfish's top moves the way a player at its
  level would.
- **Coach mode**: a parent, teacher or club sees each student's progress and sets homework that shows on the
  student's Today and ticks itself off.
- **Ask GM**: questions about a position, answered from Stockfish's facts; in plain words when an optional language
  model runs on the same computer (Ollama, or any OpenAI-compatible server such as llama.cpp). Moves the model names
  that Stockfish didn't check are flagged. GM never sends anything elsewhere.
- **Pieces left hanging per game**, this week against last on Today and week by week in Insights, with links to the
  latest ones.
- **Find your own mistakes first**: after a game, flag the moves you suspect before GM shows the engine's verdict,
  then see what you found, missed or flagged wrongly.
- **Win your won positions** (Play): positions from your games where you were winning and it slipped away, played out
  against Stockfish until you win them.
- **Play** presets the clock to the time control you play most, can stop you only when you leave a piece hanging,
  and shows where your time went after each timed game.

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
