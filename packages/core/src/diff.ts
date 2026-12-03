/** Line diff (LCS) for comparing text/env versions. */
export interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

// ponytail: O(n*m) LCS, capped; switch to Myers if people diff files > 4000 lines
const MAX = 4000;

export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  if (x.length > MAX || y.length > MAX)
    return [
      ...x.map((t) => ({ type: 'del' as const, text: t })),
      ...y.map((t) => ({ type: 'add' as const, text: t })),
    ];
  const n = x.length;
  const m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      out.push({ type: 'same', text: x[i]! });
      i++;
      j++;
    } else if (L[i + 1]![j]! >= L[i]![j + 1]!) out.push({ type: 'del', text: x[i++]! });
    else out.push({ type: 'add', text: y[j++]! });
  }
  while (i < n) out.push({ type: 'del', text: x[i++]! });
  while (j < m) out.push({ type: 'add', text: y[j++]! });
  return out;
}
