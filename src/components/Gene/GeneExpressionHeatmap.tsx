import { useState, useEffect, useMemo, useRef } from 'react';

import { getSpeciesLabel } from '../../helpers/getSpeciesLabel';
import { appendOthersBucket } from '../../helpers/othersAnatomicalBucket';
import { callDescendantExpressionScore } from '../Heatmap/descendantScore';
import Heatmap from '../Heatmap/Heatmap';
import { CELL_TYPE_ROOT_ID, groupExpandedConditionRows } from './groupExpandedConditionRows';
import {
  applyCellTypeToggle,
  cellDisclosurePatch,
  isCellTypeRow,
  readCollapseSingleCell,
  setCellTypeGroupsExpanded,
} from '../Heatmap/singleCellRows';
import type { ExpandedConditionRow } from './groupExpandedConditionRows';

const ROOT_TERM_ANAT_ENTITY = 'UBERON:0001062-GO:0005575';

// Content signature for the calls that define the initial tree. Array identity is not
// enough: parents often map the same results into a new array on an unrelated re-render.
const expressionCallsContentKey = (calls: ExpressionCall[] | undefined): string => {
  if (!calls?.length) return '';
  return calls
    .map((call) => {
      const anat = call.condition?.anatEntity;
      const cell = call.condition?.cellType;
      const types = call.dataTypesWithData;
      return [
        call.gene?.geneId ?? '',
        anat?.id ?? '',
        anat?.name ?? '',
        anat?.dataId ?? '',
        cell?.id ?? '',
        cell?.name ?? '',
        call.expressionScore?.expressionScore ?? '',
        callDescendantExpressionScore(call) ?? '',
        call.expressionState ?? '',
        call.expressionQuality ?? '',
        types?.IN_SITU ? 1 : 0,
        types?.RNA_SEQ ? 1 : 0,
        types?.SC_RNA_SEQ ? 1 : 0,
      ].join('\u001f');
    })
    .join('\u001e');
};

const patchAnatomicalNode = (
  nodes: any[],
  termId: string,
  patch: { hasBeenQueried: boolean; isExpanded: boolean }
): any[] =>
  nodes.map((item) => {
    const children = Array.isArray(item.children) ? patchAnatomicalNode(item.children, termId, patch) : item.children;
    if (item.id !== termId) {
      return children === item.children ? item : { ...item, children };
    }
    return { ...item, children, ...patch };
  });

const getSpeciesDisplayName = (species?: { name?: string; genus?: string; speciesName?: string }) => {
  const commonName = species?.name?.trim();
  if (commonName) {
    return commonName;
  }
  const genus = species?.genus?.trim();
  const speciesName = species?.speciesName?.trim();
  if (genus && speciesName) {
    return `${genus} ${speciesName}`;
  }
  return 'Unknown species';
};

const getAxisLabels = ({
  geneId,
  geneName,
  species,
  isMultispecies,
}: {
  geneId: string;
  geneName?: string | null;
  species?: { name?: string; genus?: string; speciesName?: string };
  isMultispecies: boolean;
}) => {
  const trimmedName = geneName?.trim();
  // One line only. A second line (the gene id under the name) overlaps its neighbors
  // once columns shrink to fit a long gene list.
  const bottomLabel = trimmedName || geneId;
  if (!isMultispecies) {
    return {
      topLabel: '',
      bottomLabel,
    };
  }
  return {
    topLabel: getSpeciesDisplayName(species),
    bottomLabel,
  };
};

export interface Gene {
  id: string;
  label: string;
  name?: string;
  value?: string;
  species?: {
    id?: string | number;
    name?: string;
    genus?: string;
    speciesName?: string;
  };
}

export interface ExpressionCall {
  gene: {
    geneId: string;
    name: string;
    species: { id: string; name?: string; genus?: string; speciesName?: string };
  };
  condition: {
    anatEntity: {
      id: string;
      name: string;
      dataId?: string;
    };
    cellType: {
      id: string;
      name: string;
    };
  };
  expressionScore: { expressionScore: number; bestDescendantExpressionScore?: number };
  // Some responses also send this beside expressionScore. Null means "use the nested field".
  bestDescendantExpressionScore?: number | { expressionScore?: number } | null;
  expressionState: string;
  expressionQuality?: string;
  dataTypesWithData: {
    IN_SITU: boolean;
    RNA_SEQ: boolean;
    SC_RNA_SEQ: boolean;
  };
}

