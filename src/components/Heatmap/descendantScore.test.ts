import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ANATOMICAL_ENTITY_ROW_ID,
  bestDescendantCellMarks,
  callDescendantExpressionScore,
  chevronMarkSize,
  cornerMarkSize,
  descendantChildMarks,
  descendantExpressionScore,
  descendantHighlightLabel,
  descendantMarkBox,
  formatExpressionScore,
  descendantScoreDisplayKeys,
  expandableTermIds,
  nextRowChevrons,
} from './descendantScore.ts';

test('reads a numeric best-descendant score', () => {
  assert.equal(descendantExpressionScore(87), 87);
  assert.equal(descendantExpressionScore(0), 0);
  assert.equal(descendantExpressionScore({ expressionScore: 42.5 }), 42.5);
});

test('ignores a missing or unusable best-descendant score', () => {
  assert.equal(descendantExpressionScore(undefined), undefined);
  assert.equal(descendantExpressionScore(null), undefined);
  assert.equal(descendantExpressionScore('87'), undefined);
  assert.equal(descendantExpressionScore({ expressionScore: '87' }), undefined);
  assert.equal(descendantExpressionScore(Number.NaN), undefined);
});

test('reads the score nested on expressionScore when the top-level field is null', () => {
  assert.equal(
    callDescendantExpressionScore({
      bestDescendantExpressionScore: null,
      expressionScore: {
        expressionScore: '60.07',
        bestDescendantExpressionScore: 73.13,
      },
    }),
    73.13
  );
  assert.equal(
    callDescendantExpressionScore({
      bestDescendantExpressionScore: 12,
      expressionScore: { bestDescendantExpressionScore: 99 },
    }),
    12
  );
  assert.equal(callDescendantExpressionScore({ expressionScore: { expressionScore: '60.07' } }), undefined);
  assert.equal(callDescendantExpressionScore(null), undefined);
});

test('rounds a score the same way the cell value is shown', () => {
  assert.equal(formatExpressionScore(42.126), 42.13);
  assert.equal(formatExpressionScore(0), 0);
});

test('marks every child on the path to the parent best, including ties', () => {
  const marks = descendantChildMarks(73.13, [
    { id: 'cortex', ownScore: '73.126', descendantScore: 40 },
    { id: 'stem', ownScore: 73.13, descendantScore: 10 },
    { id: 'other', ownScore: 20, descendantScore: 73.13 },
  ]);
  assert.equal(marks.get('cortex'), 'self');
  assert.equal(marks.get('stem'), 'self');
  // A sibling whose own score differs still leads to the same best descendant.
  assert.equal(marks.get('other'), 'branch');
});

test('keeps a corner mark inside a narrow column', () => {
  // Outer tile from a large gene set: about 22 by 27, with a 4px frame pad.
  const box = descendantMarkBox({ x: 0, y: 0, width: 21.97, height: 26.68 }, 4);
  assert.equal(box.x, 4);
  assert.ok(cornerMarkSize(box.width, box.height) >= 4);
  const wide = descendantMarkBox({ x: 0, y: 0, width: 47, height: 27 }, 4);
  assert.equal(wide.width, 39);
  assert.equal(cornerMarkSize(wide.width, wide.height), 8);
});

test('uses the outer corner when the fill cannot hold a mark', () => {
  const box = descendantMarkBox({ x: 1, y: 2, width: 11, height: 27 }, 4);
  assert.deepEqual(box, { x: 1, y: 2, width: 11, height: 27 });
  assert.ok(cornerMarkSize(box.width, box.height) >= 4);
  assert.equal(cornerMarkSize(2, 2), 0);
});

test('marks the branch that contains the parent best when no child score matches', () => {
  const marks = descendantChildMarks(90, [
    { id: 'cortex', ownScore: 40, descendantScore: 90 },
    { id: 'stem', ownScore: 50, descendantScore: 55 },
  ]);
  assert.equal(marks.get('cortex'), 'branch');
  assert.equal(marks.has('stem'), false);
  assert.equal(descendantChildMarks(undefined, [{ id: 'cortex', ownScore: 1 }]).size, 0);
});

