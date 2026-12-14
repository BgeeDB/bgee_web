import { useEffect, useLayoutEffect, useMemo, useRef, useState, forwardRef } from 'react';
import * as d3 from 'd3-scale';
import { Tree } from './TreeSvg';
import { ColorLegendSvg } from './ColorLegendSvg';
// import { Tooltip } from "../../../Tooltip";
// import styles from "./renderer.module.css";
import fonts from './fonts';
import {
  bestDescendantCellMarks,
  chevronMarkSize,
  cornerMarkSize,
  descendantCellMarkKey,
  descendantHighlightLabel,
  descendantMarkBox,
  descendantScoreDisplayKeys,
  formatExpressionScore,
  MAXIMIZING_CHEVRON_LABEL,
  NEXT_ROW_CHEVRON_LABEL,
  nextRowChevrons,
} from './descendantScore';
import { computeTermAggregates, expressionScoreForSort } from './heatmapAggregates.js';
import { childRowVisible } from './singleCellRows';
import { isOthersBucket } from '../../helpers/othersAnatomicalBucket';
import { speciesAxisModel } from '../../helpers/speciesTree';
import { buildSpeciesAxisLayout, SPECIES_COLUMN_HIGHLIGHT, SpeciesAxisMarks } from './speciesAxis';

function sortBlock(nodes, cmp) {
  return [...nodes].sort(cmp);
}

// Expanded rows that group cell types under an organ keep those cell types in one
// block, after the anatomical siblings, under either ordering.
function keepsCellTypesTogether(nodes) {
  return nodes.some(
    (node) =>
      node.groupedUnderAnatEntity ||
      node.isSyntheticSingleCellGroup ||
      (node.children || []).some((child) => child.groupedUnderAnatEntity)
  );
}

function sortSiblingTerms(children, rowOrdering, scoreMap, aggFn) {
  if (!children?.length) return children;
  // The synthetic "unclassified" bucket has no expression score and stays last in every ordering.
  const pinnedBottom = children.filter((c) => isOthersBucket(c));
  const sortable = children.filter((c) => !isOthersBucket(c));
  const low = sortable.filter((c) => !c.isTopLevelTerm);
  const high = sortable.filter((c) => c.isTopLevelTerm);
  const cmpAlpha = (a, b) => a.label.localeCompare(b.label);
  const cmpExpr = (a, b) => {
    const sa = expressionScoreForSort(a, scoreMap, aggFn);
    const sb = expressionScoreForSort(b, scoreMap, aggFn);
    if (sb !== sa) return sb - sa;
    return a.label.localeCompare(b.label);
  };
  const cmp = rowOrdering === 'expression' ? cmpExpr : cmpAlpha;
  const orderedLow = keepsCellTypesTogether(low)
    ? [
        ...sortBlock(
          low.filter((c) => !c.isSingleCell),
          cmp
        ),
        ...sortBlock(
          low.filter((c) => c.isSingleCell),
          cmp
        ),
      ]
    : sortBlock(low, cmp);
  return [...orderedLow, ...sortBlock(high, cmp), ...pinnedBottom];
}

function reorderAnatomyTree(nodes, rowOrdering, scoreMap, aggFn) {
  if (!nodes?.length) return nodes;
  const withSubtrees = nodes.map((node) => ({
    ...node,
    children: node.children?.length ? reorderAnatomyTree(node.children, rowOrdering, scoreMap, aggFn) : node.children,
  }));
  return sortSiblingTerms(withSubtrees, rowOrdering, scoreMap, aggFn);
}

const DEFAULT_MARGIN = { top: 50, right: 10, bottom: 50, left: 200 };

// Cell frame for a best-descendant score. The legend swatches use the same thicknesses.
const SCORE_CELL_GUTTER = 3;
const SCORE_OUTLINE = 1;
const SCORE_RING = 2;
// Expression-matrix tiles put the term's own score on the ring. A thicker ring
// keeps that score visible and leaves a smaller fill, so the fill reads as a
// score inside the term. The gene graph keeps the thinner ring.
const SCORE_RING_BDS = 6;
const SCORE_HAIRLINE = 1;
const SCORE_CELL_RX = 3;

const scoreFramePad = (ring) => SCORE_OUTLINE + ring + SCORE_HAIRLINE;

// X-axis label geometry constants (must match the <text> elements below)
const X_LABEL_FONT_SIZE = 15;
const X_LABEL_LINE_HEIGHT = 1.2;
// Empirical average glyph width at X_LABEL_FONT_SIZE for sans-serif (Open Sans).
// Slight over-estimate is safer. Scaled with the font when columns shrink.
const X_LABEL_CHAR_WIDTH = 8.5;
// Extra breathing room added on top of the projected label extent.
const X_LABEL_PADDING = 15;
// Bottom labels are anchored this far below the cells (see xLabelsBottom).
const X_LABEL_ANCHOR_OFFSET = 10;
// Minimum gap between the bottom of the heatmap cells and the color legend.
const DEFAULT_BOTTOM_LABEL_GAP = 40;
// The y-label tree is shifted so its origin sits this far from the left edge of the SVG.
const Y_LABEL_LEFT_INSET = 10;
// Air between the rightmost painted y-axis glyph and the heatmap cells.
const Y_LABEL_RIGHT_GAP = 16;
// ColorLegendSvg draws its title and help badge above posY (badge top is at posY - 23).
const COLOR_LEGEND_OVERFLOW_TOP = 25;
// Baseline of the "Not expressed" / "No data" row in ColorLegendSvg (posY + 48).
const COLOR_LEGEND_SWATCH_BASELINE = 48;
// Pixels of air between neighboring label em-boxes once the font has to shrink.
const X_LABEL_NEIGHBOR_GAP = 1;

const labelMetrics = (fontSize) => {
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : X_LABEL_FONT_SIZE;
  return {
    fontSize: size,
    charWidth: (X_LABEL_CHAR_WIDTH * size) / X_LABEL_FONT_SIZE,
  };
};

// Em-box height of a label, in units of fontSize. Multi-line labels are thicker.
const labelBlockEm = (text) => {
  const lines = String(text ?? '').split('\n');
  if (lines.length <= 1) return 1;
  return (lines.length - 1) * X_LABEL_LINE_HEIGHT + 1;
};

const axisLabelTexts = (xTerms) => {
  if (!xTerms?.length) return [];
  return xTerms.flatMap((term) => [
    term?.topLabel ?? term?.label ?? term?.value ?? '',
    term?.bottomLabel ?? term?.label ?? term?.value ?? '',
  ]);
};

const normalizeDeg = (deg) => {
  const wrapped = Number(deg) % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
};

// Upright angle in the same half-turn, so up-right text stays upward and
// down-right text stays downward as the slant steepens.
const verticalForRotation = (rotation) => (normalizeDeg(rotation) < 180 ? 90 : 270);

const labelBlockEmForTerms = (xTerms) =>
  axisLabelTexts(xTerms).reduce((max, text) => Math.max(max, labelBlockEm(text)), 1);

// Largest em size whose box fits between neighboring baselines at this slant.
// Horizontal labels share one line, so the pitch does not limit the font.
const fontSizeForPitchAndRotation = (pitch, rotation, blockEm) => {
  const sinAbs = Math.abs(Math.sin((rotation * Math.PI) / 180));
  if (sinAbs < 1e-3) return X_LABEL_FONT_SIZE;
  const separation = pitch * sinAbs;
  const gap = separation > X_LABEL_NEIGHBOR_GAP * 2 ? X_LABEL_NEIGHBOR_GAP : 0;
  return Math.min(X_LABEL_FONT_SIZE, Math.max(0, (separation - gap) / blockEm));
};