export interface GeneExpressionHeatmapProps {
  // Input data
  expressionCalls: ExpressionCall[];
  genes: Gene[];

  // Optional configuration
  species?: any | null;
  tissues?: any[] | null;
  cellTypes?: any[] | null;
  dataTypes?: string[];
  dataQuality?: string | null;

  // Callbacks
  // null means the request was canceled because a newer search superseded it.
  onFetchChildren?: (parentId: string, tissueId: string) => Promise<ExpressionCall[] | null>;
  onToggleExpandCollapse?: (term: any) => void;

  // Display options
  width?: number;
  height?: number;
  backgroundColor?: string;
  isLoading?: boolean;
  xLabelRotation?: number;
  maxGraphWidth?: number;
  cellHeight?: number;
  showResetButton?: boolean;
  // 'border' paints the best descendant score on the ring and marks each parent's best.
  // 'bds' paints that score as the fill and the row score as the ring. Top-level
  // rows always do. A nested row does only when the graph can show the child that
  // holds the score under that row. A chevron marks the next row to open.
  descendantScoreMode?: string;
  rendererMargins?: { top: number; right: number; bottom: number; left: number };
  // Default SUMMARY view: show the expandable "unclassified" bucket under the anatomical root.
  showOthersBucket?: boolean;
  speciesTree?: unknown;
  speciesAxis?: 'tree' | 'flat';
  onSpeciesAxisChange?: (mode: 'tree' | 'flat') => void;
}

