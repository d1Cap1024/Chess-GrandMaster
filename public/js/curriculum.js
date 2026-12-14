// Curriculum for every level: opening repertoires to drill, and key positions to practise.
// Each lesson has a `level`: 'beginner' (under ~1000), 'club' (~1000–1800) or 'advanced' (1800+).
// Pure data, shared by the browser and the tests (which check every move is legal).
import { ENDGAME_IDS } from './endgames.js';

export const PRINCIPLES = [
  ['Take the centre', 'Open with a centre pawn (e4 or d4) and fight for e4, d4, e5, d5.'],
  ['Develop pieces, not pawns', 'Bring out knights and bishops before moving more pawns. Knights before bishops is a good habit.'],
  ['Castle early', 'Castle within the first 10 moves. Your king is safe and a rook joins the game.'],
  ['Don\'t bring the queen out early', 'She gets chased around and you lose time. Develop the small pieces first.'],
  ['Don\'t move a piece twice', 'In the opening, each move should bring a new piece into play — unless you are winning material or stopping a threat.'],
  ['Know your first moves by heart', 'Playing your opening from memory saves minutes on the clock for the moves that matter.'],
];

export const LEVELS = [
  { id: 'beginner', label: 'Beginner', range: 'under 1000', max: 1000 },
  { id: 'club', label: 'Club', range: '1000–1800', max: 1800 },
  { id: 'advanced', label: 'Advanced', range: '1800+', max: Infinity },
];

/** The level that fits a rating (beginner when unknown). */
export const levelFor = (rating) => (LEVELS.find((l) => (rating ?? 0) < l.max) ?? LEVELS[0]).id;

/**
 * Opening lines. `side` is the colour you play. `moves` are SAN from the start position.
 * `notes[i]` explains move i (0-based ply). Your moves are drilled; the others are played for you.
 */