test('marks children only while their parent is expanded', () => {
  const tree = [
    {
      id: 'brain',
      isExpanded: true,
      children: [{ id: 'cortex', isExpanded: false, children: [{ id: 'layer' }] }, { id: 'stem' }],
    },
    {
      id: 'heart',
      isExpanded: false,
      children: [{ id: 'ventricle' }],
    },
  ];
  const cells = [
    { x: 'geneA', y: 'brain', value: 10, maxExp: 90 },
    { x: 'geneA', y: 'cortex', value: 40, maxExp: 90 },
    { x: 'geneA', y: 'stem', value: 90, maxExp: 20 },
    { x: 'geneA', y: 'layer', value: 90, maxExp: 0 },
    { x: 'geneA', y: 'heart', value: 5, maxExp: 80 },
    { x: 'geneA', y: 'ventricle', value: 80, maxExp: 0 },
    { x: 'geneB', y: 'brain', value: 1, maxExp: 30 },
    { x: 'geneB', y: 'cortex', value: 30, maxExp: 4 },
  ];
  const marks = bestDescendantCellMarks(tree, cells);
  assert.equal(marks.get('geneA\u0000stem'), 'self');
  assert.equal(marks.get('geneA\u0000cortex'), 'branch');
  assert.equal(marks.has('geneA\u0000layer'), false);
  assert.equal(marks.has('geneA\u0000ventricle'), false);
  assert.equal(marks.get('geneB\u0000cortex'), 'self');
});

test('marks only the path to the anatomical entity best', () => {
  const tree = [
    {
      id: ANATOMICAL_ENTITY_ROW_ID,
      isExpanded: true,
      children: [
        {
          id: 'brain',
          isExpanded: true,
          children: [{ id: 'cortex' }, { id: 'stem' }],
        },
        {
          id: 'heart',
          isExpanded: true,
          children: [{ id: 'ventricle' }],
        },
      ],
    },
  ];
  // The root row has no call. 95 is still the best score reported under it.
  const cells = [
    { x: 'geneA', y: 'brain', value: 40, maxExp: 95 },
    { x: 'geneA', y: 'cortex', value: 95, maxExp: 20 },
    { x: 'geneA', y: 'stem', value: 70, maxExp: 70 },
    { x: 'geneA', y: 'heart', value: 30, maxExp: 90 },
    { x: 'geneA', y: 'ventricle', value: 90, maxExp: 0 },
  ];
  const marks = bestDescendantCellMarks(tree, cells, 'global');
  assert.equal(marks.get(`geneA\u0000brain`), 'branch');
  assert.equal(marks.get(`geneA\u0000cortex`), 'self');
  assert.equal(marks.has(`geneA\u0000stem`), false);
  assert.equal(marks.has(`geneA\u0000heart`), false);
  assert.equal(marks.has(`geneA\u0000ventricle`), false);
  assert.equal(descendantHighlightLabel('self', 'global'), 'this term holds the global best');
  assert.equal(descendantHighlightLabel('branch', 'parent'), "branch of the parent's best descendant");

  const parentMarks = bestDescendantCellMarks(tree, cells);
  assert.equal(parentMarks.has(`geneA\u0000brain`), false);
  assert.equal(parentMarks.get(`geneA\u0000cortex`), 'self');
  assert.equal(parentMarks.get(`geneA\u0000ventricle`), 'self');
});

test('puts a chevron on the next expandable row that contains the best score', () => {
  const tree = [
    {
      id: ANATOMICAL_ENTITY_ROW_ID,
      isTopLevelTerm: true,
      isExpanded: true,
      children: [
        {
          id: 'endocrine',
          isTopLevelTerm: true,
          isExpanded: false,
          children: [],
        },
        {
          id: 'brain',
          isTopLevelTerm: true,
          isExpanded: true,
          children: [{ id: 'cortex', isTopLevelTerm: false, isExpanded: false }],
        },
      ],
    },
  ];
  const cells = [
    { x: 'geneA', y: 'endocrine', value: 30, maxExp: 95 },
    { x: 'geneA', y: 'brain', value: 40, maxExp: 70 },
    { x: 'geneA', y: 'cortex', value: 70, maxExp: 20 },
  ];
  const marks = nextRowChevrons(tree, cells);
  assert.equal(marks.get('geneA\u0000endocrine'), 'chevron');
  assert.equal(marks.has('geneA\u0000brain'), false);
  assert.equal(marks.has('geneA\u0000cortex'), false);
  assert.equal(marks.has(`geneA\u0000${ANATOMICAL_ENTITY_ROW_ID}`), false);
});

