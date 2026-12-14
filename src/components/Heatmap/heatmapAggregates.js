/** Numeric score only; skips null/undefined/NaN/non-numeric. */
export function toNumericScore(v) {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Score used to order one cell: the higher of the best descendant score (bds)
 * and the row's own expression score. A missing side leaves the other.
 */
export function cellOrderingScore(cell) {
  const selfScore = toNumericScore(cell?.value);
  const descendantScore = toNumericScore(cell?.maxExp);
  if (selfScore === null) return descendantScore;
  if (descendantScore === null) return selfScore;
  return Math.max(descendantScore, selfScore);
}

/** sum, max, or mean. Any other name is the mean, matching the previous default. */
export function aggregateScores(values, aggFn) {
  if (!values?.length) return null;
  if (aggFn === 'max') return Math.max(...values);
  if (aggFn === 'sum') return values.reduce((total, score) => total + score, 0);
  return values.reduce((total, score) => total + score, 0) / values.length;
}

/** Per term (row id), aggregate cell ordering scores across the genes in that row. */
export function computeTermAggregates(rows, aggFn) {
  const byTerm = new Map();
  (rows || []).forEach((d) => {
    const n = cellOrderingScore(d);
    if (n === null) return;
    if (!byTerm.has(d.y)) byTerm.set(d.y, []);
    byTerm.get(d.y).push(n);
  });
  const scores = new Map();
  byTerm.forEach((values, termId) => {
    const score = aggregateScores(values, aggFn);
    if (score !== null) scores.set(termId, score);
  });
  return scores;
}

// A row with its own calls keeps that score. A header with none (a single-cell-only
// organ) takes the same sum, max, or mean already used across genes.
export function expressionScoreForSort(node, scoreMap, aggFn) {
  if (scoreMap.has(node.id)) return scoreMap.get(node.id);
  const childScores = [];
  (node.children || []).forEach((child) => {
    const score = expressionScoreForSort(child, scoreMap, aggFn);
    if (Number.isFinite(score)) childScores.push(score);
  });
  const aggregated = aggregateScores(childScores, aggFn);
  return aggregated === null ? -Infinity : aggregated;
}
