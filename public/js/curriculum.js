// Beginner curriculum: a small opening repertoire to drill, and key positions to practise.
// Pure data, shared by the browser and the tests (which check every move is legal).

export const PRINCIPLES = [
  ['Take the centre', 'Open with a centre pawn (e4 or d4) and fight for e4, d4, e5, d5.'],
  ['Develop pieces, not pawns', 'Bring out knights and bishops before moving more pawns. Knights before bishops is a good habit.'],
  ['Castle early', 'Castle within the first 10 moves. Your king is safe and a rook joins the game.'],
  ['Don\'t bring the queen out early', 'She gets chased around and you lose time. Develop the small pieces first.'],
  ['Don\'t move a piece twice', 'In the opening, each move should bring a new piece into play — unless you are winning material or stopping a threat.'],
  ['Know your first moves by heart', 'Playing your opening from memory saves minutes on the clock for the moves that matter.'],
];

/**
 * Opening lines. `side` is the colour you play. `moves` are SAN from the start position.
 * `notes[i]` explains move i (0-based ply). Your moves are drilled; the others are played for you.
 */
export const OPENINGS = [
  {
    id: 'w-italian', group: 'White', side: 'w', title: 'Italian Game',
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
    id: 'w-two-knights', group: 'White', side: 'w', title: 'Italian: when Black plays 3...Nf6',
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
    id: 'w-vs-sicilian', group: 'White', side: 'w', title: 'Against the Sicilian (1...c5)',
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
    id: 'w-vs-french', group: 'White', side: 'w', title: 'Against the French (1...e6)',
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
    id: 'w-vs-caro', group: 'White', side: 'w', title: 'Against the Caro-Kann (1...c6)',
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
    id: 'b-e5', group: 'Black vs 1.e4', side: 'b', title: 'Answer 1.e4 with 1...e5',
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
    id: 'b-scholars', group: 'Black vs 1.e4', side: 'b', title: 'Stop Scholar\'s Mate',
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
    id: 'b-ruy', group: 'Black vs 1.e4', side: 'b', title: 'When White plays 3.Bb5',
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
    id: 'b-scotch', group: 'Black vs 1.e4', side: 'b', title: 'When White plays 3.d4',
    intro: 'White opens the centre. Take, then develop with tempo.',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nc3', 'Bb4'],
    notes: {
      5: 'Take the pawn.',
      7: 'Develop and attack e4.',
      9: 'Pin the knight that defends e4.',
    },
  },
  {
    id: 'b-qgd', group: 'Black vs 1.d4', side: 'b', title: 'Answer 1.d4 with 1...d5',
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
    id: 'b-london', group: 'Black vs 1.d4', side: 'b', title: 'When White plays the London (2.Bf4)',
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
    id: 'b-english', group: 'Black vs 1.d4', side: 'b', title: 'When White plays 1.c4 or 1.Nf3',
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
];

/**
 * Key positions to practise against the engine. You play `side`; the engine defends.
 * goal: 'mate' (deliver checkmate) or 'promote' (make a queen it can't take).
 */
export const POSITIONS = [
  {
    id: 'p-queen-mate', title: 'Checkmate with king and queen', side: 'w', goal: 'mate', par: 10,
    fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1',
    tips: [
      'Use the queen to shrink the king\'s box: stay a knight\'s move away from the enemy king.',
      'Once the king is stuck on the edge, stop and walk your own king over.',
      'Watch out for stalemate: always leave the enemy king a legal move until you mate.',
    ],
  },
  {
    id: 'p-two-rooks', title: 'Ladder mate with two rooks', side: 'w', goal: 'mate', par: 8,
    fen: '8/8/3k4/8/8/8/8/RR2K3 w - - 0 1',
    tips: [
      'One rook cuts off a rank, the other checks on the next rank. Swap roles and climb.',
      'If the king attacks a rook, move that rook far away along its rank.',
      'You don\'t need your king at all.',
    ],
  },
  {
    id: 'p-rook-mate', title: 'Checkmate with king and rook', side: 'w', goal: 'mate', par: 20,
    fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1',
    tips: [
      'Cut the king off with the rook, then bring your king up.',
      'When the kings face each other (opposition), check with the rook to push the king back a line.',
      'Keep the rook far from the enemy king so it can\'t be attacked.',
    ],
  },
  {
    id: 'p-pawn-6th', title: 'Promote a pawn: king in front', side: 'w', goal: 'promote', par: 6,
    fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1',
    tips: [
      'Your king in front of the pawn on the 6th rank always wins.',
      'Use the king to push the enemy king away from the queening square, then push the pawn.',
      'Avoid stalemate when the enemy king is in the corner.',
    ],
  },
  {
    id: 'p-opposition', title: 'Promote a pawn: take the opposition', side: 'w', goal: 'promote', par: 10,
    fen: '8/8/3k4/8/3K4/8/3P4/8 w - - 0 1',
    tips: [
      'Don\'t rush the pawn. Lead with your king.',
      'Opposition: kings facing each other with one square between — whoever does NOT have to move wins the standoff.',
      'Your spare pawn move (d2-d3 or d2-d4) can hand the move to your opponent at the right moment.',
    ],
  },
  {
    id: 'p-back-rank', title: 'Back-rank mate', side: 'w', goal: 'mate', par: 1,
    fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
    tips: [
      'Black\'s king is trapped behind its own pawns.',
      'A rook or queen on the back rank is checkmate.',
      'Remember this for your own king too: give it an escape square (like h3) when you have time.',
    ],
  },
];

export const ALL_LESSON_IDS = [...OPENINGS.map((o) => o.id), ...POSITIONS.map((p) => p.id)];