// Top and bottom x-axis label layout.
// Adjacent baselines are `pitch * |sin θ|` apart. A shallow slant makes that
// gap smaller than a 15px em box, which is why a packed gene set was drawing
// tiny type. Tip the labels toward upright, only as far as needed for the
// design size to fit. At the narrowest columns they stand vertical and the
// font is limited by the column pitch itself.
const xLabelLayoutForPitch = (pitch, preferredRotation, xTerms) => {
  const preferred = Number(preferredRotation);
  if (!(pitch > 0) || !Number.isFinite(pitch) || !Number.isFinite(preferred)) {
    return { rotation: Number.isFinite(preferred) ? preferred : 0, fontSize: X_LABEL_FONT_SIZE };
  }
  const preferredSin = Math.abs(Math.sin((preferred * Math.PI) / 180));
  if (preferredSin < 1e-3) {
    return { rotation: preferred, fontSize: X_LABEL_FONT_SIZE };
  }
  const blockEm = labelBlockEmForTerms(xTerms);
  if (fontSizeForPitchAndRotation(pitch, preferred, blockEm) >= X_LABEL_FONT_SIZE - 0.05) {
    return { rotation: preferred, fontSize: X_LABEL_FONT_SIZE };
  }
  const neededSin = Math.min(1, (X_LABEL_FONT_SIZE * blockEm + X_LABEL_NEIGHBOR_GAP) / pitch);
  const from = normalizeDeg(preferred);
  const vertical = verticalForRotation(from);
  if (neededSin >= 1 - 1e-6) {
    return { rotation: vertical, fontSize: fontSizeForPitchAndRotation(pitch, vertical, blockEm) };
  }
  let delta = vertical - from;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 16; i += 1) {
    const mid = (lo + hi) / 2;
    const sinAbs = Math.abs(Math.sin(((from + mid * delta) * Math.PI) / 180));
    if (sinAbs >= neededSin) hi = mid;
    else lo = mid;
  }
  const rotation = from + hi * delta;
  return { rotation, fontSize: fontSizeForPitchAndRotation(pitch, rotation, blockEm) };
};

// Estimate how far a bottom x-axis label hangs below its anchor when rotated.
// Bottom labels use textAnchor="end" and dominantBaseline="middle", so the
// string extends to the left of the anchor before rotation.
const estimateLabelExtentBelowAnchor = (text, rotationDeg, metrics) => {
  if (!text) return 0;
  const lines = text.split('\n');
  const rotRad = (rotationDeg * Math.PI) / 180;
  const sin = Math.sin(rotRad);
  const cos = Math.cos(rotRad);
  const maxLineLength = Math.max(...lines.map((line) => line.length));
  const textWidth = maxLineLength * metrics.charWidth;
  const lineHeight = metrics.fontSize * X_LABEL_LINE_HEIGHT;
  const yMin = -metrics.fontSize / 2;
  const yMax = (lines.length - 1) * lineHeight + metrics.fontSize / 2;
  const corners = [
    [-textWidth, yMin],
    [0, yMin],
    [-textWidth, yMax],
    [0, yMax],
  ];
  const maxY = Math.max(...corners.map(([x, y]) => x * sin + y * cos));
  return Math.max(0, maxY);
};

// Full axis-aligned height of a label. Used for the top margin, where labels
// grow upward and clipping the top of the SVG is the failure mode.
const estimateLabelVerticalExtent = (text, rotationDeg, metrics) => {
  if (!text) return 0;
  const lines = text.split('\n');
  const rotRad = (rotationDeg * Math.PI) / 180;
  const sinAbs = Math.abs(Math.sin(rotRad));
  const cosAbs = Math.abs(Math.cos(rotRad));
  const maxLineLength = Math.max(...lines.map((line) => line.length));
  const textWidth = maxLineLength * metrics.charWidth;
  const lineHeight = metrics.fontSize * X_LABEL_LINE_HEIGHT;
  const textHeight = lines.length === 1 ? metrics.fontSize : (lines.length - 1) * lineHeight + metrics.fontSize;
  return sinAbs * textWidth + cosAbs * textHeight;
};

// Local axis-aligned box of a label before rotation.
// dominantBaseline="middle"; textAnchor selects where the anchor sits on that box.
const labelLocalBox = (text, textAnchor, metrics) => {
  const lines = String(text).split('\n');
  const maxLineLength = Math.max(...lines.map((line) => line.length));
  const textWidth = maxLineLength * metrics.charWidth;
  const lineHeight = metrics.fontSize * X_LABEL_LINE_HEIGHT;
  const yMin = -metrics.fontSize / 2;
  const yMax = (lines.length - 1) * lineHeight + metrics.fontSize / 2;
  const xMin = textAnchor === 'end' ? -textWidth : textAnchor === 'middle' ? -textWidth / 2 : 0;
  const xMax = textAnchor === 'end' ? 0 : textAnchor === 'middle' ? textWidth / 2 : textWidth;
  return { xMin, xMax, yMin, yMax };
};

// How far a label extends to the right of its anchor after SVG rotate(θ).
// The SVG rotation matrix is [cos -sin; sin cos], so x' = x cos θ - y sin θ.
// Top labels use textAnchor "start" when rotated (the string runs up and to the right
// at the default 325°) and "middle" when horizontal.
const estimateLabelExtentRightOfAnchor = (text, rotationDeg, textAnchor, metrics) => {
  if (!text) return 0;
  const rotRad = (rotationDeg * Math.PI) / 180;
  const sin = Math.sin(rotRad);
  const cos = Math.cos(rotRad);
  const { xMin, xMax, yMin, yMax } = labelLocalBox(text, textAnchor, metrics);
  const corners = [
    [xMin, yMin],
    [xMax, yMin],
    [xMin, yMax],
    [xMax, yMax],
  ];
  const maxX = Math.max(...corners.map(([x, y]) => x * cos - y * sin));
  return Math.max(0, maxX);
};

// Distance by which slanted top labels pass the right edge of the cells.
// Each label is anchored at the center of its column, so a long label on an
// earlier column can stick out further than a short one on the last column.
const estimateTopLabelRightOverflow = (xTerms, xScale, rotationDeg, plotRight, metrics) => {
  const textAnchor = rotationDeg === 0 ? 'middle' : 'start';
  let maxRight = 0;
  xTerms.forEach((term) => {
    const x = xScale(term.value ?? term.label);
    if (x === undefined) return;
    const xCoord = x + xScale.bandwidth() / 2;
    const label = term.topLabel ?? term.label ?? term.value ?? '';
    maxRight = Math.max(maxRight, xCoord + estimateLabelExtentRightOfAnchor(label, rotationDeg, textAnchor, metrics));
  });
  return Math.max(0, maxRight - plotRight);
};

// Same quantity from the painted glyphs, in the label group's coordinate system
// (x = 0 at the left edge of the cells). Returns null when the glyphs cannot be
// measured yet (font not applied, jsdom, detached SVG).
const measureTopLabelRightOverflow = (labelGroup, plotRight) => {
  const svg = labelGroup.ownerSVGElement;
  if (!svg) return null;
  const groupCtm = labelGroup.getScreenCTM();
  if (!groupCtm) return null;
  let toGroup;
  try {
    toGroup = groupCtm.inverse();
  } catch {
    return null;
  }
  let maxX = 0;
  let sawGlyphs = false;
  for (const node of labelGroup.querySelectorAll('text')) {
    let box;
    try {
      box = node.getBBox();
    } catch {
      continue;
    }
    if (!(box.width > 0)) continue;
    const nodeCtm = node.getScreenCTM();
    if (!nodeCtm) continue;
    sawGlyphs = true;
    const matrix = toGroup.multiply(nodeCtm);
    const corners = [
      [box.x, box.y],
      [box.x + box.width, box.y],
      [box.x, box.y + box.height],
      [box.x + box.width, box.y + box.height],
    ];
    for (const [x, y] of corners) {
      const pt = svg.createSVGPoint();
      pt.x = x;
      pt.y = y;
      const p = pt.matrixTransform(matrix);
      if (Number.isFinite(p.x)) maxX = Math.max(maxX, p.x);
    }
  }
  if (!sawGlyphs) return null;
  return Math.max(0, maxX - plotRight);
};

