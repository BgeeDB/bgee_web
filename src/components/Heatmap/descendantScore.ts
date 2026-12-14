import { cellTypesOpen, childRowVisible } from './singleCellRows.js';

// A score is a finite number, or an object shaped like { expressionScore: number }.
export const descendantExpressionScore = (value: unknown): number | undefined => {
  const raw =
    typeof value === 'number'
      ? value
      : value !== null && typeof value === 'object' && 'expressionScore' in value
        ? (value as { expressionScore?: unknown }).expressionScore
        : undefined;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
};

// The live field is expressionScore.bestDescendantExpressionScore. A top-level
// bestDescendantExpressionScore is used when the API sends one that is not null.
export const callDescendantExpressionScore = (
  call:
    | {
        bestDescendantExpressionScore?: unknown;
        expressionScore?: {
          expressionScore?: unknown;
          bestDescendantExpressionScore?: unknown;
        } | null;
      }
    | null
    | undefined
): number | undefined => {
  if (!call) return undefined;
  const topLevel = descendantExpressionScore(call.bestDescendantExpressionScore);
  if (topLevel != null) return topLevel;
  const nested = call.expressionScore?.bestDescendantExpressionScore;
  return descendantExpressionScore(nested);
};

export const formatExpressionScore = (value: number): number => Math.round(value * 100) / 100;

// 'self': this cell's own score is the parent's best descendant score.
// 'branch': this cell's own score is not, and its best descendant score is.
// A sibling can be 'self' while another sibling is 'branch' for the same score.
export type ParentDescendantMark = 'self' | 'branch';

export const PARENT_DESCENDANT_MARK_LABEL: Record<ParentDescendantMark, string> = {
  self: 'best descendant of the parent',
  branch: "branch of the parent's best descendant",
};

// Y-axis id of the anatomical-entity root (UBERON:0001062 + cell-type root GO:0005575).
export const ANATOMICAL_ENTITY_ROW_ID = 'UBERON:0001062-GO:0005575';

export const GLOBAL_DESCENDANT_MARK_LABEL: Record<ParentDescendantMark, string> = {
  self: 'this term holds the global best',
  branch: 'the global best is further down',
};

export const descendantHighlightLabel = (mark: ParentDescendantMark, scope: 'parent' | 'global' = 'parent'): string =>
  (scope === 'global' ? GLOBAL_DESCENDANT_MARK_LABEL : PARENT_DESCENDANT_MARK_LABEL)[mark];

export const roundedExpressionScore = (value: unknown): number | undefined => {
  const numeric =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(numeric)) return undefined;
  return formatExpressionScore(numeric);
};

export const descendantCellMarkKey = (geneId: unknown, termId: unknown): string => `${geneId}\u0000${termId}`;

// Side length of the corner triangle. Zero means the box cannot hold one.
// The cap matches the mark drawn on a full-size cell; the fraction keeps a
// readable triangle as columns shrink toward the minimum cell width.
export const cornerMarkSize = (width: number, height: number): number => {
  if (!(width > 0) || !(height > 0)) return 0;
  const size = Math.min(8, width * 0.45, height * 0.45);
  return size >= 4 ? size : 0;
};

type MarkBox = { x: number; y: number; width: number; height: number };

// Prefer the inner fill so the triangle sits on the expression color.
// A narrow column's fill is smaller than the frame pad, so the mark then
// uses the whole tile and stays visible.
export const descendantMarkBox = (outer: MarkBox, framePad: number): MarkBox => {
  if (!(framePad > 0)) return outer;
  const inner = {
    x: outer.x + framePad,
    y: outer.y + framePad,
    width: outer.width - framePad * 2,
    height: outer.height - framePad * 2,
  };
  return cornerMarkSize(inner.width, inner.height) > 0 ? inner : outer;
};

// Direct children of one expanded parent, for one gene.
// Each child is judged on its own: 'self' when its score matches the parent best,
// otherwise 'branch' when its best descendant does. A tie marks every match.
export const descendantChildMarks = (
  parentBest: unknown,
  children: Array<{ id: string; ownScore?: unknown; descendantScore?: unknown }>
): Map<string, ParentDescendantMark> => {
  const marks = new Map<string, ParentDescendantMark>();
  const target = roundedExpressionScore(parentBest);
  if (target == null || !children?.length) return marks;
  children.forEach((child) => {
    if (!child.id) return;
    if (roundedExpressionScore(child.ownScore) === target) {
      marks.set(child.id, 'self');
    } else if (roundedExpressionScore(child.descendantScore) === target) {
      marks.set(child.id, 'branch');
    }
  });
  return marks;
};

type MarkedCell = { x?: unknown; y?: unknown; value?: unknown; maxExp?: unknown; isExpressed?: boolean };

