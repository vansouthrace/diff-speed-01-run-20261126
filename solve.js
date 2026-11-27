// A faster drop-in for makefun-diff 1.0.0: run(input) returns exactly the patch make.fun's
// own makefun-diff returns for { old, new }, two texts, as one string. The rule it follows
// is the one the competition states: lines are cut after every "\n" only (a "\r" is part of
// its line) and a last line without "\n" is a line too; the common prefix is kept, then the
// common suffix of what is left; between them Myers's greedy search from the first lines,
// keeping on each diagonal the path reaching furthest into the old text, with a deletion
// winning a tie over an insertion, never moving past either text's end, pruning no edge
// diagonal, and following every run of equal lines as far as it goes; the first path to
// reach both ends is the script. The patch is "makefun-diff/1 old=N new=M hunks=H
// deleted=D inserted=I", then per hunk "@ os ol ns nl" and one line per covered line
// ("=" kept, "-" deleted, "+" inserted; deletions before insertions in each change run;
// up to 3 kept lines before and after each run; runs at most 6 kept lines apart share a
// hunk). A line ending its text with no newline is written with one and followed by "%".
// Identical texts are the first line alone.
//
// Why this is faster than the house baseline (which walks jsdiff's linked path objects):
// every line is interned once to a small integer id, so line equality is one integer
// compare; the search keeps only the furthest x per diagonal in flat Int32Arrays (one
// level per edit distance, kept for the backtrack) instead of allocating a path object
// per step; and the patch is built from the run list in a single pass. No wall clock,
// no randomness, no dependencies: the same input always gives the same output.

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Run kinds: kept, deleted, inserted. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its
 * own when the line had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** A text's lines as integer ids, each with its "\n" (the last one without, when the text
 * does not end in one). Lines are interned in the shared map so that two equal lines —
 * in either text — get the same id; `strs` maps each id back to its line. The map key
 * for a mid line is its content alone (the "\n" is implied, and a content never holds
 * one, since the text was split on it), so interning costs no concatenation per line;
 * only the last line, which has no "\n", carries one in its key so it can never equal
 * a mid line of the same content. The full line text is built once, when its id is
 * first made, and kept in `strs` for the patch writer. */
function lineIds(text, ids, strs) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const out = new Int32Array(parts.length);
  let count = 0;
  for (let i = 0; i < last; i++) {
    const key = parts[i];
    let id = ids.get(key);
    if (id === undefined) {
      id = strs.length;
      ids.set(key, id);
      strs.push(key + '\n');
    }
    out[count++] = id;
  }
  if (parts[last] !== '') {
    const key = parts[last] + '\n';
    let id = ids.get(key);
    if (id === undefined) {
      id = strs.length;
      ids.set(key, id);
      strs.push(parts[last]);
    }
    out[count++] = id;
  }
  return out.subarray(0, count);
}

/** The edit script of the middle region as runs [{ kind, count }]: Myers's greedy search
 * on the interned ids, with the competition's tie-break (a deletion wins over an
 * insertion when both reach the same point into the old text). The furthest x per
 * diagonal of every level is kept in one flat Int32Array so the backtrack can replay
 * the exact choices the forward search made. */
