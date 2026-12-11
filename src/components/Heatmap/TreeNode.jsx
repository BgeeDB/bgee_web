import { useRef } from 'react';
import {
  CELL_TYPE_COLOR,
  cellTypesOpen,
  childRowVisible,
  directCellTypeCount,
  isCellTypeRow,
  showsAnatomyToggle,
} from './singleCellRows';

const TreeNode = ({ node, depth, index, yScale, toggleCollapse, labelFont, branchX }) => {
  const gRef = useRef(null);

  const onToggleClick = (event, term, kind) => {
    event.stopPropagation();
    toggleCollapse(term, kind);
  };

  const y = yScale(node.id);
  if (y == null || Number.isNaN(y)) return null;
  const yPos = y + yScale.bandwidth() / 2;
  const bandwidth = yScale.bandwidth();

  const showAnatomyToggle = showsAnatomyToggle(node);
  const cellCount = directCellTypeCount(node);
  const showCellToggle = cellCount > 0;
  const cellsOpen = showCellToggle && cellTypesOpen(node);
  const isCell = isCellTypeRow(node);

  let cursor = depth * 20;
  const anatomyX = cursor;
  if (showAnatomyToggle) cursor += 24;
  // The cell-type chevron follows the name, so an organ lines up with its anatomical siblings.
  const labelX = cursor + (showAnatomyToggle ? 2 : 10);
  const anatomyRailX = depth * 20 + 5;

  const placedChildren = (node.children || [])
    .map((child) => ({ child, top: yScale(child.id) }))
    .filter((item) => Number.isFinite(item.top));
  const childMid = (top) => top + bandwidth / 2 - 2;
  const anatomyTops = placedChildren.filter((item) => !isCellTypeRow(item.child)).map((item) => item.top);
  const cellTops = placedChildren.filter((item) => isCellTypeRow(item.child)).map((item) => item.top);
  // The cell-type guide leaves the solid branch at its tip, joined by a dot.
  const elbowX1 = (depth - 1) * 20 + 5;
  const elbowX2 = (depth - 1) * 20 + 20;
  const joinsSolidBranch = depth > 0 && cellTops.length > 0;
  const cellRailX = depth > 0 ? elbowX2 : labelX + 6;

  const visibleChildren = (node.children || []).filter((child) => childRowVisible(node, child));
  const anatomyTitle = node.isExpanded ? 'Hide anatomical children' : 'Show anatomical children';
  const cellBranchX = branchX ?? (depth - 1) * 20 + 5;
  const cellDotX = labelX - 6;
  const cellNoun = cellCount === 1 ? 'cell type' : 'cell types';
  const cellTitle = cellsOpen ? `Hide ${cellCount} ${cellNoun}` : `Show ${cellCount} ${cellNoun}`;
  const cellToggle = showCellToggle ? (
    <tspan
      fill={CELL_TYPE_COLOR}
      fontSize="12"
      dx="8"
      style={{ cursor: 'pointer' }}
      onClick={(event) => onToggleClick(event, node, 'cells')}
    >
      <title>{cellTitle}</title>
      {cellsOpen ? '▾ ' : '▸ '}
      {cellCount}
    </tspan>
  ) : null;

  return (
    <g ref={gRef} id={node.id}>
      {isCell ? (
        <g>
          {cellBranchX + 2 < cellDotX ? (
            <line
              x1={cellBranchX}
              y1={yPos - 2}
              x2={cellDotX - 2}
              y2={yPos - 2}
              stroke={CELL_TYPE_COLOR}
              strokeDasharray="2 2"
            />
          ) : null}
          <circle cx={cellDotX} cy={yPos - 2} r={2.2} fill={CELL_TYPE_COLOR} />
        </g>
      ) : depth > 0 ? (
        <line x1={elbowX1} y1={yPos - 2} x2={joinsSolidBranch ? elbowX2 - 2 : elbowX2} y2={yPos - 2} stroke="black" />
      ) : null}

      {showAnatomyToggle ? (
        <text
          x={anatomyX}
          y={yPos}
          fontSize="12"
          onClick={(event) => onToggleClick(event, node, 'anatomy')}
          style={{ cursor: 'pointer' }}
        >
          <title>{anatomyTitle}</title>
          {node.isExpanded ? '[-]' : '[+]'}
        </text>
      ) : null}

      {node.groupedUnderAnatEntity ? (
        <text x={labelX} y={yPos} fontSize="14" fontFamily={labelFont} fill={CELL_TYPE_COLOR}>
          <tspan>{node.cellTypeLabel || node.label}</tspan>
          {cellToggle}
        </text>
      ) : node.cellTypeLabel && node.cellTypeId !== 'GO:0005575' ? (
        <text x={labelX} y={yPos} fontSize="14" fontFamily={labelFont} fill={CELL_TYPE_COLOR}>
          <tspan>{node.cellTypeLabel}</tspan>
          <tspan fontStyle="italic" fill="#7d8b99">
            {' '}
            in{' '}
          </tspan>
          <tspan>{node.anatEntityLabel}</tspan>
          {cellToggle}
        </text>
      ) : (
        <text x={labelX} y={yPos} fontSize="14" fontFamily={labelFont}>
          <tspan>{node.label}</tspan>
          {cellToggle}
        </text>
      )}

      {anatomyTops.length ? (
        <line
          x1={anatomyRailX}
          y1={yPos + 2}
          x2={anatomyRailX}
          y2={childMid(Math.max(...anatomyTops))}
          stroke="black"
        />
      ) : null}
      {cellTops.length ? (
        <g>
          <line
            x1={cellRailX}
            y1={joinsSolidBranch ? yPos - 2 : yPos + 2}
            x2={cellRailX}
            y2={childMid(Math.max(...cellTops))}
            stroke={CELL_TYPE_COLOR}
            strokeDasharray="2 2"
          />
          {joinsSolidBranch ? <circle cx={cellRailX} cy={yPos - 2} r={2.2} fill={CELL_TYPE_COLOR} /> : null}
        </g>
      ) : null}

      {visibleChildren.map((child, childIndex) => (
        <TreeNode
          key={child.id}
          node={child}
          depth={depth + 1}
          index={index + childIndex + 1}
          yScale={yScale}
          toggleCollapse={toggleCollapse}
          labelFont={labelFont}
          branchX={isCellTypeRow(child) ? cellRailX : undefined}
        />
      ))}
    </g>
  );
};

export default TreeNode;
