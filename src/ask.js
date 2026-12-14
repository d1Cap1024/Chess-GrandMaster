// "Ask GM": questions about a position in plain words. Stockfish works out the facts first (best lines,
// threats, loose pieces, what the moves you ask about lead to); an optional language model running on this
// computer only puts those facts into words, and any move it mentions that isn't in the facts is flagged.
// Without a model, the facts themselves are the answer. Nothing leaves this computer unless you point
// GM_LLM_URL somewhere else.
import { Chess } from 'chess.js';
import { moverWin } from './evaluate.js';
import { describeThreat, passFen, loosePieces, material, whyItWorks, hangs, PIECE } from '../public/js/why.js';

export function llmConfig(env = process.env) {
  return {
    url: (env.GM_LLM_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, ''),
    model: env.GM_LLM_MODEL ?? 'qwen2.5:3b',
    api: env.GM_LLM_API === 'openai' ? 'openai' : 'ollama', // Ollama's API, or any OpenAI-compatible server
    off: env.GM_LLM === 'off',
  };
}

/** Is a model available? { available, model, reason }. */
export async function llmStatus(cfg = llmConfig()) {
  if (cfg.off) return { available: false, model: cfg.model, reason: 'Turned off (GM_LLM=off).' };
  try {
    const res = await fetch(`${cfg.url}${cfg.api === 'openai' ? '/v1/models' : '/api/tags'}`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { available: false, model: cfg.model, reason: `The model server answered ${res.status}.` };
    const data = await res.json();
    const names = cfg.api === 'openai' ? (data.data ?? []).map((m) => m.id) : (data.models ?? []).map((m) => m.name);
    const has = names.some((n) => n === cfg.model || n.split(':')[0] === cfg.model || n === `${cfg.model}:latest`);
    return has ? { available: true, model: cfg.model } : { available: false, model: cfg.model, reason: `The model ${cfg.model} isn't installed (found: ${names.join(', ') || 'none'}).` };
  } catch {
    return { available: false, model: cfg.model, reason: 'No local model server is running.' };
  }
}

const SAN_RE = /\b(O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#]?/g;
const clean = (san) => san.replace(/^\d+\.+/, '').replace(/[+#!?]+$/, '');

/** Legal moves mentioned in a question (SAN like Nf3, or UCI like g1f3), as [{ uci, san }]. */
export function movesIn(fen, text) {
  const out = new Map();
  const tryMove = (spec) => {
    try { const m = new Chess(fen).move(spec); out.set(m.san, { uci: m.from + m.to + (m.promotion ?? ''), san: m.san }); } catch { /* not a move here */ }
  };
  for (const [tok] of text.matchAll(SAN_RE)) tryMove(clean(tok));
  for (const [tok] of text.matchAll(/\b[a-h][1-8][a-h][1-8][qrbn]?\b/g)) tryMove({ from: tok.slice(0, 2), to: tok.slice(2, 4), promotion: tok[4] });
  return [...out.values()];
}

const sanLine = (fen, ucis, n = 5) => {
  const chess = new Chess(fen);
  const out = [];
  for (const u of ucis.slice(0, n)) {
    try { out.push(chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return out;
};

/** A line with move numbers, as in "3.Bb5 a6 4.Ba4" or "3...a6 4.Ba4", so whose move is whose is never in doubt. */
export function numbered(fen, sans) {
  const [, turn, , , , full] = fen.split(' ');
  let n = Number(full) || 1;
  let white = turn === 'w';
  return sans.map((s, i) => {
    const out = white ? `${n}.${s}` : i === 0 ? `${n}...${s}` : s;
    if (!white) n++;
    white = !white;
    return out;
  }).join(' ');
}

/**
 * The facts for one position, as short sentences, plus every move they mention (for checking the answer).
 * analysis: { lines: [{ score, pv }] } for the position (White's view as cp via `cp`), threat: { uci } or null,
 * asked: [{ uci, san, cp, pv }] for the moves in the question (cp after the move, White's view), played: uci.
 * threatChecked: false when the threat check failed or timed out: then nothing is said about threats (no
 * threat found is not the same as no threat).
 */
export function buildFacts(fen, { lines = [], threat = null, threatChecked = true, asked = [], played = null }) {
  const chess = new Chess(fen);
  const me = chess.turn();
  const them = me === 'w' ? 'b' : 'w';
  const side = me === 'w' ? 'White' : 'Black';
  const facts = [];
  const sans = new Set();
  const note = (xs) => { for (const s of xs) sans.add(clean(s)); return xs; };
  facts.push(`${side} is to move.${chess.inCheck() ? ` ${side} is in check.` : ''}`);
  const diff = material(chess, me) - material(chess, them);
  facts.push(diff === 0 ? 'Material is level.' : `${diff > 0 ? side : me === 'w' ? 'Black' : 'White'} is ahead by ${Math.abs(diff)} point${Math.abs(diff) > 1 ? 's' : ''} of material.`);
  lines.forEach((l, i) => {
    if (!l.pv?.length) return;
    const line = note(sanLine(fen, l.pv));
    facts.push(`${i === 0 ? 'Best move' : `Alternative ${i}`}: ${line[0]} (${side}'s winning chances ${Math.round(moverWin(l.cp, me))}%). Likely continuation: ${numbered(fen, line)}.`);
    if (i === 0) {
      const why = whyItWorks(fen, l.pv);
      if (why.length) facts.push(`Why ${line[0]} works: ${why.join(' ')}`);
    }
  });
  if (threat?.uci) {
    const pass = passFen(fen);
    const d = pass && describeThreat(pass, threat.uci, threat.line);
    if (d) { note(sanLine(pass, [threat.uci])); facts.push(`The opponent's threat if ${side} ignored it: ${d.text}.`); }
  } else if (!chess.inCheck() && threatChecked) facts.push('The opponent has no serious threat right now.');
  for (const [who, color] of [[side, me], [me === 'w' ? 'Black' : 'White', them]]) {
    const loose = loosePieces(chess, color).slice(0, 3);
    if (loose.length) facts.push(`${who}'s pieces that can be won: ${loose.map((p) => `${PIECE[p.type]} on ${p.square}`).join(', ')}.`);
  }
  const best = lines[0];
  for (const a of asked) {
    note([a.san]);
    const after = new Chess(fen);
    after.move(a.san);
    const reply = note(sanLine(after.fen(), a.pv ?? []));
    const winA = Math.round(moverWin(a.cp, me));
    const winB = best ? Math.round(moverWin(best.cp, me)) : null;
    const hung = hangs(fen, a.uci);
    const verdict = winB == null ? '' : winB - winA < 5 ? ' That is about as good as the best move.' : ` That is ${winB - winA} points worse than the best move.`;
    facts.push(`${a.uci === played ? 'The move played, ' : ''}${a.san}: ${side}'s winning chances after it are ${winA}%.${verdict}${hung ? ` It leaves the ${PIECE[hung.type]} on ${hung.square} to be taken.` : ''}${reply.length ? ` Best reply: ${numbered(after.fen(), reply)}.` : ''}`);
  }
  return { facts, sans: [...sans] };
}

/** Piece moves the answer mentions that are not in the facts (it may be making them up). */
export function unverifiedMoves(answer, sans) {
  const known = new Set(sans.map(clean));
  const out = new Set();
  for (const [tok] of answer.matchAll(SAN_RE)) {
    const t = clean(tok);
    if (/^[a-h][1-8]$/.test(t)) continue; // a square, not necessarily a move
    if (!known.has(t)) out.add(t);
  }
  return [...out];
}

export function prompt({ facts, question, level }) {
  return [
    { role: 'system', content: `You are GM, a friendly chess coach for a ${level ?? 'beginner'} player. Answer in plain words, in at most 120 words. Use ONLY the facts below: never invent moves, evaluations or lines that are not in them. If the facts don't answer the question, say what they do show. Name moves exactly as written in the facts. Lines are numbered: "3.Bb5" is White's move, "3...a6" is Black's. How to read winning chances (use this, don't quote it): about 50% is a level game, above 70% is winning, above 90% is completely winning.` },
    { role: 'user', content: `FACTS (from Stockfish):\n- ${facts.join('\n- ')}\n\nQUESTION: ${question}` },
  ];
}

/** Ask the local model. Resolves the answer text. */
export async function askModel(messages, cfg = llmConfig()) {
  const openai = cfg.api === 'openai';
  const res = await fetch(`${cfg.url}${openai ? '/v1/chat/completions' : '/api/chat'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(openai
      // chat_template_kwargs: llama.cpp and vLLM switch off "thinking" (Qwen3 and the like) with it; others ignore it
      ? { model: cfg.model, messages, temperature: 0.2, chat_template_kwargs: { enable_thinking: false } }
      : { model: cfg.model, messages, stream: false, options: { temperature: 0.2 } }),
    signal: AbortSignal.timeout(300_000), // the first question can wait for the model to load
  });
  if (!res.ok) throw new Error(`The model server answered ${res.status}`);
  const data = await res.json();
  const text = String(openai ? data.choices?.[0]?.message?.content ?? '' : data.message?.content ?? '');
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim(); // a model that thinks out loud anyway
}
