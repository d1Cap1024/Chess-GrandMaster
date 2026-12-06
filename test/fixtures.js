// A Chess.com-shaped game: White (tester) blunders into Fool's mate.
export const foolsMate = {
  url: 'https://www.chess.com/game/live/1',
  uuid: 'game-1',
  rules: 'chess',
  time_class: 'blitz',
  time_control: '180+2',
  rated: true,
  end_time: 1790000000,
  initial_setup: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  eco: 'https://www.chess.com/openings/Barnes-Opening-Fools-Mate-2.g4',
  white: { username: 'Tester', rating: 1200, result: 'checkmated' },
  black: { username: 'Opponent', rating: 1250, result: 'win' },
  pgn: `[Event "Live Chess"]
[Site "Chess.com"]
[White "Tester"]
[Black "Opponent"]
[Result "0-1"]
[ECO "C20"]
[TimeControl "180+2"]

1. f3 {[%clk 0:03:00]} 1... e5 {[%clk 0:03:00]} 2. g4 {[%clk 0:00:15]} 2... Qh4# {[%clk 0:02:57]} 0-1`,
};