// A not-expressed call is a plain gray tile. Its scores are not a signal to follow,
// so they do not compete for the best score and they do not paint a mark.
const isFollowableCall = (cell: MarkedCell): boolean => cell.isExpressed !== false;
type MarkedNode = {
  id?: unknown;
  isExpanded?: boolean;
  cellTypesExpanded?: boolean;
  isSingleCell?: boolean;
  groupedUnderAnatEntity?: boolean;
  children?: MarkedNode[];
};

type TermScores = { own: number | undefined; descendant: number | undefined };

// The anatomical-entity row often has no call of its own. Its best descendant
// score is then the highest own score or best-descendant score on the rows under it.
const globalDescendantTarget = (byTerm: Map<unknown, TermScores>): number | undefined => {
  let best: number | undefined;
  const consider = (value: number | undefined) => {
    if (value == null) return;
    if (best == null || value > best) best = value;
  };
  consider(byTerm.get(ANATOMICAL_ENTITY_ROW_ID)?.descendant);
  byTerm.forEach((scores, termId) => {
    if (termId === ANATOMICAL_ENTITY_ROW_ID) return;
    consider(scores.own);
    consider(scores.descendant);
  });
  return best;
};

// 'parent' marks each expanded parent's own best. 'global' marks only the best
// descendant of anatomical entity, at every expanded level along that path.
// A collapsed parent contributes none, because the mark describes a child on screen.
export const bestDescendantCellMarks = (
  tree: MarkedNode[] | undefined,
  cells: MarkedCell[] | undefined,
  scope: 'parent' | 'global' = 'parent'
): Map<string, ParentDescendantMark> => {
  const byGene = new Map<unknown, Map<unknown, TermScores>>();
  (cells || []).forEach((cell) => {
    if (cell?.x == null || cell?.y == null) return;
    let byTerm = byGene.get(cell.x);
    if (!byTerm) {
      byTerm = new Map();
      byGene.set(cell.x, byTerm);
    }
    byTerm.set(cell.y, {
      own: roundedExpressionScore(cell.value),
      descendant: roundedExpressionScore(cell.maxExp),
    });
  });

  const globalTarget = new Map<unknown, number | undefined>();
  if (scope === 'global') {
    byGene.forEach((byTerm, geneId) => {
      globalTarget.set(geneId, globalDescendantTarget(byTerm));
    });
  }

  const marks = new Map<string, ParentDescendantMark>();
  const walk = (nodes: MarkedNode[] | undefined) => {
    if (!Array.isArray(nodes)) return;
    nodes.forEach((node) => {
      const children = node.children;
      if (node.isExpanded && node.id != null && children?.length) {
        byGene.forEach((byTerm, geneId) => {
          const target = scope === 'global' ? globalTarget.get(geneId) : byTerm.get(node.id)?.descendant;
          if (target == null) return;
          const childScores: Array<{ id: string; ownScore?: unknown; descendantScore?: unknown }> = [];
          children.forEach((child) => {
            if (child?.id == null || !childRowVisible(node, child)) return;
            const scores = byTerm.get(child.id);
            if (!scores) return;
            childScores.push({
              id: String(child.id),
              ownScore: scores.own,
              descendantScore: scores.descendant,
            });
          });
          descendantChildMarks(target, childScores).forEach((kind, childId) => {
            marks.set(descendantCellMarkKey(geneId, childId), kind);
          });
        });
      }
      walk(children);
    });
  };
  walk(tree);
  return marks;
};

export const NEXT_ROW_CHEVRON_LABEL = 'open this row for the best score';
export const MAXIMIZING_CHEVRON_LABEL = 'this term holds the best score';

type ChevronNode = {
  id?: unknown;
  isExpanded?: boolean;
  cellTypesExpanded?: boolean;
  isTopLevelTerm?: boolean;
  isSingleCell?: boolean;
  groupedUnderAnatEntity?: boolean;
  children?: ChevronNode[];
};

const carriesTarget = (scores: TermScores | undefined, target: number) =>
  scores != null && (scores.own === target || scores.descendant === target);

// The best score is inside this term, and this term's own score is not it.
const containsBestBelow = (scores: TermScores | undefined, target: number) =>
  scores != null && scores.descendant === target && scores.own !== target;

const singleCellBelowCarries = (node: ChevronNode, byTerm: Map<unknown, TermScores>, target: number): boolean => {
  const visit = (children: ChevronNode[] | undefined): boolean => {
    if (!children?.length) return false;
    return children.some((child) => {
      if (child.isSingleCell && carriesTarget(byTerm.get(child.id), target)) return true;
      return visit(child.children);
    });
  };
  return visit(node.children);
};