export const OPENINGS = [
  {
    id: 'w-italian', level: 'beginner', group: 'White', side: 'w', title: 'Italian Game',
    intro: 'Your main opening as White. Quick development, the bishop on c4 eyes f7, and you castle fast.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O', 'Re1', 'a6', 'Bb3'],
    notes: {
      0: 'Take the centre and open lines for your queen and bishop.',
      2: 'Develop a knight toward the centre and attack the e5 pawn.',
      4: 'The bishop aims at f7, the weakest square near Black\'s king.',
      6: 'Prepares d4 later, to build a big centre.',
      8: 'Calmly protects e4 and opens the way for your other bishop.',
      10: 'Castle early. Your king is safe and your rook is ready.',
      12: 'The rook supports the centre on the e-file.',
      14: 'Step the bishop back now, before ...b5 attacks it with tempo.',
    },
  },
  {
    id: 'w-two-knights', level: 'beginner', group: 'White', side: 'w', title: 'Italian: when Black plays 3...Nf6',
    intro: 'Black attacks e4 instead of copying you. Defend it simply and keep developing.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Be7', 'O-O', 'O-O', 'Re1', 'd6', 'c3'],
    notes: {
      4: 'Same plan as always: bishop to c4.',
      5: 'Black attacks your e4 pawn.',
      6: 'Defend e4 with a pawn. Simple and solid.',
      8: 'Castle.',
      10: 'Rook to the centre file.',
      12: 'Prepare d4 and give your bishop a safe retreat on c2.',
    },
  },
  {
    id: 'w-vs-sicilian', level: 'beginner', group: 'White', side: 'w', title: 'Against the Sicilian (1...c5)',
    intro: 'Black avoids 1...e5. Check with the bishop, trade it, and castle — no theory to memorise.',
    moves: ['e4', 'c5', 'Nf3', 'd6', 'Bb5+', 'Bd7', 'Bxd7+', 'Qxd7', 'O-O', 'Nc6', 'c3', 'Nf6', 'Re1'],
    notes: {
      2: 'Develop the knight, same as always.',
      4: 'A check that develops your bishop and gets ready to castle.',
      6: 'Trade bishops. Simple, and now you can castle.',
      8: 'Castle.',
      10: 'Prepare d4 to take the centre.',
      12: 'Rook supports e4 and the coming d4.',
    },
  },
  {
    id: 'w-vs-french', level: 'beginner', group: 'White', side: 'w', title: 'Against the French (1...e6)',
    intro: 'Push past Black\'s pawns and grab space. Black\'s light-squared bishop gets stuck.',
    moves: ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6', 'Be2'],
    notes: {
      2: 'Take the whole centre while you can.',
      4: 'Push past. Your e5 pawn cramps Black.',
      6: 'Support d4 with another pawn so you never lose it.',
      8: 'Develop and defend d4 again.',
      10: 'Develop and get ready to castle.',
    },
  },
  {
    id: 'w-vs-caro', level: 'beginner', group: 'White', side: 'w', title: 'Against the Caro-Kann (1...c6)',
    intro: 'The same space-grabbing idea as against the French.',
    moves: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5', 'O-O'],
    notes: {
      2: 'Take the centre.',
      4: 'Push past and grab space.',
      6: 'Develop a knight.',
      8: 'Develop and prepare to castle.',
      10: 'Castle. Your king is safe before the position opens.',
    },
  },
  {
    id: 'b-e5', level: 'beginner', group: 'Black vs 1.e4', side: 'b', title: 'Answer 1.e4 with 1...e5',
    intro: 'Copy White\'s good ideas: centre pawn, knights, bishop, castle.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3', 'O-O', 'c3', 'd6'],
    notes: {
      1: 'Take your share of the centre.',
      3: 'White attacks e5. Defend it while developing.',
      5: 'Your bishop eyes f2, White\'s weak spot.',
      7: 'Develop the other knight.',
      9: 'Castle.',
      11: 'Solid. Opens your light-squared bishop and supports e5.',
    },
  },
  {
    id: 'b-scholars', level: 'beginner', group: 'Black vs 1.e4', side: 'b', title: 'Stop Scholar\'s Mate',
    intro: 'Beginners love the early queen attack on f7. Here is how to stop it and punish it.',
    moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6', 'Nc3', 'Bg7'],
    notes: {
      2: 'The queen attacks e5 and f7.',
      3: 'Defend e5 first.',
      4: 'Now the bishop joins: Qxf7 would be checkmate!',
      5: 'Block the queen. Never ...Nf6?? here: Qxf7 is mate.',
      6: 'The queen comes back to aim at f7 again.',
      7: 'Block f7 with a knight and develop at the same time.',
      9: 'Develop and get ready to castle. White wasted time with the queen.',
    },
  },
  {
    id: 'b-ruy', level: 'beginner', group: 'Black vs 1.e4', side: 'b', title: 'When White plays 3.Bb5',
    intro: 'The Spanish (Ruy Lopez). Kick the bishop and develop normally.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O'],
    notes: {
      5: 'Ask the bishop what it wants.',
      7: 'Develop and attack e4.',
      9: 'Quiet development, ready to castle.',
      11: 'Now e5 needed defending: White threatened Bxc6 and Nxe5. Push the bishop away.',
      13: 'Support e5 for good.',
      15: 'Castle.',
    },
  },
  {
    id: 'b-scotch', level: 'beginner', group: 'Black vs 1.e4', side: 'b', title: 'When White plays 3.d4',
    intro: 'White opens the centre. Take, then develop with tempo.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nc3', 'Bb4'],
    notes: {
      5: 'Take the pawn.',
      7: 'Develop and attack e4.',
      9: 'Pin the knight that defends e4.',
    },
  },
  {
    id: 'b-qgd', level: 'beginner', group: 'Black vs 1.d4', side: 'b', title: 'Answer 1.d4 with 1...d5',
    intro: 'Solid and simple: hold d5 with ...e6, develop, castle.',
    moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'Nbd7'],
    notes: {
      1: 'Take your share of the centre.',
      3: 'Support d5. Don\'t worry about the c4 pawn.',
      5: 'Develop.',
      7: 'Break the pin on your knight.',
      9: 'Castle.',
      11: 'Develop the last knight. Next: ...c6 and ...c5 or ...e5 to free your game.',
    },
  },
  {
    id: 'b-london', level: 'beginner', group: 'Black vs 1.d4', side: 'b', title: 'When White plays the London (2.Bf4)',
    intro: 'A popular system. Develop, then hit the centre with ...c5.',
    moves: ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'e6', 'Nf3', 'c5', 'c3', 'Nc6', 'Nbd2', 'Bd6'],
    notes: {
      3: 'Develop.',
      5: 'Open your dark-squared bishop.',
      7: 'Challenge White\'s centre.',
      9: 'Develop and add pressure on d4.',
      11: 'Offer to trade White\'s best bishop.',
    },
  },
  {
    id: 'b-english', level: 'beginner', group: 'Black vs 1.d4', side: 'b', title: 'When White plays 1.c4 or 1.Nf3',
    intro: 'Take the centre with ...e5 and develop your knights.',
    moves: ['c4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6', 'g3', 'd5', 'cxd5', 'Nxd5'],
    notes: {
      1: 'Grab the centre square White left alone.',
      3: 'Develop.',
      5: 'Defend e5 and develop.',
      7: 'Strike in the centre.',
      9: 'Recapture with the knight, which is now active in the middle.',
    },
  },

  // ---- club ----
  {
    id: 'w-ruy-closed', level: 'club', group: 'White', side: 'w', title: 'Ruy Lopez: Closed main line',
    intro: 'The most classical 1.e4 e5 opening. Slow pressure on e5, then a central build-up with d4.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3'],
    notes: {
      4: 'Pressure the knight that defends e5.',
      6: 'Keep the pin-like pressure; Bxc6 is possible later but gives up the bishop pair.',
      8: 'Castle. If ...Nxe4, then d4 or Re1 wins the pawn back with the better game.',
      10: 'Now e4 really is defended.',
      12: 'The bishop keeps aiming at f7 from b3.',
      14: 'Prepares d4 and gives the bishop a retreat on c2.',
      16: 'Stops ...Bg4 pinning your knight, so d4 can come next.',
    },
  },
  {
    id: 'w-open-sicilian', level: 'club', group: 'White', side: 'w', title: 'Open Sicilian: English Attack',
    intro: 'Meet the Najdorf head-on: Be3, f3, Qd2 and long castling, then a kingside pawn storm.',
    moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3', 'e5', 'Nb3', 'Be6', 'f3'],
    notes: {
      4: 'Open the position: you get faster development, Black gets the extra centre pawn.',
      8: 'Defend e4 and develop.',
      10: 'The English Attack set-up: Be3, f3, Qd2, O-O-O, then g4.',
      12: 'Retreat the knight to b3 (not f3), keeping f-pawn free.',
      14: 'Secures e4 and prepares g4–g5. Next come Qd2 and long castling.',
    },
  },
  {
    id: 'w-french-advance', level: 'club', group: 'White', side: 'w', title: 'French: Advance Variation',
    intro: 'Grab space with e5 and support d4 with c3 and Nf3. Black attacks d4; you hold it.',
    moves: ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6', 'a3'],
    notes: {
      4: 'Gain space and cramp Black\'s pieces, especially the c8 bishop.',
      6: 'Support d4 with a pawn so it can\'t be won.',
      8: 'More support for d4.',
      10: 'Prepares b4 to grab queenside space and push Black\'s pieces back.',
    },
  },
  {
    id: 'w-caro-advance', level: 'club', group: 'White', side: 'w', title: 'Caro-Kann: Advance (Short) Variation',
    intro: 'Space with e5, quick development, and c4 or dxc5 at the right moment.',
    moves: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5', 'Be3'],
    notes: {
      4: 'Take space. Black\'s bishop gets out to f5 before ...e6, which is the point of the Caro.',
      6: 'Simple development; castle next.',
      8: 'Modest but solid: castle quickly.',
      10: 'Puts pressure on c5 and prepares dxc5 when it gains a tempo.',
    },
  },
  {
    id: 'b-ruy-chigorin', level: 'club', group: 'Black vs 1.e4', side: 'b', title: 'Ruy Lopez as Black: Chigorin',
    intro: 'Hold the e5 point, chase the bishop, then gain queenside space with ...Na5 and ...c5.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3', 'Na5', 'Bc2', 'c5'],
    notes: {
      5: 'Ask the bishop right away.',
      7: 'Develop and hit e4.',
      9: 'Calm development; castle next.',
      11: 'Now e4 is defended, so the threat was Bxc6 and Nxe5. Kick the bishop first.',
      13: 'Solidly support e5 and open the c8 bishop.',
      15: 'King safe, rooks connected soon.',
      17: 'Chase the strong b3 bishop off the a2–g8 diagonal.',
      19: 'Gain queenside space and pressure d4.',
    },
  },
  {
    id: 'b-qgd-tartakower', level: 'club', group: 'Black vs 1.d4', side: 'b', title: 'Queen\'s Gambit Declined: Tartakower',
    intro: 'Rock-solid: hold d5 with pawns, develop, castle, then fianchetto the problem bishop with ...b6.',
    moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'h6', 'Bh4', 'b6'],
    notes: {
      3: 'Support d5 with a pawn. Your c8 bishop is locked in for now; ...b6 will fix that.',
      5: 'Develop and add a defender to d5.',
      7: 'Break the pin and prepare to castle.',
      9: 'Castle.',
      11: 'Ask the bishop: keeping the pin costs White options later.',
      13: 'The Tartakower idea: the c8 bishop comes out on b7.',
    },
  },
  // ---- advanced ----
  {
    id: 'w-catalan', level: 'advanced', group: 'White', side: 'w', title: 'Open Catalan',
    intro: 'Long-diagonal pressure with Bg2. Give the c4 pawn, win it back, and squeeze the queenside.',
    moves: ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2', 'Be7', 'Nf3', 'O-O', 'O-O', 'dxc4', 'Qc2', 'a6', 'Qxc4', 'b5', 'Qc2', 'Bb7', 'Bd2'],
    notes: {
      4: 'The Catalan: the bishop goes to g2 to hit the long diagonal.',
      10: 'Castle and let Black keep the pawn for now.',
      12: 'Win the pawn back with the queen.',
      14: 'Take it back. Black gains time with ...b5, but you keep the long diagonal.',
      16: 'The queen steps back, eyeing c6 and h7.',
      18: 'Main line: Bd2 heading for a5 or fighting for c3, then Rc1.',
    },
  },
  {
    id: 'b-najdorf', level: 'advanced', group: 'Black vs 1.e4', side: 'b', title: 'Sicilian Najdorf: 6.Bg5 main line',
    intro: 'The sharpest main line. Know the first moves cold: one tempo matters here.',
    moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Bg5', 'e6', 'f4', 'Be7', 'Qf3', 'Qc7', 'O-O-O', 'Nbd7'],
    notes: {
      9: 'The Najdorf move: controls b5 and prepares ...e5 or ...b5.',
      11: 'Solid: stops Nd5 and prepares ...Be7.',
      13: 'Break the pin. Sharper is 7...b5 or 7...Qb6 (the Poisoned Pawn).',
      15: 'The queen leaves d8, where it was behind the pin, and watches e5 and the c-file.',
      17: 'Develop toward c5 and e5; ...b5 comes next.',
    },
  },
  {
    id: 'b-kid', level: 'advanced', group: 'Black vs 1.d4', side: 'b', title: 'King\'s Indian: Mar del Plata',
    intro: 'Let White build a big centre, then hit it with ...e5 and attack on the kingside.',
    moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7'],
    notes: {
      3: 'Fianchetto: the bishop will hit the centre from g7.',
      7: 'Hold e5 back for a moment; let White commit.',
      11: 'Strike the centre.',
      13: 'Pressure d4 to force a decision.',
      15: 'The knight heads for the kingside. Next: ...Nd7 or ...Ne8 and ...f5.',
    },
  },
  {
    id: 'b-berlin', level: 'advanced', group: 'Black vs 1.e4', side: 'b', title: 'Ruy Lopez: Berlin endgame',
    intro: 'The drawing weapon of the elite: trade queens early and defend a solid, slightly worse endgame.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Nxe4', 'd4', 'Nd6', 'Bxc6', 'dxc6', 'dxe5', 'Nf5', 'Qxd8+', 'Kxd8'],
    notes: {
      5: 'The Berlin: counterattack e4 right away.',
      7: 'Take it: you can afford to because e5 is attacked in return.',
      9: 'Hit the bishop and cover b5/c4.',
      11: 'Recapture with the d-pawn: it opens the d-file and your c8 bishop.',
      13: 'The best square for the knight; it eyes d4 and h4.',
      15: 'No castling, but with queens off the king is a fine piece on d8–c8.',
    },
  },
];

