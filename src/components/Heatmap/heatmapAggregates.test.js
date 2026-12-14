import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cellOrderingScore, computeTermAggregates, expressionScoreForSort } from './heatmapAggregates.js';

const cells = [
  { x: 'geneA', y: 'brain', value: 10, maxExp: 90 },
  { x: 'geneB', y: 'brain', value: 80, maxExp: 30 },
  { x: 'geneA', y: 'heart', value: 5, maxExp: 40 },
  { x: 'geneB', y: 'heart', value: 70 },
  { x: 'geneA', y: 'liver', value: null, maxExp: 15 },
  { x: 'geneB', y: 'liver', value: 'nope', maxExp: null },
];

test('a cell orders by the higher of the best descendant score and its own score', () => {
  assert.equal(cellOrderingScore({ value: 10, maxExp: 90 }), 90);
  assert.equal(cellOrderingScore({ value: 80, maxExp: 30 }), 80);
  assert.equal(cellOrderingScore({ value: 70 }), 70);
  assert.equal(cellOrderingScore({ value: null, maxExp: 15 }), 15);
  assert.equal(cellOrderingScore({ value: null, maxExp: null }), null);
});

test('sum, max, and mean aggregate max(bds, self score) and rank higher totals first', () => {
  const sum = computeTermAggregates(cells, 'sum');
  const max = computeTermAggregates(cells, 'max');
  const mean = computeTermAggregates(cells, 'mean');

  // brain: max(90, 10) + max(30, 80) = 170
  // heart: max(40, 5) + 70 = 110
  // liver: 15 only; the non-numeric self score is skipped
  assert.equal(sum.get('brain'), 170);
  assert.equal(sum.get('heart'), 110);
  assert.equal(sum.get('liver'), 15);
  assert.deepEqual(
    [...sum.keys()].sort((a, b) => sum.get(b) - sum.get(a)),
    ['brain', 'heart', 'liver']
  );

  assert.equal(max.get('brain'), 90);
  assert.equal(max.get('heart'), 70);
  assert.equal(max.get('liver'), 15);

  assert.equal(mean.get('brain'), 85);
  assert.equal(mean.get('heart'), 55);
  assert.equal(mean.get('liver'), 15);
});

test('a header with no calls of its own uses the same aggregation over its children', () => {
  const scores = new Map([
    ['cortex', 90],
    ['stem', 20],
  ]);
  const header = { id: 'brain', children: [{ id: 'cortex' }, { id: 'stem' }] };

  assert.equal(expressionScoreForSort(header, scores, 'sum'), 110);
  assert.equal(expressionScoreForSort(header, scores, 'max'), 90);
  assert.equal(expressionScoreForSort(header, scores, 'mean'), 55);
  assert.equal(expressionScoreForSort({ id: 'cortex' }, scores, 'sum'), 90);
  assert.equal(expressionScoreForSort({ id: 'empty' }, new Map(), 'sum'), -Infinity);
});