// Height of each species name above its anchor, in the label group's coordinates.
// The anchor is the text origin: with text-anchor start and rotate(-90) the glyphs
// grow upward, so the extent is the distance from that origin to the top of the ink.
const measureSpeciesLeafExtents = (labelGroup) => {
  const svg = labelGroup.ownerSVGElement;
  if (!svg) return null;
  const groupCtm = labelGroup.getScreenCTM();
  if (!groupCtm) return null;
  let toGroup;
  try {
    toGroup = groupCtm.inverse();
  } catch {
    return null;
  }
  const extents = {};
  let sawGlyphs = false;
  for (const group of labelGroup.querySelectorAll('[data-testid^="species-taxon-species-leaf-"]')) {
    const text = group.querySelector('text');
    if (!text) continue;
    const key = (group.getAttribute('data-testid') || '').slice('species-taxon-'.length);
    if (!key) continue;
    let box;
    try {
      box = text.getBBox();
    } catch {
      continue;
    }
    if (!(box.width > 0)) continue;
    const nodeCtm = text.getScreenCTM();
    if (!nodeCtm) continue;
    const matrix = toGroup.multiply(nodeCtm);
    const point = (x, y) => {
      const pt = svg.createSVGPoint();
      pt.x = x;
      pt.y = y;
      return pt.matrixTransform(matrix);
    };
    const anchor = point(0, 0);
    let minY = Infinity;
    for (const [x, y] of [
      [box.x, box.y],
      [box.x + box.width, box.y],
      [box.x, box.y + box.height],
      [box.x + box.width, box.y + box.height],
    ]) {
      const painted = point(x, y);
      if (Number.isFinite(painted.y)) minY = Math.min(minY, painted.y);
    }
    const extent = anchor.y - minY;
    if (!(extent > 0)) continue;
    sawGlyphs = true;
    extents[key] = {
      fontSize: Number.parseFloat(text.getAttribute('font-size') || ''),
      label: group.getAttribute('aria-label') || '',
      extent,
    };
  }
  return sawGlyphs ? extents : null;
};

const speciesLeafExtentsMatch = (left, right) => {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    const a = left[key];
    const b = right[key];
    if (!a || !b || a.label !== b.label) return false;
    if (Math.abs(a.fontSize - b.fontSize) > 0.1 || Math.abs(a.extent - b.extent) > 0.5) return false;
  }
  return true;
};

// Extra pixels reserved beside each column when turning a cell size into plot width.
const COLUMN_GAP = 4;
// Keep the fitted drawing a hair inside the viewport so a scrollbar does not appear.
const FIT_SLACK = 4;

const contentWidthForCellSize = ({ cellSize, domain, xTerms, xLabelRotation, marginLeft, marginRight }) => {
  const requiredXWidth = domain.length * (cellSize + COLUMN_GAP);
  const xScale = d3.scaleBand().range([0, requiredXWidth]).domain(domain).padding(0.01);
  const layout = xLabelLayoutForPitch(xScale.step(), xLabelRotation, xTerms);
  const metrics = labelMetrics(layout.fontSize);
  const overflow = estimateTopLabelRightOverflow(xTerms, xScale, layout.rotation, requiredXWidth, metrics);
  const right = Math.max(marginRight, overflow + X_LABEL_PADDING);
  return (Number(marginLeft) || 0) + requiredXWidth + right;
};

// Preferred cell size when the drawing fits. Otherwise the largest size that fits
// in the viewport, and never smaller than the minimum.
const fitCellWidth = ({ preferred, minimum, availableWidth, ...rest }) => {
  if (!(availableWidth > 0) || !rest.domain?.length) return preferred;
  const budget = availableWidth - FIT_SLACK;
  const widthAt = (cellSize) => contentWidthForCellSize({ cellSize, ...rest });
  if (widthAt(preferred) <= budget) return preferred;
  if (widthAt(minimum) > budget) return minimum;
  let lo = minimum;
  let hi = preferred;
  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) / 2;
    if (widthAt(mid) <= budget) lo = mid;
    else hi = mid;
  }
  return lo;
};

const renderSvgTextLines = (text, keyPrefix) => {
  const lines = text.split('\n');
  if (lines.length === 1) {
    return text;
  }

  return lines.map((line, lineIdx) => (
    <tspan key={`${keyPrefix}-line-${lineIdx}`} x={0} dy={lineIdx === 0 ? 0 : `${X_LABEL_LINE_HEIGHT}em`}>
      {line}
    </tspan>
  ));
};

function ScoreFrame({ x, y, width, height, rx, ringColor, fill, hairline, ring = SCORE_RING }) {
  const colorX = x + SCORE_OUTLINE;
  const colorY = y + SCORE_OUTLINE;
  const colorW = width - SCORE_OUTLINE * 2;
  const colorH = height - SCORE_OUTLINE * 2;
  const hairX = colorX + ring;
  const hairY = colorY + ring;
  const hairW = colorW - ring * 2;
  const hairH = colorH - ring * 2;
  const fillX = hairX + SCORE_HAIRLINE;
  const fillY = hairY + SCORE_HAIRLINE;
  const pad = scoreFramePad(ring);
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={rx} fill="#000000" />
      <rect
        x={colorX}
        y={colorY}
        width={colorW}
        height={colorH}
        rx={Math.max(rx - SCORE_OUTLINE, 0)}
        fill={ringColor}
      />
      <rect
        x={hairX}
        y={hairY}
        width={hairW}
        height={hairH}
        rx={Math.max(rx - SCORE_OUTLINE - ring, 0)}
        fill={hairline}
      />
      <rect
        x={fillX}
        y={fillY}
        width={width - pad * 2}
        height={height - pad * 2}
        rx={Math.max(rx - pad, 0)}
        fill={fill}
      />
    </g>
  );
}

