// Endgame basics: a short course for beginners (about 100–400 rated). Each lesson explains one idea in plain
// words, then gives practice positions you play out against Stockfish until you reach the goal.
// Pure data and rules, shared by the browser and the tests (which check every position and goal).
import { Chess } from 'chess.js';

/**
 * Practice `goal`: 'mate' (checkmate within `limit` of your moves), 'promote' (make a queen they can't take
 * at once, within `limit` moves) or 'draw' (you defend: reach a draw, or hold for `limit` moves).
 * `side` is the colour you play; it is always your move in `fen`.
 */
export const ENDGAMES = [
  {
    id: 'e-two-rooks', title: 'The ladder: mate with two rooks', short: 'Two rooks climb like a ladder and mate on the edge.',
    covers: ['p-two-rooks'],
    explain: [
      'Two rooks can checkmate a king on their own. Your king can stay at home.',
      'One rook cuts the king off: it guards a whole row the king can\'t cross. The other rook checks on the next row. The king has to step back.',
      'Now swap jobs: the rook that checked guards, the other checks one row further. Climb row by row, like a ladder, until the king is on the edge. A check there is mate.',
      'If the king walks up to one of your rooks, move that rook far away along its row (to the other side of the board) and carry on.',
    ],
    tips: ['One rook guards a row, the other checks on the next row.', 'If the king comes close to a rook, move the rook far away along its row.'],
    practice: [
      { fen: '6k1/8/8/8/8/8/R7/1R4K1 w - - 0 1', side: 'w', goal: 'mate', limit: 3, prompt: 'The king is already on the edge. Climb the last two rows.' },
      { fen: '8/8/3k4/8/8/8/8/RR2K3 w - - 0 1', side: 'w', goal: 'mate', limit: 10, prompt: 'Now from the middle: climb the ladder all the way.' },
    ],
  },
  {
    id: 'e-queen-mate', title: 'King and queen against king', short: 'Shrink the box with your queen, then bring your king.',
    covers: ['p-queen-mate'],
    explain: [
      'A queen and king always beat a lone king. The queen can\'t do it alone, though: at the end your king has to help.',
      'The box: the enemy king can only walk on the squares your queen doesn\'t guard. Every queen move should make that box smaller. A good habit: put your queen a knight\'s jump away from their king.',
      'Once their king is stuck on the edge, stop moving the queen. Walk your own king over until it is two squares in front of theirs.',
      'Then the queen checks along the edge, protected by your king or with every escape square covered. That\'s mate.',
    ],
    tips: ['Queen a knight\'s jump from their king makes the box smaller.', 'King on the edge? Stop and walk your own king over.', 'Always leave their king a square to move to until you can mate.'],
    practice: [
      { fen: 'k7/8/1K6/8/8/8/7Q/8 w - - 0 1', side: 'w', goal: 'mate', limit: 1, prompt: 'Your king is already close. Find the mate in one.' },
      { fen: '8/8/8/8/2k5/8/8/1Q4K1 w - - 0 1', side: 'w', goal: 'mate', limit: 12, prompt: 'Push the king to an edge with your queen, then bring your king.' },
      { fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1', side: 'w', goal: 'mate', limit: 12, prompt: 'From the middle of the board. Shrink the box, bring the king, mate.' },
    ],
  },
  {
    id: 'e-stalemate', title: 'Don\'t stalemate!', short: 'The one way to throw away a won game with a queen.',
    explain: [
      'Stalemate: it is their move, their king is NOT in check, and they have no legal move. The game is a draw, even if you have a queen and they have nothing.',
      'It happens at the very end, when their king is in a corner and your queen takes its last square with a move that isn\'t check.',
      'The fix is one question before every move: "After my move, can their king still move?" If the answer is no, your move must be check (and then it\'s mate), or you must play something else.',
      'When their king is boxed in tightly, give it room: move the queen back a little, then bring your king.',
    ],
    tips: ['Before each move ask: can their king still move after it?', 'No move for them and no check = stalemate = draw.'],
    practice: [
      { fen: '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', side: 'w', goal: 'mate', limit: 1, prompt: 'Mate in one. Some queen moves look close but are stalemate.' },
      { fen: 'k7/2Q5/1K6/8/8/8/8/8 w - - 0 1', side: 'w', goal: 'mate', limit: 1, prompt: 'Their king has no moves right now. Mate it at once: any quiet move is stalemate.' },
      { fen: 'k7/8/1Q6/8/8/8/8/6K1 w - - 0 1', side: 'w', goal: 'mate', limit: 10, prompt: 'Their king can\'t move. Every king move you make now is stalemate. Give it a square first.' },
    ],
  },
  {
    id: 'e-rook-mate', title: 'King and rook against king', short: 'Box the king in with the rook and push it to the edge.',
    covers: ['p-rook-mate'],
    explain: [
      'A rook and king beat a lone king too, but it takes teamwork: the rook alone can\'t mate.',
      'The rook builds a box: it guards a whole row or column, and the king can\'t cross it. Keep the rook far from their king so it can\'t be attacked.',
      'Bring your king up next to the box. When the two kings face each other with one square between them, check with the rook: the king has to step back one row, and the box gets smaller.',
      'When the king has no good square, make a waiting move with the rook along its row. Repeat until the king is on the edge; the last check is mate.',
    ],
    tips: ['The rook guards a line the king can\'t cross.', 'Kings facing each other? Check with the rook.', 'Keep the rook far from their king.'],
    practice: [
      { fen: 'k7/8/1K6/8/8/8/8/7R w - - 0 1', side: 'w', goal: 'mate', limit: 1, prompt: 'The kings are close. Find the mate in one.' },
      { fen: '4k3/8/4K3/8/8/8/8/7R w - - 0 1', side: 'w', goal: 'mate', limit: 1, prompt: 'The kings face each other. Check on the edge!' },
      { fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1', side: 'w', goal: 'mate', limit: 30, prompt: 'From the middle. Box, bring the king, check when the kings face each other.' },
    ],
  },
  {
    id: 'e-square', title: 'The square of the pawn', short: 'Can a king catch a pawn? Count it in one glance.',
    explain: [
      'A pawn runs for the last row. Can the enemy king catch it? You don\'t need to count every move: draw a square.',
      'The square starts at the pawn and goes up to the row where it becomes a queen; it is as wide as it is tall. A pawn on a4 has the square a4–a8–e8–e4.',
      'If the king can step into the square on its move, it catches the pawn. If it can\'t, the pawn queens and the king is too late.',
      'Careful: a pawn on its starting row can jump two squares, so count it from one row further up.',
    ],
    tips: ['Draw the square from the pawn to its last row.', 'The king catches the pawn if it can step into the square.'],
    practice: [
      { fen: '8/8/8/6k1/P7/8/8/7K w - - 0 1', side: 'w', goal: 'promote', limit: 4, prompt: 'Their king is outside the square of your pawn. Run!' },
      { fen: '8/8/8/5k2/P7/8/8/7K b - - 0 1', side: 'b', goal: 'draw', limit: 8, prompt: 'You are Black. Step into the square and catch the pawn.' },
    ],
  },
  {
    id: 'e-opposition', title: 'King and pawn: the opposition', short: 'Which king-and-pawn endings win, and how to win them.',
    covers: ['p-pawn-6th', 'p-opposition'],
    explain: [
      'King and pawn against king: your king leads and the pawn follows. A pawn pushed alone is caught or blocked.',
      'Key squares: if your king gets two rows in front of the pawn (the square straight ahead or either side), the pawn queens whatever they do. For a pawn on e4 those are d6, e6 and f6.',
      'The opposition: kings facing each other with one square between them. Whoever has to move must step aside and let the other king through. Try to make it their move in that standoff.',
      'Defending? Keep your king in front of the pawn and take the opposition when their king comes forward. With an a- or h-pawn, get your king to the corner: that is a draw.',
      'At the end, watch for stalemate: with their king in the corner, give it a square.',
    ],
    tips: ['Lead with your king, not the pawn.', 'Kings facing each other: the side to move gives way.', 'Defending: stay in front of the pawn.'],
    practice: [
      { fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1', side: 'w', goal: 'promote', limit: 8, prompt: 'Your king is in front of the pawn: this always wins. Push their king away, then the pawn.' },
      { fen: '8/8/3k4/8/3K4/8/3P4/8 w - - 0 1', side: 'w', goal: 'promote', limit: 15, prompt: 'Don\'t push the pawn yet. Use your king and the opposition.' },
      { fen: '8/8/3k4/8/4K3/4P3/8/8 b - - 0 1', side: 'b', goal: 'draw', limit: 10, prompt: 'You are Black. Face their king (take the opposition) and hold the draw.' },
    ],
  },
];

/** Every practice position has its own lesson id: `${lesson.id}-${n}`, n from 1. */
export const practiceId = (lesson, i) => `${lesson.id}-${i + 1}`;
export const ENDGAME_IDS = ENDGAMES.flatMap((l) => l.practice.map((_, i) => practiceId(l, i)));

/** The lesson and practice index for a practice id (or null). */
export function findPractice(id) {
  for (const lesson of ENDGAMES) {
    const i = lesson.practice.findIndex((_, j) => practiceId(lesson, j) === id);
    if (i >= 0) return { lesson, index: i, task: lesson.practice[i] };
  }
  return null;
}

/** Progress through the course from /api/lessons: { done, total, next } per lesson, and the first lesson not finished. */
export function courseProgress(progress = {}) {
  const lessons = ENDGAMES.map((lesson) => {
    const ids = lesson.practice.map((_, i) => practiceId(lesson, i));
    const solved = ids.map((id) => !!progress[id]?.completed_at);
    return { lesson, done: solved.filter(Boolean).length, total: ids.length, next: solved.indexOf(false) };
  });
  return { lessons, next: lessons.find((l) => l.done < l.total) ?? null, finished: lessons.every((l) => l.done === l.total) };
}

const NAME = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const STALEMATE = 'Stalemate! Their king can\'t move but isn\'t in check, so the game is a draw. Before each move, ask: can their king still move after it?';

/** A pawn that just became a queen and can't be taken at once (`chess` is after `move`). */
export function safeQueen(chess, move) {
  // a queen, not a knight; and the game goes on (a stalemating queen is a draw, not a win)
  return move?.promotion === 'q' && !chess.isDraw() && !chess.moves({ verbose: true }).some((m) => m.to === move.to);
}

/**
 * After your move (already played on `chess`, `moves` = how many you've made): the end of the task, or null to go on.
 * Returns { won, why }.
 */
export function judgeMine(chess, task, move, moves) {
  if (task.goal === 'draw') return chess.isDraw() ? { won: true, why: drawWhy(chess) } : null;
  // checkmate always wins, whatever the goal: a promotion that mates included (and the engine has no reply to it)
  if (chess.isCheckmate()) return { won: true, why: 'Checkmate!' };
  if (task.goal === 'promote' && safeQueen(chess, move)) return { won: true, why: 'A new queen, and they can\'t take it.' };
  if (chess.isStalemate()) return { won: false, why: STALEMATE };
  if (chess.isDraw()) return { won: false, why: 'That\'s a draw: not enough pieces left to mate, or the same position came up again.' };
  if (moves >= task.limit) {
    return { won: false, why: task.goal === 'mate'
      ? `Out of moves: this one can be mated within ${task.limit}. Make the box smaller with every move.`
      : `Out of moves: the pawn should queen within ${task.limit}. Lead with your king, then push.` };
  }
  return null;
}

/**
 * After their reply (played on `chess`). `myCp` is the engine's score for you (centipawns), or null.
 * Returns { won, why } when the task ends, else null.
 */
export function judgeReply(chess, task, reply, moves, myCp = null) {
  // mated by the reply ends it, whatever the goal (no legal move left to play)
  if (task.goal !== 'draw' && chess.isCheckmate()) return { won: false, why: `${reply.san} is checkmate. Before each move, look at every check they could give.` };
  if (task.goal === 'draw') {
    if (chess.isCheckmate()) return { won: false, why: 'Checkmate. They made a queen and mated.' };
    if (safeQueen(chess, reply) || (myCp != null && myCp < -350)) {
      return { won: false, why: `After ${reply.san} they win: the pawn can't be stopped any more. ${task.side === 'b' ? 'Keep your king in front of the pawn and face their king.' : ''}`.trim() };
    }
    if (chess.isDraw()) return { won: true, why: drawWhy(chess) };
    if (moves >= task.limit) return { won: true, why: `You held for ${moves} moves. It\'s a draw.` };
    return null;
  }
  if (reply.captured) {
    return { won: false, why: task.goal === 'promote' && reply.captured === 'p'
      ? 'They took your pawn. Lead with your king and only push when the path is safe.'
      : `They took your ${NAME[reply.captured]}. Keep it protected, or far away from their king.` };
  }
  if (chess.isDraw()) return { won: false, why: 'That\'s a draw.' };
  // Stockfish knows king-and-pawn endings exactly: a score near 0 means the win is gone
  if (task.goal === 'promote' && myCp != null && myCp < 150) {
    return { won: false, why: 'That lets them draw: now their king can get in front of your pawn. Lead with your king and take the opposition.' };
  }
  return null;
}

function drawWhy(chess) {
  if (chess.isStalemate()) return 'Stalemate: it\'s a draw. Here that\'s what you wanted!';
  if (chess.isInsufficientMaterial()) return 'The pawn is gone: two kings can\'t mate, so it\'s a draw.';
  return 'It\'s a draw.';
}

/** Moves that would be stalemate right now (UCI): the board can mark them after a slip. */
export function stalemateMoves(fen) {
  const chess = new Chess(fen);
  return chess.moves({ verbose: true }).filter((m) => { chess.move(m); const s = chess.isStalemate(); chess.undo(); return s; })
    .map((m) => m.from + m.to + (m.promotion ?? ''));
}