/**
 * Key positions to practise against the engine. You play `side`; the engine plays the other side.
 * goal: 'mate' (deliver checkmate), 'promote' (make a queen it can't take) or
 * 'hold' (defend a drawn position for `par` moves without letting it slip).
 */
export const POSITIONS = [
  {
    id: 'p-queen-mate', level: 'beginner', title: 'Checkmate with king and queen', side: 'w', goal: 'mate', par: 10,
    fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1',
    tips: [
      'Use the queen to shrink the king\'s box: stay a knight\'s move away from the enemy king.',
      'Once the king is stuck on the edge, stop and walk your own king over.',
      'Watch out for stalemate: always leave the enemy king a legal move until you mate.',
    ],
  },
  {
    id: 'p-two-rooks', level: 'beginner', title: 'Ladder mate with two rooks', side: 'w', goal: 'mate', par: 8,
    fen: '8/8/3k4/8/8/8/8/RR2K3 w - - 0 1',
    tips: [
      'One rook cuts off a rank, the other checks on the next rank. Swap roles and climb.',
      'If the king attacks a rook, move that rook far away along its rank.',
      'You don\'t need your king at all.',
    ],
  },
  {
    id: 'p-rook-mate', level: 'beginner', title: 'Checkmate with king and rook', side: 'w', goal: 'mate', par: 20,
    fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1',
    tips: [
      'Cut the king off with the rook, then bring your king up.',
      'When the kings face each other (opposition), check with the rook to push the king back a line.',
      'Keep the rook far from the enemy king so it can\'t be attacked.',
    ],
  },
  {
    id: 'p-pawn-6th', level: 'beginner', title: 'Promote a pawn: king in front', side: 'w', goal: 'promote', par: 6,
    fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1',
    tips: [
      'Your king in front of the pawn on the 6th rank always wins.',
      'Use the king to push the enemy king away from the queening square, then push the pawn.',
      'Avoid stalemate when the enemy king is in the corner.',
    ],
  },
  {
    id: 'p-opposition', level: 'beginner', title: 'Promote a pawn: take the opposition', side: 'w', goal: 'promote', par: 10,
    fen: '8/8/3k4/8/3K4/8/3P4/8 w - - 0 1',
    tips: [
      'Don\'t rush the pawn. Lead with your king.',
      'Opposition: kings facing each other with one square between — whoever does NOT have to move wins the standoff.',
      'Your spare pawn move (d2-d3 or d2-d4) can hand the move to your opponent at the right moment.',
    ],
  },
  {
    id: 'p-back-rank', level: 'beginner', title: 'Back-rank mate', side: 'w', goal: 'mate', par: 1,
    fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
    tips: [
      'Black\'s king is trapped behind its own pawns.',
      'A rook or queen on the back rank is checkmate.',
      'Remember this for your own king too: give it an escape square (like h3) when you have time.',
    ],
  },
  // ---- club ----
  {
    id: 'p-lucena', level: 'club', title: 'Lucena position: build a bridge', side: 'w', goal: 'promote', par: 12,
    fen: '1K6/1P1k4/8/8/8/8/r7/2R5 w - - 0 1',
    tips: [
      'First push the black king one more file away with a rook check (Rd1+).',
      'Bring the rook to the 4th rank (Rd4): that is the "bridge".',
      'Walk your king out toward the rook; when the checks come, block them with the rook.',
    ],
  },
  {
    id: 'p-philidor', level: 'club', title: 'Philidor defence: hold the draw', side: 'b', goal: 'hold', par: 15,
    fen: '4k3/R7/1r6/3KP3/8/8/8/8 b - - 0 1',
    tips: [
      'Keep your rook on the 6th rank so the white king can\'t come forward.',
      'Only when the pawn steps to e6 does your rook go to the back (e.g. Rb1) and check from behind.',
      'Keep your king on the queening square (e8 or nearby).',
    ],
  },
  {
    id: 'p-two-bishops', level: 'club', title: 'Checkmate with two bishops', side: 'w', goal: 'mate', par: 20,
    fen: '8/8/3k4/8/8/8/8/2B1KB2 w - - 0 1',
    tips: [
      'Side by side, the bishops make a wall the king can\'t cross.',
      'Bring your king up to help; push the enemy king into a corner.',
      'Watch for stalemate when the king is in the corner.',
    ],
  },
  {
    id: 'p-queen-vs-pawn', level: 'club', title: 'Queen against a pawn on the 7th', side: 'w', goal: 'mate', par: 14,
    fen: '8/8/8/8/8/1K6/3pk3/7Q w - - 0 1',
    tips: [
      'Check, or pin, until the king has to stand in front of its own pawn.',
      'Every time the king blocks the pawn, you get one free move: bring your king closer.',
      'Repeat until your king arrives, then win the pawn and mate.',
    ],
  },
  // ---- advanced ----
  {
    id: 'p-kbn', level: 'advanced', title: 'Checkmate with bishop and knight', side: 'w', goal: 'mate', par: 33,
    fen: '8/8/3k4/8/8/8/8/1N2KB2 w - - 0 1',
    tips: [
      'You can only mate in a corner of the bishop\'s colour (here light: a8 or h1).',
      'First drive the king to the edge with all three pieces, then herd it toward the right corner.',
      'Learn the "W" manoeuvre of the knight to keep the king from escaping along the edge. You have 50 moves.',
    ],
  },
  {
    id: 'p-vancura', level: 'advanced', title: 'Vancura defence: hold against a rook pawn', side: 'b', goal: 'hold', par: 15,
    fen: 'R7/6k1/P4r2/1K6/8/8/8/8 b - - 0 1',
    tips: [
      'Attack the a-pawn from the side with your rook, so the white rook is tied to it.',
      'When the white king comes toward the pawn, check it from behind.',
      'Keep your king on g7/h7, out of the way of rook checks along the 7th rank.',
    ],
  },
];

export { ENDGAMES } from './endgames.js';

/** Every id the lessons API accepts: opening lines, key positions, and each endgame-course practice position. */
export const ALL_LESSON_IDS = [...OPENINGS.map((o) => o.id), ...POSITIONS.map((p) => p.id), ...ENDGAME_IDS];
