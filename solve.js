// diff-speed: a faster drop-in for makefun-diff 1.0.0.
//
// It returns exactly makefun-diff 1.0.0's answer on every input: the same
// line splitting (cut after every "\n", a last line with no "\n" is a line
// too), the same common prefix then suffix trim, the same Myers greedy
// search (the deletion wins when a deletion and an insertion reach the
// same point, no edge-diagonal pruning, every run of equal lines followed
// as far as it goes, the first path to reach both ends is the script),
// and the same patch format. Only the machinery is different: lines are
// interned to small integers, and the search keeps one furthest-x value
// per diagonal per depth (a V trace) instead of a linked path object per
// diagonal, so the edit script is rebuilt from the trace instead of
// being carried along. That is the whole speedup: the reference allocates
// several objects per searched cell, this one writes one integer.
//
// No network, no subprocess, no eval, no state kept between calls: every
// run(input) works alone from its own input, so nothing leaks from one
// case to the next.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Run kinds, as the patch writes them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** Both texts' lines interned to small integers, one id per distinct line, so equality is an integer compare. */
function intern(oldLines, newLines) {
  const ids = new Map();
  const a = new Int32Array(oldLines.length);
  const b = new Int32Array(newLines.length);
  let next = 0;
  for (let i = 0; i < oldLines.length; i++) {
    const s = oldLines[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = next++;
      ids.set(s, id);
    }
    a[i] = id;
  }
  for (let i = 0; i < newLines.length; i++) {
    const s = newLines[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = next++;
      ids.set(s, id);
    }
    b[i] = id;
  }
  return { a, b };
}

/**
 * The edit script of the middle slices, as runs [{ kind, count }] in order.
 * a and b are Int32Arrays of interned line ids. The search is Myers's
 * greedy search exactly as makefun-diff states it: for d = 0, 1, 2, ... and
 * each diagonal k = x - y from -d to d in steps of 2, the furthest point a
 * path of d edits reaches on k is one old line past the furthest (d-1)
 * point on k - 1 (a deletion) or one new line past the furthest (d-1)
 * point on k + 1 (an insertion), whichever lies further into the old
 * text, the deletion when both reach the same point; a move past the end
 * of either text is no candidate; from that point the path follows every
 * run of equal lines as far as it goes. The first path to reach both ends
 * is the script.
 *
 * trace[d] is an Int32Array of length 2d + 3; entry j = k + d + 1 holds
 * x + 1 for diagonal k after d edits and its snake (0 = unreachable, so
 * a fresh array needs no filling). The script is rebuilt by walking the
 * trace back from (N, M), re-applying the same tie-break at every step.
 */
function middleRuns(a, b) {
  const N = a.length;
  const M = b.length;
  if (N === 0 && M === 0) return [];
  const Arr = N < 65535 ? Uint16Array : Int32Array;
  const trace = [];
  let row0 = new Arr(5);
  let x = 0;
  let y = 0;
  while (x < N && y < M && a[x] === b[y]) {
    x++;
    y++;
  }
  row0[2] = x + 1;
  trace.push(row0);
  let D = -1;
  if (x === N && y === M) {
    D = 0;
  } else {
    for (let d = 1; d <= N + M && D < 0; d++) {
      const row = new Arr(2 * d + 5);
      const prev = trace[d - 1];
      for (let k = -d; k <= d; k += 2) {
        // The deletion's reach (one old line past diagonal k - 1) and the
        // insertion's reach (diagonal k + 1, same old position), -2 when
        // the move is no candidate: its diagonal unreachable at d - 1, or
        // the line it would consume past the end of its text. The row has
        // two margin slots a side, read as 0 (unreachable), so no k guard.
        let byDel = -2;
        let byIns = -2;
        const sDel = prev[k + d];
        if (sDel !== 0 && sDel - 1 < N) byDel = sDel;
        const sIns = prev[k + d + 2];
        if (sIns !== 0 && sIns - k - 2 < M) byIns = sIns - 1;
        if (byDel === -2 && byIns === -2) continue;
        let xx = byDel >= byIns ? byDel : byIns;
        let yy = xx - k;
        while (xx < N && yy < M && a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        row[k + d + 2] = xx + 1;
        if (xx === N && yy === M) D = d;
      }
      trace.push(row);
    }
  }
  if (D < 0) throw new Error('diff-speed: the search ended without reaching both ends');

  // Rebuild the script from the trace, walking back from (N, M). At each
  // depth the step into (d, k) is re-decided with the forward tie-break,
  // and the snake between the step and (x, y) is read off the trace
  // positions, never by re-comparing lines, so a line equal on both sides
  // of a step can never be swallowed into the wrong run.
  const rev = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let cx = N;
  let ck = N - M;
  for (let d = D; d >= 1; d--) {
    const prev = trace[d - 1];
    const delS = prev[ck + d];
    const insS = prev[ck + d + 2];
    const canDel = delS !== 0 && delS - 1 < N;
    const canIns = insS !== 0 && insS - ck - 2 < M;
    const isDel = canDel && (!canIns || delS >= insS - 1);
    const prevK = isDel ? ck - 1 : ck + 1;
    const px = prev[prevK + d + 1] - 1;
    push(KEEP, cx - (isDel ? px + 1 : px));
    push(isDel ? DELETE : INSERT, 1);
    cx = px;
    ck = prevK;
  }
  push(KEEP, cx);
  rev.reverse();
  return rev;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff's patch of the two texts' lines, from the runs over them. */
function buildPatch(aLines, bLines, runs) {
  const n = aLines.length;
  const m = bLines.length;
  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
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
      for (; at < c.o; at++) out.push(written(KEEP, aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aLines[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input, faster. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }
  const aLines = tokenize(input.old);
  const bLines = tokenize(input.new);
  const { a, b } = intern(aLines, bLines);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  if (prefix > 0) pushRun(KEEP, prefix);
  const mid = middleRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix));
  for (const r of mid) pushRun(r.kind, r.count);
  if (suffix > 0) pushRun(KEEP, suffix);
  return buildPatch(aLines, bLines, runs);
}