// 'chevron' points down on the next row to open. 'chevron-up' is the star drawn
// on the child that holds the best score, once that child is on screen.
export const nextRowChevrons = (
  tree: ChevronNode[] | undefined,
  cells: MarkedCell[] | undefined,
  visibleIds?: ReadonlySet<string>
): Map<string, 'chevron' | 'chevron-up'> => {
  const byGene = new Map<unknown, Map<unknown, TermScores>>();
  (cells || []).forEach((cell) => {
    if (cell?.x == null || cell?.y == null || !isFollowableCall(cell)) return;
    let byTerm = byGene.get(cell.x);
    if (!byTerm) {
      byTerm = new Map();
      byGene.set(cell.x, byTerm);
    }
    byTerm.set(cell.y, {
      own: roundedExpressionScore(cell.value),
      descendant: roundedExpressionScore(cell.maxExp),
    });
  });

  const marks = new Map<string, 'chevron' | 'chevron-up'>();
  byGene.forEach((byTerm, geneId) => {
    const target = globalDescendantTarget(byTerm);
    if (target == null) return;

    const walk = (nodes: ChevronNode[] | undefined, parentShown: boolean): boolean => {
      if (!Array.isArray(nodes)) return false;
      let onPath = false;
      nodes.forEach((node) => {
        const id = node?.id == null ? undefined : String(node.id);
        const shown = parentShown && (id == null || visibleIds == null || visibleIds.has(id));
        let childOnPath = false;
        (node?.children || []).forEach((child) => {
          if (walk([child], shown && childRowVisible(node, child))) childOnPath = true;
        });
        if (!shown || id == null) {
          if (childOnPath) onPath = true;
          return;
        }
        const scores = byTerm.get(node.id);
        const holds = scores?.own === target;
        const contains = containsBestBelow(scores, target);
        const expandable = node.isTopLevelTerm === true || singleCellBelowCarries(node, byTerm, target);
        // A closed cell-type disclosure still hides the score when anatomy is open.
        const cellsClosed = singleCellBelowCarries(node, byTerm, target) && !cellTypesOpen(node);
        if (holds) {
          marks.set(descendantCellMarkKey(geneId, id), 'chevron-up');
        } else if (contains && !childOnPath && expandable && (cellsClosed || node.isExpanded !== true)) {
          marks.set(descendantCellMarkKey(geneId, id), 'chevron');
        }
        if (childOnPath || holds || contains) onPath = true;
      });
      return onPath;
    };
    walk(tree, true);
  });
  return marks;
};

// Whether this row should paint its best-descendant score.
// Top-level rows can be opened to load the child that holds the score, so they
// paint it before that child is in the tree. Any other row paints it only when
// the graph can show that child under the row, expanded or not. A high score that
// the graph places beside the row, rather than under it, does not count.
const showsDescendantScore = (node: ChevronNode, target: number, byTerm: Map<unknown, TermScores>): boolean => {
  if (node.isTopLevelTerm === true) return true;
  return (node.children || []).some((child) => child?.id != null && byTerm.get(child.id)?.own === target);
};

// Cell keys whose tile paints the best-descendant score. One key per gene and term.
export const descendantScoreDisplayKeys = (
  tree: ChevronNode[] | undefined,
  cells: MarkedCell[] | undefined
): Set<string> => {
  const nodesById = new Map<string, ChevronNode>();
  const indexNodes = (nodes: ChevronNode[] | undefined) => {
    (nodes || []).forEach((node) => {
      if (node?.id == null) return;
      nodesById.set(String(node.id), node);
      indexNodes(node.children);
    });
  };
  indexNodes(tree);

  const byGene = new Map<unknown, Map<unknown, TermScores>>();
  (cells || []).forEach((cell) => {
    if (cell?.x == null || cell?.y == null || !isFollowableCall(cell)) return;
    let byTerm = byGene.get(cell.x);
    if (!byTerm) {
      byTerm = new Map();
      byGene.set(cell.x, byTerm);
    }
    byTerm.set(cell.y, {
      own: roundedExpressionScore(cell.value),
      descendant: roundedExpressionScore(cell.maxExp),
    });
  });

  const keys = new Set<string>();
  byGene.forEach((byTerm, geneId) => {
    byTerm.forEach((scores, termId) => {
      if (scores.descendant == null) return;
      const node = nodesById.get(String(termId));
      if (!node || !showsDescendantScore(node, scores.descendant, byTerm)) return;
      keys.add(descendantCellMarkKey(geneId, String(termId)));
    });
  });
  return keys;
};

// A row can be opened when it is a top-level term, or when it already has sub-terms
// (anatomical children or single-cell rows). The best-descendant score is a cue to
// open that row, so leaves do not display it.
export const expandableTermIds = (nodes: ChevronNode[] | undefined): Set<string> => {
  const ids = new Set<string>();
  const walk = (list: ChevronNode[] | undefined) => {
    (list || []).forEach((node) => {
      if (node?.id == null) return;
      if (node.isTopLevelTerm === true || (node.children?.length ?? 0) > 0) ids.add(String(node.id));
      walk(node.children);
    });
  };
  walk(nodes);
  return ids;
};

// Side length of the next-row chevron. Zero means the box cannot hold one.
export const chevronMarkSize = (width: number, height: number): number => {
  if (!(width > 0) || !(height > 0)) return 0;
  const size = Math.min(7, width * 0.46, height * 0.5);
  return size >= 4 ? size : 0;
};
