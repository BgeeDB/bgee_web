import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyCellTypeToggle,
  cellTypesOpen,
  childRowVisible,
  setCellTypeGroupsExpanded,
  showsAnatomyToggle,
} from './singleCellRows.js';

test('a cell-only organ uses the chevron and keeps brackets for anatomy', () => {
  const blood = {
    id: 'blood',
    isExpanded: true,
    cellTypesExpanded: true,
    hasBeenQueried: true,
    children: [{ id: 't-cell', isSingleCell: true, groupedUnderAnatEntity: true }],
  };
  const hemolymphoid = {
    id: 'hemolymphoid',
    isTopLevelTerm: true,
    isExpanded: true,
    hasBeenQueried: true,
    children: [blood, { id: 'serum', isSingleCell: false }],
  };

  assert.equal(showsAnatomyToggle(blood), false);
  assert.equal(showsAnatomyToggle(hemolymphoid), true);
  assert.equal(childRowVisible(blood, blood.children[0]), true);
  assert.equal(cellTypesOpen(applyCellTypeToggle(blood)), false);
});

test('closing cell types on a mixed organ leaves anatomical children open', () => {
  const brain = {
    id: 'brain',
    isExpanded: true,
    children: [
      { id: 'cortex', isSingleCell: false },
      { id: 'neuron', isSingleCell: true, groupedUnderAnatEntity: true },
    ],
  };
  const closed = setCellTypeGroupsExpanded([brain], false)[0];
  assert.equal(closed.isExpanded, true);
  assert.equal(closed.cellTypesExpanded, false);
  assert.equal(childRowVisible(closed, closed.children[0]), true);
  assert.equal(childRowVisible(closed, closed.children[1]), false);

  const reopened = { ...closed, ...applyCellTypeToggle(closed) };
  assert.equal(reopened.isExpanded, true);
  assert.equal(childRowVisible(reopened, reopened.children[1]), true);
});