function editRuns(a, b, n, m) {
  if (n === 0 && m === 0) return [];
  // vs holds every level's V array back to back; offs[d] is where level d starts and
  // level d holds d + 1 entries, indexed by j = 0..d for diagonal k = 2j - d. An entry
  // of -1 means that diagonal holds no path at that level. The buffer starts large
  // enough for the usual edit distance so it grows at most once.
  let cap = 1 << 22;
  let vs = new Int32Array(cap);
  const offs = [0];
  let total = 1;
  // Level 0: the snake from the start, along diagonal 0.
  let x = 0;
  while (x < n && x < m && a[x] === b[x]) x++;
  vs[0] = x;
  if (x === n && x === m) return x > 0 ? [{ kind: KEEP, count: x }] : [];
  let dEnd = -1;
  let jEnd = -1;
  let xEnd = -1;
  for (let d = 1; ; d++) {
    const prevOff = offs[d - 1];
    if (total + d + 1 > cap) {
      cap *= 2;
      const grown = new Int32Array(cap);
      grown.set(vs.subarray(0, total));
      vs = grown;
    }
    const curOff = total;
    offs.push(curOff);
    total += d + 1;
    let done = false;
    // The deletion's source on diagonal k - 1 is the previous step's insertion source,
    // so it is carried in pvPrev instead of read again.
    let pvPrev = -1;
    for (let j = 0; j <= d; j++) {
      const k = 2 * j - d;
      // The insertion's source: the (d-1)-path on diagonal k + 1, when j is not the
      // last diagonal of this level.
      const pvIns = j < d ? vs[prevOff + j] : -1;
      // The deletion's candidate: one old line past the (d-1)-path on diagonal k - 1.
      const xDel = pvPrev >= 0 && pvPrev < n ? pvPrev + 1 : -1;
      // The insertion's candidate: one new line past the (d-1)-path on diagonal k + 1.
      const xIns = pvIns >= 0 && pvIns - k <= m ? pvIns : -1;
      // The candidate further into the old text wins; a deletion wins the tie; -1 on
      // both sides means this diagonal holds no path at this level.
      x = xDel >= xIns ? xDel : xIns;
      if (x < 0) {
        vs[curOff + j] = -1;
        pvPrev = pvIns;
        continue;
      }
      // Follow the run of equal lines as far as it goes.
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      vs[curOff + j] = x;
      if (x === n && y === m) {
        dEnd = d;
        jEnd = j;
        xEnd = x;
        done = true;
        break;
      }
      pvPrev = pvIns;
    }
    if (done) break;
  }
  // Walk the choices back from the first path to reach both ends, collecting the runs
  // in reverse: each level gives one edit (one line) and the snake that followed it.
  const segs = [];
  let d = dEnd;
  let j = jEnd;
  x = xEnd;
  while (d > 0) {
    const k = 2 * j - d;
    const prevOff = offs[d - 1];
    let xDel = -1;
    if (j >= 1) {
      const pv = vs[prevOff + j - 1];
      if (pv >= 0 && pv < n) xDel = pv + 1;
    }
    let xIns = -1;
    if (j <= d - 1) {
      const pv = vs[prevOff + j];
      if (pv >= 0 && pv - k <= m) xIns = pv;
    }
    const del = xDel >= 0 && (xIns < 0 || xDel >= xIns);
    const xAfterEdit = del ? xDel : xIns;
    const snake = x - xAfterEdit;
    if (snake > 0) segs.push({ kind: KEEP, count: snake });
    segs.push({ kind: del ? DELETE : INSERT, count: 1 });
    x = del ? vs[prevOff + j - 1] : vs[prevOff + j];
    j = del ? j - 1 : j;
    d--;
  }
  if (x > 0) segs.push({ kind: KEEP, count: x });
  segs.reverse();
  // Merge runs of one kind that the backtrack split apart.
  const runs = [];
  for (const s of segs) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === s.kind) last.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Identical texts are the first line alone: skip tokenising and the search entirely.
  // (The general path would reach the same answer — the prefix would eat both texts —
  // but there is no need to pay for it.)
  if (input.old === input.new) {
    const lines = input.old === '' ? 0 : input.old.split('\n').length - (input.old.endsWith('\n') ? 1 : 0);
    return `makefun-diff/1 old=${lines} new=${lines} hunks=0 deleted=0 inserted=0\n`;
  }
  const ids = new Map();
  const strs = [];
  const a = lineIds(input.old, ids, strs);
  const b = lineIds(input.new, ids, strs);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  // The search runs on the middle alone, so it is handed the middle's own lengths:
  // calling it with the subarrays but no lengths would leave n and m undefined and
  // the search would never reach either end.
  const midN = n - prefix - suffix;
  const midM = m - prefix - suffix;
  runs.push(...editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix), midN, midM));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines,
  // at old line o and new line p.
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
    let c = changes[changes.length - 1];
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
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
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
      for (; at < c.o; at++) out.push(written('=', strs[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', strs[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', strs[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', strs[a[at]]));
  }
  return out.join('');
}