test('moves the chevron onto a collapsed row whose single-cell data holds the best score', () => {
  const tree = [
    {
      id: 'endocrine',
      isTopLevelTerm: true,
      isExpanded: true,
      children: [
        {
          id: 'liver',
          isTopLevelTerm: false,
          isExpanded: false,
          children: [{ id: 'hepatocyte', isSingleCell: true, isTopLevelTerm: false, isExpanded: false }],
        },
        { id: 'heart', isTopLevelTerm: false, isExpanded: false, children: [{ id: 'ventricle' }] },
      ],
    },
  ];
  const cells = [
    { x: 'geneA', y: 'endocrine', value: 20, maxExp: 95 },
    { x: 'geneA', y: 'liver', value: 40, maxExp: 95 },
    { x: 'geneA', y: 'hepatocyte', value: 95, maxExp: 10 },
    { x: 'geneA', y: 'heart', value: 30, maxExp: 90 },
    { x: 'geneA', y: 'ventricle', value: 90, maxExp: 0 },
  ];
  const marks = nextRowChevrons(tree, cells);
  assert.equal(marks.get('geneA\u0000liver'), 'chevron');
  assert.equal(marks.has('geneA\u0000endocrine'), false);
  assert.equal(marks.has('geneA\u0000hepatocyte'), false);
  assert.equal(marks.has('geneA\u0000heart'), false);
});

test('drops the chevron when the row cannot be opened or the best score is already visible', () => {
  const collapsedAnatomy = [
    {
      id: 'liver',
      isTopLevelTerm: false,
      isExpanded: false,
      children: [{ id: 'lobe', isTopLevelTerm: false, isExpanded: false }],
    },
  ];
  const hiddenDeeper = [
    { x: 'geneA', y: 'liver', value: 40, maxExp: 95 },
    { x: 'geneA', y: 'lobe', value: 95, maxExp: 0 },
  ];
  assert.equal(nextRowChevrons(collapsedAnatomy, hiddenDeeper).size, 0);

  const opened = [
    {
      id: 'liver',
      isTopLevelTerm: false,
      isExpanded: true,
      children: [{ id: 'hepatocyte', isSingleCell: true, isTopLevelTerm: false }],
    },
  ];
  const visibleCell = [
    { x: 'geneA', y: 'liver', value: 40, maxExp: 95 },
    { x: 'geneA', y: 'hepatocyte', value: 95, maxExp: 0 },
  ];
  const arrived = nextRowChevrons(opened, visibleCell);
  assert.equal(arrived.get('geneA\u0000hepatocyte'), 'chevron-up');
  assert.equal(arrived.has('geneA\u0000liver'), false);

  const holder = [{ id: 'liver', isTopLevelTerm: true, isExpanded: false }];
  assert.equal(
    nextRowChevrons(holder, [{ x: 'geneA', y: 'liver', value: 95, maxExp: 95 }]).get('geneA\u0000liver'),
    'chevron-up'
  );
  assert.equal(chevronMarkSize(20, 12), 6);
  assert.equal(chevronMarkSize(3, 3), 0);
});

