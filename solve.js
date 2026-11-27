// solve.js — a faster drop-in for makefun-diff 1.0.0.
//
// Exact rule (from the house baseline's header and vendor/makefun-diff/index.js):
// lines are cut after every "\n" (a trailing line with no "\n" is a line too);
// the common prefix is kept, then the common suffix of what is left; between
// them Myers's greedy search runs from the first lines, keeping on each
// diagonal the path reaching furthest into the old text, taking the deletion
// when a deletion and an insertion reach the same point, never moving past
// either text's end, pruning no edge diagonal, and following every run of
// equal lines as far as it goes; the first path to reach both ends is the
// script. The patch is then formatted exactly as makefun-diff writes it.
//
// Speed: the reference keeps a linked list of run objects per diagonal and
// allocates a new object per step. This version runs the same greedy search
// over one Int32Array V-row per d (x stored as x+1, so 0 means "no path"
// and no fill pass is needed), with the two edge diagonals specialised out
// of the inner loop so it carries no bounds checks, then backtracks the
// trace with the same tie-break. Same V values, same choices, same path —
// only the bookkeeping is cheaper. The middle lines are interned to
// integer ids once, so every comparison in the search is one integer
// compare.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/**
 * The edit-script runs of A into B as [kind, count] pairs, in order.
 * A and B are arrays of line strings (the middle after prefix/suffix trim).
 * Replicates makefun-diff's editRuns exactly: same V values per (d, k),
 * same deletion-on-tie choice, same first path to reach both ends.
 *
 * V values are stored x+1 (0 = no path). trace[d] starts at flat offset
 * d*d and holds 2d+1 entries, index k + d for diagonal k.
 */
function editRuns(A, B) {
  const N = A.length;
  const M = B.length;

  // Intern the middle lines to integer ids, one shared map for both sides,
  // so every comparison in the search is one integer compare (the snakes
  // re-scan lines millions of times across the (d, k) grid; string compares
  // there cost ~10ns each, integer compares ~1ns).
  const ids = new Map();
  const a = new Int32Array(N);
  const b = new Int32Array(M);
  let next = 0;
  for (let i = 0; i < N; i++) {
    let id = ids.get(A[i]);
    if (id === undefined) { id = next++; ids.set(A[i], id); }
    a[i] = id;
  }
  for (let j = 0; j < M; j++) {
    let id = ids.get(B[j]);
    if (id === undefined) { id = next++; ids.set(B[j], id); }
    b[j] = id;
  }

  // Trace: one Int32Array per d (trace[d][k + d] is x + 1 on diagonal k,
  // 0 when no path reaches it — zero-filled, so no fill pass is needed).
  // Per-d rows measured faster than one flat array (better cache locality).
  const trace = [];
  let v0 = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < N && y < M && a[x] === b[y]) { x++; y++; }
  v0[0] = x + 1;
  trace.push(v0);
  let D = 0;
  let kF = 0;

  if (x < N || y < M) {
    outer: for (let d = 1; d <= N + M; d++) {
      const v = new Int32Array(2 * d + 1);
      const vp = trace[d - 1];
      // Edge diagonal k = -d: insertion only, from k + 1 = -d + 1 (vp index 0).
      {
        const sv = vp[0];
        if (sv > 0 && sv - 2 + d < M) {
          let xx = sv - 1;
          let yy = xx + d;
          while (xx < N && yy < M && a[xx] === b[yy]) { xx++; yy++; }
          v[0] = xx + 1;
          if (xx >= N && yy >= M) { D = d; kF = -d; trace.push(v); break outer; }
        }
      }
      // Middle diagonals: both candidates in range, no bounds checks.
      // Running indices: jDel and jIns advance by 2 per step, as does w.
      let jDel = 0;
      let jIns = 2;
      let w = 2;
      for (let k = -d + 2; k <= d - 2; k += 2, jDel += 2, jIns += 2, w += 2) {
        const svDel = vp[jDel];
        const svIns = vp[jIns];
        let xx = -1;
        if (svDel > 0 && svDel - 1 < N) {
          // Deletion candidate: x = svDel, byDel = svDel - 1.
          if (svIns <= 0 || svDel - 1 >= svIns - 2 || svIns - 2 - k >= M) xx = svDel;
        }
        if (xx < 0) {
          // Insertion candidate: x = svIns - 1, byIns = svIns - 2.
          if (svIns > 0 && svIns - 2 - k < M) xx = svIns - 1;
          else continue;
        }
        let yy = xx - k;
        while (xx < N && yy < M && a[xx] === b[yy]) { xx++; yy++; }
        v[w] = xx + 1;
        if (xx >= N && yy >= M) { D = d; kF = k; trace.push(v); break outer; }
      }
      // Edge diagonal k = d: deletion only, from k - 1 = d - 1 (vp index 2d - 2).
      {
        const sv = vp[2 * d - 2];
        if (sv > 0 && sv - 1 < N) {
          let xx = sv;
          let yy = xx - d;
          while (xx < N && yy < M && a[xx] === b[yy]) { xx++; yy++; }
          v[2 * d] = xx + 1;
          if (xx >= N && yy >= M) { D = d; kF = d; trace.push(v); break outer; }
        }
      }
      trace.push(v);
    }
  }

  // Backtrack from (D, kF), recomputing each step's choice with the same
  // rule, and collect the runs in reverse (snake, then one edit, per step).
  const rev = [];
  let k = kF;
  for (let d = D; d >= 1; d--) {
    const vp = trace[d - 1];
    const v = trace[d];
    const xEnd = v[k + d] - 1;
    // Edge diagonals read past the row (k = -d / k = d): ?? 0 is "no path".
    const svDel = vp[k + d - 2] ?? 0;
    const svIns = vp[k + d] ?? 0;
    let fromDel = false;
    let xPre = -1;
    if (svDel > 0 && svDel - 1 < N) {
      if (svIns <= 0 || svDel - 1 >= svIns - 2 || svIns - 2 - k >= M) { fromDel = true; xPre = svDel; }
    }
    if (!fromDel) xPre = svIns - 1;
    const snake = xEnd - xPre;
    if (snake > 0) rev.push([KEEP, snake]);
    rev.push([fromDel ? DELETE : INSERT, 1]);
    k = fromDel ? k - 1 : k + 1;
  }
  const x0 = trace[0][0] - 1;
  if (x0 > 0) rev.push([KEEP, x0]);
  rev.reverse();
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === r[0]) last[1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  runs.push(...editRuns(a.slice(prefix, n - suffix), b.slice(prefix, m - suffix)));
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DELETE) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = ['makefun-diff/1 old=' + n + ' new=' + m + ' hunks=' + hunks.length + ' deleted=' + deleted + ' inserted=' + inserted + '\n'];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push('@ ' + (oldStart + 1) + ' ' + (oldEnd - oldStart) + ' ' + (newStart + 1) + ' ' + (newEnd - newStart) + '\n');
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
