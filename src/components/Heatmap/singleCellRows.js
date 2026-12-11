export const COLLAPSE_SINGLE_CELL_STORAGE_KEY = 'bgee-heatmap-collapse-single-cell';

// Cell-type guides on the y-axis. Anatomical elbows stay black.
export const CELL_TYPE_COLOR = '#3d5c73';

export function readCollapseSingleCell() {
  try {
    const stored = localStorage.getItem(COLLAPSE_SINGLE_CELL_STORAGE_KEY);
    if (stored == null) return false;
    return JSON.parse(stored) === true;
  } catch {
    return false;
  }
}

// A row that is a cell-type call, nested under an anatomical entity.
export function isCellTypeRow(node) {
  return Boolean(node?.isSingleCell || node?.groupedUnderAnatEntity);
}

// A grouping row whose children are only cell-type calls.
export function isCellTypeGroup(node) {
  const children = node?.children || [];
  return children.length > 0 && children.every((child) => isCellTypeRow(child));
}

export function hasCellTypeChild(node) {
  return (node?.children || []).some((child) => isCellTypeRow(child));
}

export function hasAnatomicalChild(node) {
  return (node?.children || []).some((child) => !isCellTypeRow(child));
}

// Brackets open anatomical children, or a top-level term that has not been queried yet.
// A row whose children are only cell types uses the cell-type chevron instead.
export function showsAnatomyToggle(node) {
  if (!node || isCellTypeGroup(node)) return false;
  if (hasAnatomicalChild(node)) return true;
  return node.isTopLevelTerm === true && !node.hasBeenQueried;
}

// Explicit cellTypesExpanded wins. Otherwise cell types follow the anatomical flag,
// which is how a pure cell-type group has always opened.
export function cellTypesOpen(node) {
  if (!node) return false;
  if (typeof node.cellTypesExpanded === 'boolean') return node.cellTypesExpanded;
  return node.isExpanded === true;
}

export function childRowVisible(parent, child) {
  if (!parent) return true;
  if (isCellTypeRow(child)) return cellTypesOpen(parent);
  return parent.isExpanded === true;
}

export function directCellTypeCount(node) {
  return (node?.children || []).filter((child) => isCellTypeRow(child)).length;
}

// Chevron click. A pure cell-type group keeps isExpanded in step, because that
// flag is what the rest of the tree still reads for a group with no anatomy.
export function applyCellTypeToggle(node) {
  const open = !cellTypesOpen(node);
  if (isCellTypeGroup(node)) return { isExpanded: open, cellTypesExpanded: open };
  return { cellTypesExpanded: open };
}

// Hide cell-type rows that sit directly under an anatomical term.
// Rows nested under a cell-type group stay on that group so it can show its chevron.
// A mixed organ that the user has reopened (cellTypesExpanded) keeps its cell types too.
export function hideLooseSingleCellRows(nodes) {
  if (!nodes?.length) return nodes || [];
  const visible = [];
  nodes.forEach((node) => {
    if (isCellTypeRow(node)) return;
    const keepCells = isCellTypeGroup(node) || node.cellTypesExpanded === true;
    const children = (node.children || [])
      .filter((child) => keepCells || !isCellTypeRow(child))
      .map((child) =>
        child.children?.length ? { ...child, children: hideLooseSingleCellRows(child.children) } : child
      );
    visible.push({ ...node, children });
  });
  return visible;
}

export function setCellTypeGroupsExpanded(nodes, expanded) {
  if (!nodes?.length) return nodes || [];
  return nodes.map((node) => {
    const children = node.children?.length ? setCellTypeGroupsExpanded(node.children, expanded) : node.children;
    const next = { ...node, children };
    if (!hasCellTypeChild(next)) return next;
    next.cellTypesExpanded = expanded;
    if (isCellTypeGroup(next)) next.isExpanded = expanded;
    return next;
  });
}

export function cellTypeGroupIds(nodes, ids = []) {
  (nodes || []).forEach((node) => {
    if (hasCellTypeChild(node)) ids.push(node.id);
    if (node.children?.length) cellTypeGroupIds(node.children, ids);
  });
  return ids;
}

// Fields to copy onto the parallel term-props map when the checkbox runs.
export function cellDisclosurePatch(node, expanded) {
  if (!hasCellTypeChild(node)) return null;
  const patch = { cellTypesExpanded: expanded };
  if (isCellTypeGroup(node)) patch.isExpanded = expanded;
  return patch;
}
