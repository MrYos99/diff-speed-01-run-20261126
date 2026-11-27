// solve.js — a faster drop-in for makefun-diff 1.0.0.
//
// Same answer as makefun-diff's diffPatch for every input, by the same
// rule: lines cut after every "\n", longest common prefix then suffix,
// then Myers's greedy search with make.fun's tie-break (a deletion wins
// over an insertion when both reach the same point into the old text),
// and the same patch layout (3 lines of context, change runs at most 6
// kept lines apart share a hunk, "%" after a line with no newline).
//
// The speed comes from doing the search on interned line ids in flat
// Int32Array diagonals instead of one heap object per search step. The
// greedy choices are identical; only the bookkeeping is cheaper. Lines
// repeat heavily in these texts (about one in four is a blank line, a
// brace or boilerplate), so interning also turns the snake's string
// compares into integer compares.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

// A diagonal no path reached. -1 is a real position (nothing consumed),
// so the sentinel sits far below it.
const DEAD = -2147483648;

/**
 * One text, tokenized: lines cut after every "\n", the last line kept
 * bare when the text does not end in one. Lines are interned to integer
 * ids shared with the other text, so equal lines share an id. A bare
 * last line gets its own id space, so it never equals a line with "\n".
 * Returns { lines, ids, n }.
 */
function tokenize(text, maps) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const hasBare = parts[last] !== '';
  const n = last + (hasBare ? 1 : 0);
  const lines = new Array(n);
  const ids = new Int32Array(n);
  for (let i = 0; i < last; i++) {
    const p = parts[i];
    let id = maps.nl.get(p);
    if (id === undefined) {
      id = maps.next++;
      maps.nl.set(p, id);
    }
    ids[i] = id;
    lines[i] = p + '\n';
  }
  if (hasBare) {
    const p = parts[last];
    let id = maps.bare.get(p);
    if (id === undefined) {
      id = maps.next++;
      maps.bare.set(p, id);
    }
    ids[last] = id;
    lines[last] = p;
  }
  return { lines, ids, n };
}

/**
 * The edit script of the middle slices as [{ kind, count }] runs, in
 * order. aIds/bIds are the interned line ids; the slices are
 * [aStart, aStart + n2) and [bStart, bStart + m2). Exact replica of
 * the greedy search: d = 0, 1, 2, ...; k from -d to d in steps of 2;
 * on each diagonal the furthest of the deletion / insertion candidates,
 * deletion on a tie, never past either text's end; then the snake over
 * equal lines; the first (d, k) to reach both ends is the script.
 *
 * Each depth keeps one Int32Array row, padded with DEAD at both ends
 * so the two source diagonals read without bounds checks, and the
 * snake's bound is hoisted out of its loop.
 */
function myersRuns(aIds, aStart, n2, bIds, bStart, m2) {
  if (n2 === 0) return m2 === 0 ? [] : [{ kind: INSERT, count: m2 }];
  if (m2 === 0) return [{ kind: DELETE, count: n2 }];

  // snaps[d] holds depth d's furthest old position per diagonal:
  // cell ki + 1 is diagonal k = 2 * ki - d, cells 0 and d + 2 DEAD.
  const snaps = [];
  let prev = new Int32Array(3);
  prev[0] = DEAD;
  prev[2] = DEAD;
  let x = -1;
  let y = -1;
  while (x + 1 < n2 && y + 1 < m2 && aIds[aStart + x + 1] === bIds[bStart + y + 1]) {
    x++;
    y++;
  }
  prev[1] = x;
  snaps.push(prev);
  let D = 0;
  let K = 0;
  let found = x + 1 >= n2 && y + 1 >= m2;
  const maxEdit = n2 + m2;
  for (let d = 1; d <= maxEdit && !found; d++) {
    const cur = new Int32Array(d + 3);
    cur[0] = DEAD;
    cur[d + 2] = DEAD;
    for (let k = -d, ki = 0; k <= d; k += 2, ki++) {
      const rm = prev[ki];
      const ad = prev[ki + 1];
      const canRemove = rm !== DEAD && rm + 1 < n2;
      const canAdd = ad !== DEAD && ad - k < m2;
      if (!canRemove && !canAdd) {
        cur[ki + 1] = DEAD;
        continue;
      }
      // Deletion wins the tie: it reaches rm + 1 into the old text,
      // the insertion reaches ad.
      x = canRemove && (!canAdd || rm + 1 >= ad) ? rm + 1 : ad;
      y = x - k;
      // The snake stops at the nearer end: y + 1 < m2 is x + 1 < m2 + k.
      const lim = n2 < m2 + k ? n2 : m2 + k;
      while (x + 1 < lim && aIds[aStart + x + 1] === bIds[bStart + y + 1]) {
        x++;
        y++;
      }
      cur[ki + 1] = x;
      if (x + 1 >= n2 && y + 1 >= m2) {
        D = d;
        K = k;
        found = true;
        break;
      }
    }
    snaps.push(cur);
    prev = cur;
  }
  if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk back from (D, K), re-applying the same choice at each depth.
  // Segments come out last-first: one snake then one edit per depth.
  const segs = [];
  let d = D;
  let k = K;
  x = snaps[D][((K + D) >> 1) + 1];
  while (d > 0) {
    const pv = snaps[d - 1];
    const ki = (k + d) >> 1;
    const rm = pv[ki];
    const ad = pv[ki + 1];
    const canRemove = rm !== DEAD && rm + 1 < n2;
    const canAdd = ad !== DEAD && ad - k < m2;
    const isDel = canRemove && (!canAdd || rm + 1 >= ad);
    const xEdit = isDel ? rm + 1 : ad;
    const snake = x - xEdit;
    if (snake > 0) segs.push({ kind: KEEP, count: snake });
    segs.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    if (isDel) {
      k = k - 1;
      x = rm;
    } else {
      k = k + 1;
      x = ad;
    }
    d--;
  }
  const x0 = snaps[0][1];
  if (x0 + 1 > 0) segs.push({ kind: KEEP, count: x0 + 1 });

  // Reverse into order and merge neighbours of one kind.
  const runs = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    const lastRun = runs.length > 0 ? runs[runs.length - 1] : undefined;
    if (lastRun !== undefined && lastRun.kind === s.kind) lastRun.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, and "%" on a line of its own when it had no newline. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** The patch of the two tokenized texts, from the run list. */
function render(aLines, bLines, n, m, runs) {
  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prevC = h !== undefined ? h[h.length - 1] : undefined;
    if (prevC !== undefined && c.o - (prevC.o + prevC.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const maps = { nl: new Map(), bare: new Map(), next: 0 };
  const a = tokenize(input.old, maps);
  const b = tokenize(input.new, maps);
  const n = a.n;
  const m = b.n;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a.ids[prefix] === b.ids[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a.ids[n - 1 - suffix] === b.ids[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(a.ids, prefix, n - suffix - prefix, b.ids, prefix, m - suffix - prefix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
  return render(a.lines, b.lines, n, m, runs);
}