const GeneExpressionHeatmap = ({
  expressionCalls,
  genes,
  onFetchChildren,
  onToggleExpandCollapse,
  width = 800,
  height = 800,
  backgroundColor = 'white',
  isLoading = false,
  xLabelRotation = 0,
  maxGraphWidth = 800,
  cellHeight = 15,
  showResetButton = false,
  descendantScoreMode,
  rendererMargins,
  showOthersBucket = true,
  speciesTree = null,
  speciesAxis = 'flat',
  onSpeciesAxisChange,
}: GeneExpressionHeatmapProps) => {
  const [anatomicalTerms, setAnatomicalTerms] = useState<any[]>([]);
  const [anatomicalTermsProps, setAnatomicalTermsProps] = useState<Record<string, any>>({});
  const [isExpanding, setIsExpanding] = useState(false);
  const collapseSingleCellRef = useRef(readCollapseSingleCell());
  const [allExpressionCalls, setAllExpressionCalls] = useState<ExpressionCall[]>([]);

  // Initial results, including a tissue search, arrive as one flat list. Group cell types
  // under their anatomical entity the same way an expanded SUMMARY organ does.
  const prepTermHierarchy = (calls: ExpressionCall[]) => {
    const root: ExpandedConditionRow = {
      id: ROOT_TERM_ANAT_ENTITY,
      label: 'anatomical entity',
      anatEntityId: 'UBERON:0001062',
      anatEntityLabel: 'anatomical entity',
      cellTypeId: CELL_TYPE_ROOT_ID,
      cellTypeLabel: 'cellular component',
      depth: 0,
      isTopLevelTerm: true,
      isExpanded: true,
      isPopulated: true,
      hasBeenQueried: true,
      isSingleCell: false,
      children: [],
    };

    const flatRows: ExpandedConditionRow[] = [];
    const seenRowIds = new Set<string>();
    calls.forEach((exprCall) => {
      const { id: anatEntityId, name: anatEntityName } = exprCall.condition.anatEntity;
      const { id: cellTypeId, name: cellTypeName } = exprCall.condition.cellType;
      const isSingleCell = cellTypeId !== CELL_TYPE_ROOT_ID;
      if (anatEntityId === 'SUMMARY') return;

      // Heatmap cells for the initial search use this id, with no expansion prefix.
      const id = `${anatEntityId}-${cellTypeId}`;
      if (id === ROOT_TERM_ANAT_ENTITY || seenRowIds.has(id)) return;
      seenRowIds.add(id);
      flatRows.push({
        id,
        label: isSingleCell ? `${cellTypeName} in ${anatEntityName}` : anatEntityName,
        anatEntityId,
        anatEntityLabel: anatEntityName,
        cellTypeId,
        cellTypeLabel: cellTypeName,
        depth: 0,
        // Organ rows sort with the other top-level terms. Cell types are nested under them.
        isTopLevelTerm: !isSingleCell,
        isExpanded: false,
        isPopulated: true,
        hasBeenQueried: false,
        isSingleCell,
        children: [],
      });
    });

    root.children = groupExpandedConditionRows(flatRows, {
      parentId: ROOT_TERM_ANAT_ENTITY,
      parentDepth: 0,
      // The tree parent is the anatomical root, not the selected tissue. A selected
      // organ such as brain therefore becomes the header for its own cell types.
      parentAnatEntityId: 'UBERON:0001062',
      cellTypesExpanded: !collapseSingleCellRef.current,
      groupHeadersAreTopLevel: true,
    });
    if (root.children.some(isCellTypeRow)) root.cellTypesExpanded = !collapseSingleCellRef.current;

    const termProps: Record<string, any> = {};
    const addTermProps = (node: ExpandedConditionRow) => {
      termProps[node.id] = {
        label: node.label,
        anatEntityId: node.anatEntityId,
        anatEntityLabel: node.anatEntityLabel,
        cellTypeId: node.cellTypeId,
        cellTypeLabel: node.cellTypeLabel,
        isTopLevelTerm: node.isTopLevelTerm,
        isExpanded: node.isExpanded,
        isPopulated: node.isPopulated,
        hasBeenQueried: node.hasBeenQueried,
        isSingleCell: node.isSingleCell,
        groupedUnderAnatEntity: node.groupedUnderAnatEntity,
        isSyntheticSingleCellGroup: node.isSyntheticSingleCellGroup,
        cellTypesExpanded: node.cellTypesExpanded,
      };
      node.children?.forEach(addTermProps);
    };
    addTermProps(root);

    return { anatTerms: [root], termProps };
  };

  // Same calls in a new array (for example the Selected Genes panel toggling) must not
  // count as a new search. Rebuilding here sets isExpanded only on the root and drops
  // children fetched by expanding a term.
  const expressionCallsKey = useMemo(() => expressionCallsContentKey(expressionCalls), [expressionCalls]);
  // Read after an expansion await. A submit that lands in between changes this key,
  // and the expansion must not paint the previous gene list onto the new matrix.
  const expressionCallsKeyRef = useRef(expressionCallsKey);
  expressionCallsKeyRef.current = expressionCallsKey;

  // Sync allExpressionCalls when the search results change.
  useEffect(() => {
    if (expressionCalls) {
      setAllExpressionCalls(expressionCalls);
    }
  }, [expressionCallsKey]);

  // Initialize hierarchy only from initial expressionCalls (ignore expanded children).
  useEffect(() => {
    const hasCalls = expressionCalls && expressionCalls.length > 0;
    if (!hasCalls && !showOthersBucket) {
      setAnatomicalTerms([]);
      setAnatomicalTermsProps({});
      return;
    }
    // Only use calls without dataId (initial calls), not expanded children
    const initialCalls = (expressionCalls || []).filter((call) => !call.condition.anatEntity.dataId);
    const { anatTerms, termProps } = prepTermHierarchy(initialCalls);
    if (showOthersBucket) appendOthersBucket(anatTerms, termProps);
    setAnatomicalTerms(anatTerms);
    setAnatomicalTermsProps(termProps);
  }, [expressionCallsKey, showOthersBucket]);

  // Handle fetching children data
  const triggerSearchChildren = async (parentId: string, selectedTissueId: string) => {
    if (!onFetchChildren) return;

    const startedKey = expressionCallsKeyRef.current;
    const newCalls = await onFetchChildren(parentId, selectedTissueId);
    const stillCurrent = () => expressionCallsKeyRef.current === startedKey;

    // Submit replaced the matrix while this organ was loading. Drop the response.
    // The search effect rebuilds the tree from the new calls.
    if (!stillCurrent()) return;

    // Canceled because a newer search started, but its results are not in yet.
    // Fold the row back so the click that already marked it queried can run again
    // if that search fails and leaves the same matrix in place.
    if (newCalls === null) {
      setAnatomicalTerms((prev) =>
        stillCurrent() ? patchAnatomicalNode(prev, parentId, { hasBeenQueried: false, isExpanded: false }) : prev
      );
      setAnatomicalTermsProps((prev) => {
        if (!stillCurrent() || !prev[parentId]) return prev;
        return {
          ...prev,
          [parentId]: { ...prev[parentId], hasBeenQueried: false, isExpanded: false },
        };
      });
      return;
    }

    if (newCalls.length === 0) return;

    // Add new calls to allExpressionCalls to populate heatmap data.
    // Re-check inside the updater: the search effect may have reset state
    // between this line and the render that applies it.
    setAllExpressionCalls((prev) => (stillCurrent() ? [...prev, ...newCalls] : prev));

    // Extract child terms from new calls. Cell types of one organ are nested under that organ.
    const flatRows: ExpandedConditionRow[] = [];
    const seenRowIds = new Set<string>();
    newCalls.forEach((exprCall) => {
      const { id: anatEntityId, name: anatEntityName } = exprCall.condition.anatEntity;
      const { id: cellTypeId, name: cellTypeName } = exprCall.condition.cellType;
      const isSingleCell = cellTypeId !== CELL_TYPE_ROOT_ID;

      if (anatEntityId === 'SUMMARY') return;
      // The expanded organ stays the parent row. Its own cell types are still children.
      if (anatEntityId === selectedTissueId && !isSingleCell) return;

      const id = `${parentId}--${anatEntityId}-${cellTypeId}`;
      if (seenRowIds.has(id)) return;
      seenRowIds.add(id);
      flatRows.push({
        id,
        label: isSingleCell ? `${cellTypeName} in ${anatEntityName}` : anatEntityName,
        anatEntityId,
        anatEntityLabel: anatEntityName,
        cellTypeId,
        cellTypeLabel: cellTypeName,
        depth: 0,
        isTopLevelTerm: false,
        isExpanded: false,
        isPopulated: true,
        hasBeenQueried: false,
        isSingleCell,
        children: [],
      });
    });

    function findNodeDepth(nodes: any[] | undefined, id: string): number | undefined {
      if (!Array.isArray(nodes)) return undefined;
      for (const node of nodes) {
        if (node.id === id) return node.depth ?? 0;
        const childDepth = findNodeDepth(node.children, id);
        if (childDepth !== undefined) return childDepth;
      }
      return undefined;
    }

    // Helper function to add children to hierarchy
    function addChildren(hierarchy: any[], termId: string, children: ExpandedConditionRow[]) {
      function traverse(node: any): any[] {
        if (!node || !Array.isArray(node)) return [];

        return node.map((item: any) => {
          const newItem = { ...item, children: [...(item.children || [])] };
          if (item.id === termId) {
            children.forEach((child) => {
              if (child.id !== newItem.id) newItem.children.push(child);
            });
            newItem.isExpanded = true;
            newItem.hasBeenQueried = true;
            if (newItem.children.some(isCellTypeRow)) {
              newItem.cellTypesExpanded = !collapseSingleCellRef.current;
            }
          }
          newItem.children = traverse(newItem.children);
          return newItem;
        });
      }

      return traverse(hierarchy);
    }

    // Update hierarchy if there are new children. Merge into the latest tree so a
    // sibling expansion is kept. Skip the write if Submit has since replaced the
    // matrix: that would reopen this organ with the previous gene list.
    if (flatRows.length > 0 && stillCurrent()) {
      const parentDepth = findNodeDepth(anatomicalTerms, parentId) ?? 0;
      const grouped = groupExpandedConditionRows(flatRows, {
        parentId,
        parentDepth,
        parentAnatEntityId: selectedTissueId,
        cellTypesExpanded: !collapseSingleCellRef.current,
      });
      setAnatomicalTerms((prev) => (stillCurrent() ? addChildren(prev, parentId, grouped) : prev));

      const propsNodes: ExpandedConditionRow[] = [];
      const walk = (nodes: ExpandedConditionRow[]) => {
        nodes.forEach((node) => {
          propsNodes.push(node);
          if (node.children?.length) walk(node.children);
        });
      };
      walk(grouped);

      setAnatomicalTermsProps((prev) => {
        if (!stillCurrent()) return prev;
        const next = { ...prev };
        propsNodes.forEach((child) => {
          if (!(child.id in next)) {
            next[child.id] = {
              label: child.label,
              anatEntityId: child.anatEntityId,
              anatEntityLabel: child.anatEntityLabel,
              cellTypeId: child.cellTypeId,
              cellTypeLabel: child.cellTypeLabel,
              isTopLevelTerm: child.isTopLevelTerm,
              isExpanded: child.isExpanded,
              isPopulated: child.isPopulated,
              hasBeenQueried: child.hasBeenQueried,
              isSingleCell: child.isSingleCell,
              groupedUnderAnatEntity: child.groupedUnderAnatEntity,
              isSyntheticSingleCellGroup: child.isSyntheticSingleCellGroup,
              cellTypesExpanded: child.cellTypesExpanded,
            };
          }
        });
        return next;
      });
    }
  };

  // Handle expand/collapse. 'cells' opens the cell-type chevron and does not fetch.
  const handleToggleExpandCollapse = async (term: any, kind?: string) => {
    function updateExpandedStateHierarchically(terms: any[]) {
      const newTermProps = { ...anatomicalTermsProps };

      function traverse(node: any): any[] {
        if (!node || !Array.isArray(node)) return [];

        return node.map((item: any) => {
          const newItem = JSON.parse(JSON.stringify(item));
          if (item.id === term.id) {
            if (kind === 'cells') {
              const patch = applyCellTypeToggle(item);
              Object.assign(newItem, patch);
              if (newTermProps[term.id]) Object.assign(newTermProps[term.id], patch);
            } else if (!item.hasBeenQueried) {
              // Fetch children on first expand
              setIsExpanding(true);
              triggerSearchChildren(term.id, term.anatEntityId).finally(() => {
                setIsExpanding(false);
              });
              newItem.hasBeenQueried = true;
              newItem.isExpanded = true;
              if (newTermProps[term.id]) {
                newTermProps[term.id].hasBeenQueried = true;
                newTermProps[term.id].isExpanded = true;
              }
            } else {
              // Toggle anatomical children. Cell types keep their own flag.
              newItem.isExpanded = !item.isExpanded;
              if (newTermProps[term.id]) {
                newTermProps[term.id].isExpanded = !item.isExpanded;
              }
            }
          }
          newItem.children = traverse(newItem.children);
          return newItem;
        });
      }

      const newDrilldown = traverse(terms);
      return { newDrilldown, newTermProps };
    }

    const { newDrilldown, newTermProps } = updateExpandedStateHierarchically(anatomicalTerms);

    setAnatomicalTermsProps(newTermProps);
    setAnatomicalTerms(newDrilldown);

    // Call external handler if provided
    if (onToggleExpandCollapse) {
      onToggleExpandCollapse(term);
    }
  };

  // Collapse hides cell types and leaves the chevron on each organ. Opening one
  // organ does not turn the option off. Anatomical brackets stay as they are.
  const handleCollapseSingleCellChange = (collapsed: boolean) => {
    collapseSingleCellRef.current = collapsed;
    const expanded = !collapsed;
    setAnatomicalTerms((prev) => setCellTypeGroupsExpanded(prev, expanded));
    setAnatomicalTermsProps((prev) => {
      const next = { ...prev };
      const walk = (nodes: any[]) => {
        (nodes || []).forEach((node) => {
          const patch = cellDisclosurePatch(node, expanded);
          if (patch && next[node.id]) next[node.id] = { ...next[node.id], ...patch };
          if (node.children?.length) walk(node.children);
        });
      };
      walk(anatomicalTerms);
      return next;
    });
  };

  // Species for axis labels. Requested genes supply a fallback so a gene with no
  // calls still shows its species when the search spans more than one species.
  const geneIdToSpecies = useMemo(() => {
    const map = new Map<string, NonNullable<Gene['species']>>();
    genes.forEach((gene) => {
      const geneId = gene.id || gene.value;
      if (geneId && gene.species) {
        map.set(geneId, gene.species);
      }
    });
    allExpressionCalls.forEach((result) => {
      if (result.gene?.geneId && result.gene.species) {
        map.set(result.gene.geneId, result.gene.species);
      }
    });
    return map;
  }, [allExpressionCalls, genes]);

  const isMultispecies = useMemo(() => {
    const speciesIds = new Set<string>();
    const addSpeciesId = (id?: string | number | null) => {
      if (id === undefined || id === null || String(id) === '') return;
      speciesIds.add(String(id));
    };
    allExpressionCalls.forEach((result) => addSpeciesId(result.gene?.species?.id));
    genes.forEach((gene) => addSpeciesId(gene.species?.id));
    return speciesIds.size > 1;
  }, [allExpressionCalls, genes]);

  // Transform expression calls to heatmap data format
  const heatmapData = useMemo(() => {
    return allExpressionCalls.map((result) => {
      const { geneId: gId, name: gName } = result.gene;
      const specId = result.gene.species.id;
      const { id: anatEntityId, name: anatEntityName, dataId: anatEntityDataId } = result.condition.anatEntity;
      const { id: cellTypeId, name: cellTypeName } = result.condition.cellType;
      const termId = anatEntityDataId ? `${anatEntityDataId}-${cellTypeId}` : `${anatEntityId}-${cellTypeId}`;
      const termName = cellTypeId !== 'GO:0005575' ? `${anatEntityName} : ${cellTypeName}` : anatEntityName;
      const expScore = result.expressionScore.expressionScore;
      const isExpressed = result.expressionState === 'expressed';
      const maxExp = callDescendantExpressionScore(result);

      return {
        // Use geneId as x-domain key so columns are unique even when species prefix
        // and gene name collide (renderer reads top/bottom labels separately for display).
        x: gId,
        y: termId,
        termId,
        termName,
        geneId: gId,
        geneName: gName,
        speciesId: specId,
        speciesLabel: getSpeciesLabel(result.gene.species),
        anatEntityId,
        anatEntityName,
        cellTypeId,
        cellTypeName,
        value: expScore,
        ...(maxExp != null ? { maxExp } : {}),
        isExpressed,
        expressionQuality: result.expressionQuality,
        hasDataInSitu: result.dataTypesWithData.IN_SITU,
        hasDataRnaSeq: result.dataTypesWithData.RNA_SEQ,
        hasDataScRnaSeq: result.dataTypesWithData.SC_RNA_SEQ,
        ylvl: 0,
      };
    });
  }, [allExpressionCalls]);

  // Generate xTerms from genes (value = unique key for scale, label = display text)
  const xTerms = useMemo(() => {
    return genes.map((gene) => {
      // Handle both {id, name} format (from GeneExpressionGraph) and {label, value} format (from useLogic)
      const geneId = gene.id || gene.value || 'Unknown';
      const geneName = gene.name || (gene.label && gene.label.includes(' - ') ? gene.label.split(' - ')[1] : null);
      const species = geneIdToSpecies.get(geneId);
      const axisLabels = getAxisLabels({ geneId, geneName, species, isMultispecies });

      return {
        // Use geneId as the x-domain key (unique per gene); renderer reads top/bottom labels separately for display.
        value: geneId,
        label: axisLabels.bottomLabel,
        topLabel: axisLabels.topLabel,
        bottomLabel: axisLabels.bottomLabel,
        speciesId: species?.id != null && String(species.id) !== '' ? String(species.id) : undefined,
      };
    });
  }, [genes, isMultispecies, geneIdToSpecies]);

  if (allExpressionCalls.length === 0 && anatomicalTerms.length === 0) {
    return (
      <div className="is-flex is-justify-content-center is-align-items-center">
        <p className="is-size-4">No data found</p>
      </div>
    );
  }

  return (
    <div style={{ position: 'relative' }}>
      <Heatmap
        data={heatmapData}
        getChildData={onFetchChildren}
        xTerms={xTerms}
        yTerms={anatomicalTerms}
        termProps={anatomicalTermsProps}
        onToggleExpandCollapse={handleToggleExpandCollapse}
        onCollapseSingleCellChange={handleCollapseSingleCellChange}
        width={width}
        height={height}
        backgroundColor={backgroundColor}
        isLoading={isLoading || isExpanding}
        defaultXLabelRotation={xLabelRotation}
        defaultMaxGraphWidth={maxGraphWidth}
        defaultCellHeight={cellHeight}
        showResetButton={showResetButton}
        descendantScoreMode={descendantScoreMode}
        defaultRowOrdering="expression"
        defaultRowAggFn="sum"
        rendererMargins={rendererMargins}
        speciesTree={speciesTree}
        speciesAxis={speciesAxis}
        onSpeciesAxisChange={onSpeciesAxisChange}
      />
      {isExpanding && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(255, 255, 255, 0.8)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 1000,
          }}
        >
          <progress className="progress is-small" max="100" style={{ animationDuration: '4s', width: '80%' }}>
            80%
          </progress>
        </div>
      )}
    </div>
  );
};

export default GeneExpressionHeatmap;