function NextRowChevron({ x, y, width, height, hairline }) {
  const size = chevronMarkSize(width, height);
  if (!size) return null;
  const cx = x + width / 2;
  const half = size * 0.5;
  const bottom = y + height - 1;
  const top = bottom - size * 0.62;
  const d = `M ${cx - half} ${top} L ${cx} ${bottom} L ${cx + half} ${top}`;
  return (
    <g pointerEvents="none">
      <path d={d} fill="none" stroke={hairline} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke="#111111" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

// The term that holds the best score. A light outline keeps the asterisk readable
// on both the bright and the dark end of the color scale.
function BestScoreStar({ x, y, width, height, hairline }) {
  const fontSize = Math.min(12, width * 0.46, height * 0.55);
  if (fontSize < 7) return null;
  return (
    <text
      x={x + width / 2}
      y={y + height / 2}
      textAnchor="middle"
      dominantBaseline="central"
      dy="0.2em"
      fontSize={fontSize}
      fontWeight="700"
      fill="#111111"
      stroke={hairline}
      strokeWidth={Math.max(1.25, fontSize * 0.12)}
      paintOrder="stroke fill"
      strokeLinejoin="round"
      pointerEvents="none"
      style={{ fontFamily: 'Open Sans, sans-serif' }}
    >
      *
    </text>
  );
}

function CornerMark({ x, y, width, height, kind, hairline }) {
  const size = cornerMarkSize(width, height);
  if (!size) return null;
  const right = x + width - 1.5;
  const top = y + 1.5;
  const points = `${right - size},${top} ${right},${top} ${right},${top + size}`;
  if (kind === 'self') {
    return (
      <polygon
        points={points}
        fill="#000000"
        stroke={hairline}
        strokeWidth={1}
        strokeLinejoin="round"
        pointerEvents="none"
      />
    );
  }
  return (
    <polygon
      points={points}
      fill={hairline}
      stroke="#000000"
      strokeWidth={1}
      strokeLinejoin="round"
      pointerEvents="none"
    />
  );
}

const ANNOTATION_SWATCH_W = 36;
const ANNOTATION_SWATCH_H = 24;
// The bolder expression-matrix ring needs a taller sample or the legend triangle no longer fits.
const ANNOTATION_SWATCH_H_BDS = 32;
const ANNOTATION_LINE = 15;
const ANNOTATION_ROW_GAP = 6;

const descendantAnnotationRows = (variant, showPath = true) => {
  const rows =
    variant === 'bds'
      ? [
          { kind: 'scale', lines: ['Fill: best descendant score', 'Border: score of this term'] },
          { kind: 'chevron', lines: ['Down chevron: open this row for the best score'] },
          { kind: 'chevron-up', lines: ['Star: this term holds the best score'] },
        ]
      : [
          { kind: 'border', lines: ['Border: best descendant expression score'] },
          { kind: 'self', lines: ["Filled triangle: this tile is the parent's best"] },
          { kind: 'branch', lines: ['Open triangle: the best score is further down'] },
        ];
  return showPath
    ? rows
    : rows.filter(
        (row) => row.kind !== 'self' && row.kind !== 'branch' && row.kind !== 'chevron' && row.kind !== 'chevron-up'
      );
};

const annotationSwatchHeight = (variant) => (variant === 'bds' ? ANNOTATION_SWATCH_H_BDS : ANNOTATION_SWATCH_H);

const descendantAnnotationKeyHeight = (variant, showPath = true) => {
  const rows = descendantAnnotationRows(variant, showPath);
  const swatchH = annotationSwatchHeight(variant);
  const blocks = rows.reduce((sum, row) => sum + Math.max(swatchH, row.lines.length * ANNOTATION_LINE), 0);
  return blocks + ANNOTATION_ROW_GAP * Math.max(rows.length - 1, 0);
};

function DescendantAnnotationKey({ x, y, ringColor, fill, hairline, variant = 'border', showPath = true }) {
  const rows = descendantAnnotationRows(variant, showPath);
  const swatchH = annotationSwatchHeight(variant);
  const placed = [];
  let cursor = y;
  rows.forEach((row) => {
    const blockH = Math.max(swatchH, row.lines.length * ANNOTATION_LINE);
    placed.push({ ...row, y: cursor, blockH });
    cursor += blockH + ANNOTATION_ROW_GAP;
  });
  return (
    <g id="descendantAnnotationLegend" fontFamily="Open Sans, sans-serif">
      {placed.map((row) => {
        const ring = variant === 'bds' ? SCORE_RING_BDS : SCORE_RING;
        // The term that holds the best score is usually a leaf, so its tile is one
        // color. The other samples keep the score frame, where fill and border differ.
        const singleColor = row.kind === 'chevron-up';
        const inset = singleColor ? 0 : scoreFramePad(ring);
        const swatchY = row.y + (row.blockH - swatchH) / 2;
        const markBox = {
          x: x + inset,
          y: swatchY + inset,
          width: ANNOTATION_SWATCH_W - inset * 2,
          height: swatchH - inset * 2,
        };
        return (
          <g key={row.kind}>
            {singleColor ? (
              <rect x={x} y={swatchY} width={ANNOTATION_SWATCH_W} height={swatchH} rx={SCORE_CELL_RX} fill={fill} />
            ) : (
              <ScoreFrame
                x={x}
                y={swatchY}
                width={ANNOTATION_SWATCH_W}
                height={swatchH}
                rx={SCORE_CELL_RX}
                ringColor={ringColor}
                fill={fill}
                hairline={hairline}
                ring={ring}
              />
            )}
            {row.kind === 'self' || row.kind === 'branch' ? (
              <CornerMark {...markBox} kind={row.kind} hairline={hairline} />
            ) : null}
            {row.kind === 'chevron' ? <NextRowChevron {...markBox} hairline={hairline} /> : null}
            {row.kind === 'chevron-up' ? <BestScoreStar {...markBox} hairline={hairline} /> : null}
            <text x={x + ANNOTATION_SWATCH_W + 8} y={row.y + row.blockH / 2} dominantBaseline="middle" fontSize={12}>
              {row.lines.map((line, lineIndex) => (
                <tspan
                  key={line}
                  x={x + ANNOTATION_SWATCH_W + 8}
                  dy={lineIndex === 0 ? -((row.lines.length - 1) * ANNOTATION_LINE) / 2 : ANNOTATION_LINE}
                >
                  {line}
                </tspan>
              ))}
            </text>
            <title>{row.lines.join('. ')}</title>
          </g>
        );
      })}
    </g>
  );
}

export const Renderer = forwardRef(
  (
    {
      width,
      height,
      data,
      xTerms,
      drilldown,
      hoveredCell,
      setHoveredCell,
      setClickedCell,
      onToggleExpandCollapse,
      colorScale,
      backgroundColor,
      marginLeft,
      onYLabelWidth,
      xLabelRotation,
      showLegend,
      showMissingData,
      showDescMax,
      showDescendantPath = true,
      colorLegendWidth,
      colorLegendHeight,
      maxCellWidth,
      minCellWidth = 10,
      availableWidth = 0,
      minCellHeight = 10,
      rowOrdering = 'alphabetical',
      rowAggFn = 'sum',
      defaultCellHeight = 15,
      setGraphWidth,
      setGraphHeight,
      scaleSvg = false,
      rendererMargins,
      speciesTree = null,
      speciesAxis = 'flat',
    },
    ref
  ) => {
    // Use provided margins or fall back to default
    const MARGIN = rendererMargins || DEFAULT_MARGIN;
    // The bounds (=area inside the axis) is calculated by substracting the margins
    const boundsWidth = width - MARGIN.right - marginLeft;

    // show only selected and top-level data points
    // const dataShow = data.filter((d) => (
    //   d.ylvl === 0 || (drilldown && drilldown.expanded.has(d.y))
    // ));
    const dataShow = data;

    // TODO: debug - why is "isPopulated" property not passed on correctly from Heatmap??
    // DEBUG: remove console log in prod
    // console.log(`[Renderer] drilldown:\n${JSON.stringify(drilldown)}`);
    // console.log(`[Renderer] termProps:\n${JSON.stringify(termProps)}`);

    const termScoreById = useMemo(() => computeTermAggregates(data, rowAggFn), [data, rowAggFn]);

    const anatomyOrdered = useMemo(() => {
      if (!drilldown?.length) return drilldown;
      const clone = JSON.parse(JSON.stringify(drilldown));
      return reorderAnatomyTree(clone, rowOrdering, termScoreById, rowAggFn);
    }, [drilldown, rowOrdering, termScoreById, rowAggFn]);

    const drilldownOrdered = anatomyOrdered;

    const visibleRowIds = useMemo(() => {
      const ids = new Set();
      const walk = (nodes, parent) => {
        (nodes || []).forEach((node) => {
          if (parent && !childRowVisible(parent, node)) return;
          if (node?.id == null) return;
          ids.add(String(node.id));
          if (node.children?.length) walk(node.children, node);
        });
      };
      walk(drilldownOrdered, null);
      return ids;
    }, [drilldownOrdered]);

    const descendantScoreKeys = useMemo(
      () => (showDescMax === 'bds' ? descendantScoreDisplayKeys(anatomyOrdered, data) : null),
      [showDescMax, anatomyOrdered, data]
    );

    // reorder y-axis terms according to hierarchy
    function orderLabelsHierarchically(objectList) {
      const orderedLabels = [];

      function traverse(children, depth, parent, embedLvls) {
        if (!children || !Array.isArray(children)) return;

        // Push the labels at the current depth
        children.forEach((child, idx, arr) => {
          const visible = parent == null || childRowVisible(parent, child);
          if (visible && (child.isPopulated || showMissingData)) {
            const newLabel = {
              id: child.id,
              label: child.label,
              depth,
              isTopLevelTerm: child.isTopLevelTerm,
              isPopulated: child.isPopulated,
              isExpanded: child.isExpanded,
              isLastChild: idx === arr.length - 1,
              embeddedInLvls: idx === arr.length - 1 ? [...embedLvls.filter((x) => x !== depth)] : [...embedLvls],
            };
            orderedLabels.push(newLabel);
            traverse(child.children, depth + 1, child, [...newLabel.embeddedInLvls, depth + 1]);
          } else {
            // DEBUG: remove console log in prod
            // console.log(`[Renderer] not visible:\n${JSON.stringify(child)}`);
          }
        });
      }

      // Start traversal from the root
      traverse(objectList, 0, null, []);

      return orderedLabels;
    }

    const yTermsOrdered = orderLabelsHierarchically(drilldownOrdered);
    // console.log(`[Renderer] yTerms:\n${JSON.stringify(yTerms)}`);
    // console.log(`[Renderer] yTermsOrdered:\n${JSON.stringify(yTermsOrdered)}`);
    // TODO: filter out missing data?
    const yTermsOrderedCopy = JSON.parse(JSON.stringify(yTermsOrdered));
    const yLblOrdered = yTermsOrderedCopy;

    // Use xTerms.value for scale domain (unique key per column), xTerms.label for display
    const allXGroups = useMemo(() => xTerms.map((d) => d.value ?? d.label ?? 'Unknown'), [xTerms]);
    // const allYGroups = useMemo(() => [...new Set(yLblOrdered.map((d) => d.label))], [yLblOrdered]);
    const allYGroups = useMemo(() => [...new Set(yLblOrdered.map((d) => d.id))], [yLblOrdered]);

    // Cell width from settings is the preferred size. Shrink it, down to minCellWidth,
    // when that is what lets every column fit in the visible area.
    const preferredCellWidth = Math.max(Number(maxCellWidth) || 0, minCellWidth);
    const xCellWidth = fitCellWidth({
      preferred: preferredCellWidth,
      minimum: minCellWidth,
      availableWidth,
      domain: allXGroups,
      xTerms,
      xLabelRotation,
      marginLeft,
      marginRight: MARGIN.right,
    });
    const requiredXWidth = allXGroups.length * (xCellWidth + COLUMN_GAP);
    const xScale = useMemo(
      () => d3.scaleBand().range([0, requiredXWidth]).domain(allXGroups).padding(0.01),
      [requiredXWidth, allXGroups]
    );

    // Column centers are one band step apart. A shallow slant cannot hold 15px
    // type once that pitch gets small, so the labels tip toward upright and
    // keep as much of the design size as the column gap allows.
    const xLabelLayout = xLabelLayoutForPitch(xScale.step(), xLabelRotation, xTerms);
    const xLabelFontSize = xLabelLayout.fontSize;
    const xLabelRotationEffective = xLabelLayout.rotation;
    const xLabelMetrics = useMemo(() => labelMetrics(xLabelFontSize), [xLabelFontSize]);

    // Determine how much vertical space the rotated x-axis labels need so that
    // top labels are not clipped and bottom labels don't overlap the legend.
    const { topLabelSpace, bottomLabelSpace } = useMemo(() => {
      let maxTopText = '';
      let maxBottomText = '';
      xTerms.forEach((t) => {
        const top = t?.topLabel ?? t?.label ?? t?.value ?? '';
        const bottom = t?.bottomLabel ?? t?.label ?? t?.value ?? '';
        if (
          estimateLabelVerticalExtent(top, xLabelRotationEffective, xLabelMetrics) >
          estimateLabelVerticalExtent(maxTopText, xLabelRotationEffective, xLabelMetrics)
        ) {
          maxTopText = top;
        }
        if (
          estimateLabelExtentBelowAnchor(bottom, xLabelRotationEffective, xLabelMetrics) >
          estimateLabelExtentBelowAnchor(maxBottomText, xLabelRotationEffective, xLabelMetrics)
        ) {
          maxBottomText = bottom;
        }
      });
      return {
        topLabelSpace:
          estimateLabelVerticalExtent(maxTopText, xLabelRotationEffective, xLabelMetrics) + X_LABEL_PADDING,
        // Hang below the anchor, then leave room for the legend title drawn above posY.
        bottomLabelSpace:
          X_LABEL_ANCHOR_OFFSET +
          estimateLabelExtentBelowAnchor(maxBottomText, xLabelRotationEffective, xLabelMetrics) +
          COLOR_LEGEND_OVERFLOW_TOP +
          X_LABEL_PADDING,
      };
    }, [xTerms, xLabelRotationEffective, xLabelMetrics]);

    const [speciesLeafExtents, setSpeciesLeafExtents] = useState(null);
    const speciesAxisLayout = useMemo(() => {
      if (speciesAxis !== 'tree' || !speciesTree) return null;
      const speciesIds = xTerms.map((term) => (term?.speciesId == null ? '' : String(term.speciesId)));
      const model = speciesAxisModel(speciesIds, speciesTree);
      if (!model) return null;
      return buildSpeciesAxisLayout({
        model,
        domain: allXGroups,
        xScale,
        plotRight: requiredXWidth,
        leafPadding: X_LABEL_PADDING,
        leafExtents: speciesLeafExtents?.extents,
        helpers: {
          verticalExtent: estimateLabelVerticalExtent,
          rightExtent: estimateLabelExtentRightOfAnchor,
          labelMetrics,
        },
      });
    }, [speciesAxis, speciesTree, xTerms, allXGroups, xScale, requiredXWidth, speciesLeafExtents]);

    const resolvedTopLabelSpace = speciesAxisLayout?.topSpace ?? topLabelSpace;
    const effectiveMarginTop = Math.max(MARGIN.top, resolvedTopLabelSpace);
    const bottomLabelGap = Math.max(DEFAULT_BOTTOM_LABEL_GAP, bottomLabelSpace);

    // Slanted top labels are anchored at the column center and run up-right, so the
    // right margin has to cover whatever sticks past the cells. The character-width
    // estimate sizes the first frame; the layout effect replaces it with the painted
    // glyph extent so wide letters are not clipped and narrow ones do not leave a gap.
    const topLabelMeasureKey = speciesAxisLayout
      ? `tree|${speciesAxisLayout.topSpace}|${requiredXWidth}|${speciesAxisLayout.leaves
          .map((leaf) => `${leaf.key}\u0000${leaf.label}`)
          .join(
            '\u0001'
          )}|${speciesAxisLayout.brackets.map((bracket) => `${bracket.key}\u0000${bracket.label}`).join('\u0001')}`
      : `${xLabelFontSize}|${xLabelRotationEffective}|${requiredXWidth}|${xTerms
          .map((term) => `${term.value ?? ''}\u0000${term.topLabel ?? term.label ?? ''}`)
          .join('\u0001')}`;
    const estimatedTopLabelRightOverflow = useMemo(() => {
      if (speciesAxisLayout) return speciesAxisLayout.rightOverflow;
      return estimateTopLabelRightOverflow(xTerms, xScale, xLabelRotationEffective, requiredXWidth, xLabelMetrics);
    }, [speciesAxisLayout, xTerms, xScale, xLabelRotationEffective, requiredXWidth, xLabelMetrics]);
    const [measuredTopLabelRightOverflow, setMeasuredTopLabelRightOverflow] = useState(null);
    const [selectedTaxonKey, setSelectedTaxonKey] = useState(null);
    const toggleTaxonHighlight = (key) => {
      setSelectedTaxonKey((current) => (current === key ? null : key));
    };
    useEffect(() => {
      if (!selectedTaxonKey) return;
      const marks = [...(speciesAxisLayout?.brackets ?? []), ...(speciesAxisLayout?.leaves ?? [])];
      if (!marks.some((mark) => mark.key === selectedTaxonKey)) setSelectedTaxonKey(null);
    }, [speciesAxisLayout, selectedTaxonKey]);
    const topLabelsRef = useRef(null);
    const yLabelsRef = useRef(null);
    const speciesLeafMeasureKey = speciesAxisLayout
      ? speciesAxisLayout.leaves.map((leaf) => `${leaf.key}:${leaf.fontSize}:${leaf.label}`).join('|')
      : '';

    useLayoutEffect(() => {
      if (!speciesLeafMeasureKey) return undefined;
      const labelGroup = topLabelsRef.current;
      if (!labelGroup) return undefined;
      let cancelled = false;
      const measure = () => {
        if (cancelled) return;
        const extents = measureSpeciesLeafExtents(labelGroup);
        if (!extents) return;
        setSpeciesLeafExtents((prev) => {
          if (prev && prev.key === speciesLeafMeasureKey && speciesLeafExtentsMatch(prev.extents, extents)) return prev;
          return { key: speciesLeafMeasureKey, extents };
        });
      };
      measure();
      const fontsReady = typeof document !== 'undefined' ? document.fonts?.ready : undefined;
      fontsReady?.then(() => measure());
      return () => {
        cancelled = true;
      };
    }, [speciesLeafMeasureKey]);
    const hasMeasuredTopLabelOverflow =
      measuredTopLabelRightOverflow &&
      measuredTopLabelRightOverflow.key === topLabelMeasureKey &&
      measuredTopLabelRightOverflow.overflow != null;
    const topLabelRightOverflow = hasMeasuredTopLabelOverflow
      ? measuredTopLabelRightOverflow.overflow
      : estimatedTopLabelRightOverflow;
    const effectiveMarginRight = Math.max(MARGIN.right, topLabelRightOverflow + X_LABEL_PADDING);
    // Cells plus the right margin. This is the width the download serializes.
    const contentWidth = marginLeft + requiredXWidth + effectiveMarginRight;
    // Before glyphs are measured, keep at least the width the parent asked for so an
    // empty first render does not collapse the figure. Once measured, the glyph extent
    // wins — including when it is a little smaller than the character-width estimate.
    const svgWidth = hasMeasuredTopLabelOverflow ? contentWidth : Math.max(width, contentWidth);

    useLayoutEffect(() => {
      const labelGroup = topLabelsRef.current;
      if (!labelGroup) return undefined;
      let cancelled = false;
      const measure = () => {
        if (cancelled) return;
        const overflow = measureTopLabelRightOverflow(labelGroup, requiredXWidth);
        setMeasuredTopLabelRightOverflow((prev) => {
          if (
            prev &&
            prev.key === topLabelMeasureKey &&
            overflow != null &&
            prev.overflow != null &&
            Math.abs(prev.overflow - overflow) < 0.5
          ) {
            return prev;
          }
          if (prev && prev.key === topLabelMeasureKey && overflow == null && prev.overflow == null) return prev;
          return { key: topLabelMeasureKey, overflow };
        });
      };
      measure();
      const fontsReady = typeof document !== 'undefined' ? document.fonts?.ready : undefined;
      fontsReady?.then(() => measure());
      return () => {
        cancelled = true;
      };
    }, [topLabelMeasureKey, requiredXWidth]);

    // Character counts miss the real Open Sans widths and any label text the tree
    // draws differently from `label`. The group bbox is the painted extent.
    useLayoutEffect(() => {
      const labelGroup = yLabelsRef.current;
      if (!labelGroup || !onYLabelWidth) return undefined;
      let cancelled = false;
      const measure = () => {
        if (cancelled) return;
        let box;
        try {
          box = labelGroup.getBBox();
        } catch {
          return;
        }
        if (!(box.width > 0)) return;
        onYLabelWidth(Y_LABEL_LEFT_INSET + box.x + box.width + Y_LABEL_RIGHT_GAP);
      };
      measure();
      const fontsReady = typeof document !== 'undefined' ? document.fonts?.ready : undefined;
      fontsReady?.then(() => measure());
      return () => {
        cancelled = true;
      };
    }, [drilldownOrdered, onYLabelWidth]);

    // Keep the parent width in sync so tooltips and later renders use the same size.
    useEffect(() => {
      if (setGraphWidth && Math.abs(svgWidth - width) > 0.5) {
        setGraphWidth(svgWidth);
      }
    }, [svgWidth, width, setGraphWidth]);

    // Size rows from the desired cell height during this render. `height` is the
    // caller's requested size with the legend already removed; 0 means the rows
    // alone decide. A larger request stretches the band. A smaller one does not
    // collapse rows to minCellHeight (that fallback painted short cells until hover).
    const desiredCellBand = allYGroups.length * defaultCellHeight;
    const requestedCellBand = height - effectiveMarginTop - bottomLabelGap - MARGIN.bottom;
    const cellBandHeight = Math.max(desiredCellBand, requestedCellBand, 0);
    // The annotation key sits under the color scale.
    const annotationVariant = showDescMax === 'bds' ? 'bds' : 'border';
    const annotationKeyHeight =
      showLegend && (showDescMax === 'border' || showDescMax === 'bds')
        ? descendantAnnotationKeyHeight(annotationVariant, showDescendantPath) + 12
        : 0;
    const svgHeight =
      effectiveMarginTop + cellBandHeight + bottomLabelGap + MARGIN.bottom + colorLegendHeight + annotationKeyHeight;

    const yScale = useMemo(
      () => d3.scaleBand().range([0, cellBandHeight]).domain(allYGroups).padding(0.01),
      [cellBandHeight, allYGroups]
    );

    // Keep parent state aligned before paint so the tooltip uses the same height.
    useLayoutEffect(() => {
      if (!setGraphHeight) return;
      setGraphHeight((current) => (Number(current) === svgHeight ? current : svgHeight));
    }, [svgHeight, setGraphHeight]);

    const descendantMarks = useMemo(() => {
      if (!showDescendantPath) return new Map();
      if (showDescMax === 'bds') return nextRowChevrons(anatomyOrdered, data, visibleRowIds);
      if (showDescMax === 'border') return bestDescendantCellMarks(drilldownOrdered, data);
      return new Map();
    }, [showDescendantPath, showDescMax, anatomyOrdered, drilldownOrdered, data, visibleRowIds]);

    // Build the rectangles
    const allShapes = dataShow.map((d, i) => {
      const x = xScale(d.x);
      const y = yScale(d.y);
      const cellWidth = Math.max(xScale.bandwidth() - 4, minCellWidth);
      const cellHeight = Math.max(yScale.bandwidth() - 4, minCellHeight);

      if (d.value === null || !x || !y) {
        return null;
      }
      const idx = i;
      const fillColour = d.isExpressed ? colorScale(d.value) : '#cccccc';
      const descendantScore = typeof d.maxExp === 'number' && Number.isFinite(d.maxExp) ? d.maxExp : null;
      // The descendant score points at a child the graph can show under this row.
      // Top-level rows paint it before that child is loaded. A nested row paints it
      // when one of its children holds the score, even while that child is collapsed.
      const showsDescendantOnRow =
        showDescMax !== 'bds' || Boolean(descendantScoreKeys?.has(descendantCellMarkKey(d.x, d.y)));
      // A not-expressed call stays a plain gray tile. Its descendant score is not a
      // signal to follow, so neither the score frame nor the chevrons are drawn.
      const paintsDescendantScore =
        showsDescendantOnRow &&
        (showDescMax !== 'bds' || d.isExpressed) &&
        (showDescMax === 'border' || showDescMax === 'bds' || showDescMax === 'center' || showDescMax === 'split') &&
        descendantScore != null;
      const strokeColour = paintsDescendantScore ? colorScale(descendantScore) : fillColour;
      const formattedValue = Math.round(d.value * 100) / 100;
      const formattedDescendantScore =
        paintsDescendantScore && descendantScore != null ? formatExpressionScore(descendantScore) : null;
      // The color-scale marker tracks the fill. In bds mode that is the descendant score.
      const legendValue =
        showDescMax === 'bds' && formattedDescendantScore != null ? formattedDescendantScore : formattedValue;
      const parentMark = descendantMarks.get(descendantCellMarkKey(d.x, d.y));
      const chevronDirection =
        showDescMax === 'bds' && !d.isExpressed
          ? null
          : parentMark === 'chevron'
            ? 'down'
            : parentMark === 'chevron-up'
              ? 'up'
              : null;
      const highlight =
        chevronDirection === 'down'
          ? NEXT_ROW_CHEVRON_LABEL
          : chevronDirection === 'up'
            ? MAXIMIZING_CHEVRON_LABEL
            : parentMark
              ? descendantHighlightLabel(parentMark, 'parent')
              : undefined;
      const cellData = {
        geneId: d.geneId,
        geneName: d.geneName,
        geneUrlBgee: `/gene/${d.geneId}`,
        speciesId: d.speciesId,
        speciesLabel: d.speciesLabel,
        speciesUrl: d.speciesId ? `/species/${d.speciesId}` : undefined,
        anatEntityId: d.anatEntityId,
        anatEntityName: d.anatEntityName,
        anatEntityUrlOls: `http://purl.obolibrary.org/obo/${d.anatEntityId.replace(':', '_')}`,
        cellTypeId: d.cellTypeId,
        cellTypeName: d.cellTypeName,
        cellTypeUrlOls: `http://purl.obolibrary.org/obo/${d.cellTypeId.replace(':', '_')}`,
        xLabel: `${d.geneId} - ${d.geneName}`,
        yLabel: `${d.termId} - ${d.termName}`,
        xPos: x + xScale.bandwidth() + marginLeft,
        yPos: y + xScale.bandwidth() / 2 + MARGIN.bottom,
        value: formattedValue,
        isExpressed: d.isExpressed,
        expressionQuality: d.expressionQuality,
        ...(formattedDescendantScore != null && { maxExpScore: formattedDescendantScore }),
        ...(parentMark && { bestDescendantOfParent: parentMark }),
        ...(chevronDirection === 'down' && { pathCue: 'chevron' }),
        ...(chevronDirection === 'up' && { pathCue: 'star' }),
        ...(highlight && { bestDescendantHighlight: highlight }),
        hasDataInSitu: d.hasDataInSitu,
        hasDataRnaSeq: d.hasDataRnaSeq,
        hasDataScRnaSeq: d.hasDataScRnaSeq,
      };
      const getHoverData = (e, yLabel = `${d.termId} - ${d.termName}`) => ({
        speciesLabel: d.speciesLabel,
        xLabel: `${d.geneId} - ${d.geneName}`,
        yLabel,
        value: formattedValue,
        legendValue,
        isExpressed: d.isExpressed,
        ...(formattedDescendantScore != null && { maxExpScore: formattedDescendantScore }),
        ...(parentMark && { bestDescendantOfParent: parentMark }),
        ...(chevronDirection === 'down' && { pathCue: 'chevron' }),
        ...(chevronDirection === 'up' && { pathCue: 'star' }),
        ...(highlight && { bestDescendantHighlight: highlight }),
        clientX: e.clientX + 10,
        clientY: e.clientY - 10,
      });

      // for central circle
      const r = (Math.min(cellWidth, cellHeight) / 2) * 0.9;
      const cx = x + cellWidth / 2;
      const cy = y + cellHeight / 2;

      // for horizonal split
      const w1 = cellWidth * (2 / 3);
      const w2 = cellWidth - w1;
      const x1 = x + w1;

      // return (
      //   <g id={`heatmapCell-${idx}`}>
      //     <rect
      //       key={`valueSelf-${idx}`}
      //       x={x}
      //       y={y}
      //       width={w1}
      //       height={cellHeight}
      //       opacity={1}
      //       fill={fillColour}
      //       strokeWidth={4}
      //       onMouseEnter={(e) => {
      //         setHoveredCell(cellData);
      //       }}
      //       onMouseLeave={() => setHoveredCell(null)}
      //       cursor="pointer"
      //     />

      //     <rect
      //       key={`valueDesc-${idx}`}
      //       x={x1}
      //       y={y}
      //       width={w2}
      //       height={cellHeight}
      //       opacity={1}
      //       fill={strokeColour}
      //       strokeWidth={4}
      //       onMouseEnter={(e) => {
      //         setHoveredCell(cellData);
      //       }}
      //       onMouseLeave={() => setHoveredCell(null)}
      //       cursor="pointer"
      //     />
      //   </g>
      // );

      switch (showDescMax) {
        case 'border':
        case 'bds': {
          // The score is a ring inside the tile: background between cells, a thin
          // black edge so a light ring stays visible on white, the colored ring,
          // then a hairline of the page background so the ring stays distinct
          // from the fill. A centered stroke would spill into the next cell.
          // 'border' paints the descendant score on the ring. 'bds' swaps that:
          // the fill is the descendant score and the ring is this row's own score.
          const bandX = xScale(d.x);
          const bandY = yScale(d.y);
          const bandW = xScale.bandwidth();
          const bandH = yScale.bandwidth();
          const outerX = bandX + SCORE_CELL_GUTTER / 2;
          const outerY = bandY + SCORE_CELL_GUTTER / 2;
          const outerW = Math.max(bandW - SCORE_CELL_GUTTER, 0);
          const outerH = Math.max(bandH - SCORE_CELL_GUTTER, 0);
          const hairlineColor = backgroundColor || '#ffffff';
          const cellHandlers = {
            onMouseEnter: (e) => setHoveredCell(getHoverData(e)),
            onMouseLeave: () => setHoveredCell(null),
            onClick: () => setClickedCell(cellData),
            style: { cursor: 'pointer' },
          };
          const fillIsDescendant = showDescMax === 'bds';
          const ring = fillIsDescendant ? SCORE_RING_BDS : SCORE_RING;
          const framePad = scoreFramePad(ring);
          const showFrame = paintsDescendantScore && outerW > framePad * 2 + 2 && outerH > framePad * 2 + 2;
          const frameRing = fillIsDescendant ? fillColour : strokeColour;
          const frameFill = fillIsDescendant ? strokeColour : fillColour;
          const markBox = descendantMarkBox(
            { x: outerX, y: outerY, width: outerW, height: outerH },
            showFrame ? framePad : 0
          );
          return (
            <g key={`heatMapCell-${idx}`} {...cellHandlers}>
              {showFrame ? (
                <ScoreFrame
                  x={outerX}
                  y={outerY}
                  width={outerW}
                  height={outerH}
                  rx={SCORE_CELL_RX}
                  ringColor={frameRing}
                  fill={frameFill}
                  hairline={hairlineColor}
                  ring={ring}
                />
              ) : (
                <rect x={outerX} y={outerY} width={outerW} height={outerH} rx={SCORE_CELL_RX} fill={fillColour} />
              )}
              {chevronDirection === 'down' ? (
                <NextRowChevron
                  x={markBox.x}
                  y={markBox.y}
                  width={markBox.width}
                  height={markBox.height}
                  hairline={hairlineColor}
                />
              ) : chevronDirection === 'up' ? (
                <BestScoreStar x={outerX} y={outerY} width={outerW} height={outerH} hairline={hairlineColor} />
              ) : parentMark ? (
                <CornerMark
                  x={markBox.x}
                  y={markBox.y}
                  width={markBox.width}
                  height={markBox.height}
                  kind={parentMark}
                  hairline={hairlineColor}
                />
              ) : null}
            </g>
          );
        }

        // show circle in center of cell
        case 'center':
          return (
            <g key={`heatmapCell-${idx}`}>
              <rect
                key={`valueSelf-${idx}`}
                x={xScale(d.x)}
                y={yScale(d.y)}
                width={xScale.bandwidth() - 4}
                height={yScale.bandwidth() - 4}
                opacity={1}
                fill={fillColour}
                rx={5}
                strokeWidth={1}
                onMouseEnter={(e) => {
                  setHoveredCell(getHoverData(e));
                }}
                onMouseLeave={() => setHoveredCell(null)}
                onClick={() => setClickedCell(cellData)}
                cursor="pointer"
              />

              <circle key={`valueDesc-${idx}`} r={r} cx={cx} cy={cy} fill={strokeColour} />
            </g>
          );

        // split data cell horizontally (max. desc. value on right)
        case 'split':
          return (
            <g key={`heatmapCell-${idx}`}>
              <rect
                key={`valueSelf-${idx}`}
                x={x}
                y={y}
                width={w1}
                height={cellHeight}
                opacity={1}
                fill={fillColour}
                strokeWidth={4}
                onMouseEnter={(e) => {
                  setHoveredCell({ ...cellData, clientX: e.clientX + 10, clientY: e.clientY - 10 });
                }}
                onMouseLeave={() => setHoveredCell(null)}
                onClick={() => setClickedCell(cellData)}
                cursor="pointer"
              />

              <rect
                key={`valueDesc-${idx}`}
                x={x1}
                y={y}
                width={w2}
                height={cellHeight}
                opacity={1}
                fill={strokeColour}
                strokeWidth={4}
                onMouseEnter={(e) => {
                  setHoveredCell({ ...cellData, clientX: e.clientX + 10, clientY: e.clientY - 10 });
                }}
                onMouseLeave={() => setHoveredCell(null)}
                onClick={() => setClickedCell(cellData)}
                cursor="pointer"
              />
            </g>
          );

        // do not show descendant value
        default:
          return (
            <rect
              key={`heatMapCell-${idx}`}
              r={3}
              x={xScale(d.x)}
              y={yScale(d.y)}
              width={xScale.bandwidth() - 2}
              height={yScale.bandwidth() - 2}
              opacity={1}
              fill={fillColour}
              rx={5}
              stroke="white"
              strokeWidth={2}
              onMouseEnter={(e) => {
                setHoveredCell(getHoverData(e, `${d.termName}`));
              }}
              onMouseLeave={() => setHoveredCell(null)}
              onClick={() => setClickedCell(cellData)}
              cursor="pointer"
            />
          );
      }
    });

    const xLabelsTop = xTerms.map((term, i) => {
      const x = xScale(term.value ?? term.label);
      const xCoord = x + xScale.bandwidth() / 2;
      const yCoord = -10;
      const displayLabel = term.topLabel ?? term.label ?? term.value ?? 'Unknown';

      if (x === undefined) {
        return null;
      }

      return (
        <text
          key={`heatMapXLabel-${i}`}
          x={xLabelRotationEffective === 0 ? xCoord : null}
          y={xLabelRotationEffective === 0 ? yCoord : null}
          transform={
            xLabelRotationEffective !== 0 ? `translate(${xCoord}, ${yCoord}) rotate(${xLabelRotationEffective})` : null
          }
          textAnchor={xLabelRotationEffective === 0 ? 'middle' : 'start'}
          dominantBaseline="middle"
          fontSize={xLabelFontSize}
          fontFamily="Open Sans, sans-serif"
        >
          {renderSvgTextLines(displayLabel, `heatMapXLabel-${i}`)}
        </text>
      );
    });

    const xLabelsBottom = xTerms.map((term, i) => {
      const x = xScale(term.value ?? term.label);
      const xCoord = x + xScale.bandwidth() / 2;
      const actualHeatmapHeight = yScale.range()[1] || 0;
      const yCoord = actualHeatmapHeight + X_LABEL_ANCHOR_OFFSET;
      const displayLabel = term.bottomLabel ?? term.label ?? term.value ?? 'Unknown';

      if (x === undefined) {
        return null;
      }

      return (
        <text
          key={`heatMapXLabelBottom-${i}`}
          x={xLabelRotationEffective === 0 ? xCoord : null}
          y={xLabelRotationEffective === 0 ? yCoord : null}
          transform={
            xLabelRotationEffective !== 0 ? `translate(${xCoord}, ${yCoord}) rotate(${xLabelRotationEffective})` : null
          }
          textAnchor={xLabelRotationEffective === 0 ? 'middle' : 'end'}
          dominantBaseline="middle"
          fontSize={xLabelFontSize}
          fontFamily="Open Sans, sans-serif"
        >
          {renderSvgTextLines(displayLabel, `heatMapXLabelBottom-${i}`)}
        </text>
      );
    });

    // const [min = 0, max = 0] = d3.extent(data.map((d) => d.value)); // extent can return [undefined, undefined], default to [0,0] to fix types
    const domain = colorScale.domain();
    const max = domain[domain.length - 1];

    // create numbers 1..100
    const stopsIdx = Array(101)
      .fill()
      .map((_, index) => index);
    const colorLegendStops = stopsIdx.map((idx) => (
      <stop key={`colorLegendStop-${idx}`} stopColor={colorScale((max * idx) / 100)} offset={`${idx}%`} />
    ));
    const colorLegendPosX = 0;
    // Position legend after the main heatmap
    // Calculate the actual heatmap content height (yScale range height)
    const actualHeatmapHeight = yScale.range()[1] || 0;
    // Position legend just below the heatmap, with enough gap to clear the
    // (possibly rotated and long) bottom x-axis labels.
    const colorLegendPosY = actualHeatmapHeight + bottomLabelGap;

    const selectedTaxon = [...(speciesAxisLayout?.brackets ?? []), ...(speciesAxisLayout?.leaves ?? [])].find(
      (mark) => mark.key === selectedTaxonKey
    );
    let columnHighlight = null;
    if (selectedTaxon) {
      const left = xScale(allXGroups[selectedTaxon.start]);
      const rightStart = xScale(allXGroups[selectedTaxon.end]);
      if (left != null && rightStart != null && !Number.isNaN(left) && !Number.isNaN(rightStart)) {
        columnHighlight = (
          <rect
            data-testid="species-column-highlight"
            x={left}
            y={0}
            width={rightStart + xScale.bandwidth() - left}
            height={cellBandHeight}
            fill={SPECIES_COLUMN_HIGHLIGHT}
            opacity={0.38}
            pointerEvents="none"
          />
        );
      }
    }

    return (
      <svg
        ref={ref}
        width={svgWidth}
        height={svgHeight}
        style={{ backgroundColor, display: 'block' }}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        preserveAspectRatio={scaleSvg ? 'xMidYMid meet' : 'xMinYMin meet'}
      >
        <defs>
          <style>{`
          @font-face {
            font-family: 'Open Sans';
            src: url('data:application/font-woff;charset=utf-8;base64,${fonts.openSansWoff}') format('woff');
            font-weight: normal;
            font-style: normal;
          }
          @font-face {
            font-family: 'Spectral Regular';
            src: url('data:application/font-woff;charset=utf-8;base64,${fonts.spectralRegularWoff}') format('woff');
            font-weight: normal;
            font-style: normal;
          }
        `}</style>
          <linearGradient id="colorLegendGradient">{colorLegendStops}</linearGradient>
        </defs>
        <g
          width={boundsWidth}
          height={cellBandHeight}
          transform={`translate(${[marginLeft, effectiveMarginTop].join(',')})`}
        >
          <g>
            <g>{allShapes}</g>
            {columnHighlight}
            <g ref={topLabelsRef}>
              {speciesAxisLayout ? (
                <SpeciesAxisMarks
                  layout={speciesAxisLayout}
                  selectedKey={selectedTaxonKey}
                  onToggle={toggleTaxonHighlight}
                />
              ) : (
                xLabelsTop
              )}
            </g>
            <g>{xLabelsBottom}</g>
            <g ref={yLabelsRef} transform={`translate(-${marginLeft - Y_LABEL_LEFT_INSET}, 5)`}>
              <Tree
                data={drilldownOrdered}
                yScale={yScale}
                toggleCollapse={onToggleExpandCollapse}
                labelFont="Open Sans"
              />
            </g>
          </g>

          <g transform={`translate(-${marginLeft - 50}, 0)`}>
            {showLegend ? (
              <g>
                <ColorLegendSvg
                  posX={colorLegendPosX}
                  posY={colorLegendPosY}
                  width={colorLegendWidth}
                  height={colorLegendHeight}
                  colorScale={colorScale}
                  interactionData={hoveredCell}
                />
              </g>
            ) : null}

            {showLegend && (showDescMax === 'border' || showDescMax === 'bds') ? (
              <DescendantAnnotationKey
                x={colorLegendPosX}
                y={colorLegendPosY + COLOR_LEGEND_SWATCH_BASELINE + 16}
                ringColor={colorScale(showDescMax === 'bds' ? max * 0.4 : max * 0.92)}
                fill={colorScale(showDescMax === 'bds' ? max * 0.92 : max * 0.4)}
                hairline={backgroundColor || '#ffffff'}
                variant={annotationVariant}
                showPath={showDescendantPath}
              />
            ) : null}
            {showLegend && showDescMax !== 'border' && showDescMax !== 'bds' ? (
              <g>
                <text
                  id="txtSecondaryLegend"
                  x={colorLegendPosX + colorLegendWidth + 25}
                  y={colorLegendPosY + COLOR_LEGEND_SWATCH_BASELINE}
                  dominantBaseline="middle"
                  fontSize={15}
                  fontFamily="sans"
                >
                  {showDescMax === 'center' ? 'Central dot: max. expression score' : null}
                  {showDescMax === 'split' ? 'Right part of cell: max. expression score' : null}
                </text>
              </g>
            ) : null}
          </g>
        </g>
      </svg>
    );
  }
);

export default Renderer;