test('points the chevron at an open organ whose cell types are closed', () => {
  const tree = [
    {
      id: 'liver',
      isTopLevelTerm: false,
      isExpanded: true,
      cellTypesExpanded: false,
      children: [
        { id: 'lobe', isSingleCell: false, isExpanded: true },
        { id: 'hepatocyte', isSingleCell: true, isTopLevelTerm: false },
      ],
    },
  ];
  const cells = [
    { x: 'geneA', y: 'liver', value: 40, maxExp: 95 },
    { x: 'geneA', y: 'lobe', value: 30, maxExp: 10 },
    { x: 'geneA', y: 'hepatocyte', value: 95, maxExp: 0 },
  ];
  const marks = nextRowChevrons(tree, cells, new Set(['liver', 'lobe']));
  assert.equal(marks.get('geneA\u0000liver'), 'chevron');
  assert.equal(marks.has('geneA\u0000hepatocyte'), false);
  assert.equal(marks.has('geneA\u0000lobe'), false);
});

test('treats top-level terms and rows with sub-terms as expandable', () => {
  const ids = expandableTermIds([
    {
      id: 'endocrine',
      isTopLevelTerm: true,
      children: [
        {
          id: 'liver',
          isTopLevelTerm: false,
          children: [{ id: 'hepatocyte', isSingleCell: true, isTopLevelTerm: false }],
        },
        { id: 'lobe', isTopLevelTerm: false },
      ],
    },
  ]);
  assert.equal(ids.has('endocrine'), true);
  assert.equal(ids.has('liver'), true);
  assert.equal(ids.has('hepatocyte'), false);
  assert.equal(ids.has('lobe'), false);
});

test('paints the descendant score when the graph can show the child that holds it', () => {
  // Right lobe sits beside liver. Somatic cell sits under liver, even while liver is collapsed.
  const tree = [
    {
      id: 'endocrine',
      isTopLevelTerm: true,
      isExpanded: true,
      children: [
        {
          id: 'liver',
          isTopLevelTerm: false,
          isExpanded: false,
          children: [
            { id: 'hepatocyte', isSingleCell: true },
            { id: 'somatic', isSingleCell: true },
          ],
        },
        { id: 'right-lobe', isTopLevelTerm: false },
      ],
    },
  ];
  const cells = [
    { x: 'mouse', y: 'endocrine', value: 20, maxExp: 95 },
    { x: 'mouse', y: 'liver', value: 40, maxExp: 95 },
    { x: 'mouse', y: 'somatic', value: 95, maxExp: 0 },
    { x: 'mouse', y: 'hepatocyte', value: 30, maxExp: 0 },
    { x: 'human', y: 'endocrine', value: 20, maxExp: 95 },
    { x: 'human', y: 'liver', value: 40, maxExp: 95 },
    { x: 'human', y: 'somatic', value: 50, maxExp: 0 },
    { x: 'human', y: 'hepatocyte', value: 30, maxExp: 0 },
    { x: 'human', y: 'right-lobe', value: 95, maxExp: 0 },
  ];
  const keys = descendantScoreDisplayKeys(tree, cells);
  assert.equal(keys.has('mouse\u0000liver'), true);
  assert.equal(keys.has('human\u0000liver'), false);
  assert.equal(keys.has('mouse\u0000endocrine'), true);
  assert.equal(keys.has('human\u0000endocrine'), true);
  assert.equal(keys.has('mouse\u0000somatic'), false);
});

test('does not mark a not-expressed tile, even when its score is the highest', () => {
  const tree = [
    {
      id: ANATOMICAL_ENTITY_ROW_ID,
      isTopLevelTerm: true,
      isExpanded: false,
      children: [{ id: 'nervous', isTopLevelTerm: true, isExpanded: false }],
    },
  ];
  const cells = [
    { x: 'anole', y: ANATOMICAL_ENTITY_ROW_ID, value: 44.05, maxExp: 52.68, isExpressed: true },
    { x: 'anole', y: 'nervous', value: 63.31, maxExp: 70, isExpressed: false },
  ];
  const marks = nextRowChevrons(tree, cells);
  assert.equal(marks.get(`anole\u0000${ANATOMICAL_ENTITY_ROW_ID}`), 'chevron');
  assert.equal(marks.has('anole\u0000nervous'), false);
  const keys = descendantScoreDisplayKeys(tree, cells);
  assert.equal(keys.has(`anole\u0000${ANATOMICAL_ENTITY_ROW_ID}`), true);
  assert.equal(keys.has('anole\u0000nervous'), false);
});
