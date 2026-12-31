/* Adapted from kw3l/rook 550e027 by The Rook authors (MIT, see ROOK-LICENSE.txt). */
const whiteMoved = (m) => m.before.split(' ')[1] === 'w';

/** Winning chance (0..100) for White, and a move's accuracy from the chance it lost: Lichess's published formulas. */
const chance = (e) => { const cp = e.mate !== null ? Math.sign(e.mate) * 1000 : e.cp; return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1); };
const moveAccuracy = (lost) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * lost) - 3.1669 + 1));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

/** A side's accuracy: Lichess's blend of a mean weighted by how sharp the position was and a harmonic mean. */
function accuracy(moves, chances, colour) {
  const size = Math.max(2, Math.min(8, Math.floor(moves.length / 10)));
  const acc = [], weight = [];
  moves.forEach((m, i) => {
    if (whiteMoved(m) !== (colour === 'white')) return;
    const from = Math.max(0, i - (size - 2)); // the positions leading up to the move
    const w = chances.slice(from, from + size);
    const mid = mean(w);
    acc.push(m.accuracy);
    weight.push(Math.max(0.5, Math.min(12, Math.sqrt(mean(w.map((x) => (x - mid) ** 2))))));
  });
  if (!acc.length) return null;
  const weighted = acc.reduce((s, a, i) => s + a * weight[i], 0) / weight.reduce((s, w) => s + w, 0);
  return (weighted + acc.length / acc.reduce((s, a) => s + 1 / Math.max(a, 1), 0)) / 2;
}
function evalText(m) {
  const v = m.mate ?? Math.round(m.cp / 10) / 10;
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return sign + (m.mate === null ? Math.abs(v).toFixed(1) : Math.abs(v) < 1 ? '#' : `M${Math.abs(v)}`);
}
function arrow([x1, y1], [x2, y2]) {
  const a = Math.atan2(y2 - y1, x2 - x1), sx = x1 + 0.5 + Math.cos(a) * 0.3, sy = y1 + 0.5 + Math.sin(a) * 0.3, ex = x2 + 0.5, ey = y2 + 0.5;
  const bx = ex - Math.cos(a) * 0.38, by2 = ey - Math.sin(a) * 0.38, nx = -Math.sin(a), ny = Math.cos(a);
  return `<path d="M${sx} ${sy}L${bx} ${by2}"/><polygon points="${ex},${ey} ${bx + nx * 0.24},${by2 + ny * 0.24} ${bx - nx * 0.24},${by2 - ny * 0.24}"/>`;
}
