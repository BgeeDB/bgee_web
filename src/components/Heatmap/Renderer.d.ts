import type * as React from 'react';

export type RendererProps = {
  width: number;
  /** Caller height with the legend already removed. `0` sizes rows from `defaultCellHeight`. */
  height: number;
  backgroundColor?: string;
  data: unknown;
  drilldown: unknown;
  termProps: unknown;
  hoveredCell: unknown;
  setHoveredCell: React.Dispatch<React.SetStateAction<any>>;
  setClickedCell: React.Dispatch<React.SetStateAction<any>>;
  onToggleExpandCollapse: (...args: any[]) => void;
  colorScale: unknown;
  marginLeft: number;
  /** Painted y-label width, including the left inset and the gap before the cells. */
  onYLabelWidth?: (width: number) => void;
  xLabelRotation: number;
  showLegend: boolean;
  showMissingData: boolean;
  showDescMax: boolean;
  /** Corner triangles that trace the best descendant score. Defaults to shown. */
  showDescendantPath?: boolean;
  colorLegendWidth: number;
  colorLegendHeight: number;
  maxCellWidth: number;
  /** Visible width of the graph area. Columns shrink to fit it, down to `minCellWidth`. */
  availableWidth?: number;
  minCellWidth?: number;
  minCellHeight?: number;
  maxGraphWidth?: number;
  defaultCellHeight?: number;
  setGraphWidth: React.Dispatch<React.SetStateAction<any>>;
  setGraphHeight?: React.Dispatch<React.SetStateAction<any>>;
  rendererMargins?: { top: number; right: number; bottom: number; left: number };
  rowOrdering: string;
  rowAggFn: string;
  collapseSingleCell?: boolean;
  getChildData?: unknown;
  yTerms?: unknown;
  xTerms?: unknown;
  yLabelJustify?: string;
  clickedCell?: unknown;
  /** Parsed data.speciesByTaxon tree. Drawn when speciesAxis is "tree" and the columns follow it. */
  speciesTree?: unknown;
  speciesAxis?: 'tree' | 'flat';
};

export declare const Renderer: React.ForwardRefExoticComponent<
  React.PropsWithoutRef<RendererProps> & React.RefAttributes<SVGSVGElement>
>;
