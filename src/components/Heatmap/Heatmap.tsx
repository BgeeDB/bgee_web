import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import * as d3 from 'd3-scale';
import Bulma from '../Bulma';
import { Renderer } from './Renderer';
import { COLLAPSE_SINGLE_CELL_STORAGE_KEY, childRowVisible, readCollapseSingleCell } from './singleCellRows';
import { Tooltip } from './Tooltip';
import { DetailView } from './DetailView';
import { COLORS, THRESHOLDS, COLOR_LEGEND_HEIGHT } from './constants';

const SHOW_DEBUG_OPTIONS = false;

// Add constant for localStorage key
const STORAGE_KEYS = {
  USE_ADAPTIVE_SCALE: 'bgee-heatmap-adaptive-scale',
  CELL_WIDTH: 'bgee-heatmap-cell-width',
  SHOW_LEGEND: 'bgee-heatmap-show-legend',
  MARGIN_LEFT: 'bgee-heatmap-margin-left',
  X_LABEL_ROTATION: 'bgee-heatmap-x-label-rotation',
  Y_LABEL_ALIGN: 'bgee-heatmap-y-label-align',
  COLOR_PALETTE: 'bgee-heatmap-color-palette',
  BACKGROUND_COLOR: 'bgee-heatmap-background-color',
  SHOW_DESC_MAX: 'bgee-heatmap-show-desc-max',
  SHOW_BDS: 'bgee-heatmap-show-bds',
  SHOW_BDS_PATH: 'bgee-heatmap-show-bds-path',
  SHOW_MISSING_DATA: 'bgee-heatmap-show-missing-data',
  SHOW_SETTINGS: 'bgee-heatmap-show-settings',
  ROW_ORDERING: 'bgee-heatmap-row-ordering',
  ROW_AGG_FN: 'bgee-heatmap-row-agg-fn',
  COLLAPSE_SINGLE_CELL: COLLAPSE_SINGLE_CELL_STORAGE_KEY,
};

// Add helper function
const getStoredValue = (key, defaultValue) => {
  const stored = localStorage.getItem(key);
  if (stored === null) return defaultValue;
  try {
    return JSON.parse(stored);
  } catch {
    return stored;
  }
};

// Identifies the labels currently taking horizontal space, so a glyph measurement
// for this tree is not overwritten by the character-count estimate.
function visibleYLabelKey(terms) {
  const parts: string[] = [];
  function traverse(item, depth, parent) {
    if (parent && !childRowVisible(parent, item)) return;
    parts.push(`${depth}\u0000${item?.label ?? ''}`);
    if (item?.children?.length) item.children.forEach((child) => traverse(child, depth + 1, item));
  }
  (terms || []).forEach((term) => traverse(term, 0, null));
  return parts.join('\n');
}

/** Explicit props so callers are not required to pass matrix-only / debug options. */
export type HeatmapProps = {
  width: number;
  height?: number;
  backgroundColor?: string;
  /** Row / cell payload (untyped until heatmap data is modeled). */
  data: any;
  getChildData?: any;
  xTerms?: any;
  yTerms: any;
  termProps: any;
  yLabelJustify?: string;
  onToggleExpandCollapse: any;
  onCollapseSingleCellChange?: (collapsed: boolean) => void;
  isLoading?: boolean;
  isInitializingFromUrl?: boolean;
  defaultXLabelRotation?: number;
  defaultMaxGraphWidth?: number;
  defaultCellHeight?: number;
  showResetButton?: boolean;
  // When set, replaces the stored debug choice (border, bds, center, split, none).
  descendantScoreMode?: string;
  rendererMargins?: { top: number; right: number; bottom: number; left: number };
  /** Parsed speciesByTaxon tree. Omitted callers keep the flat species labels. */
  speciesTree?: unknown;
  speciesAxis?: 'tree' | 'flat';
  onSpeciesAxisChange?: (mode: 'tree' | 'flat') => void;
  /** Used when this browser has no stored row ordering. */
  defaultRowOrdering?: string;
  /** Used when this browser has no stored aggregation. Expression matrix defaults to sum. */
  defaultRowAggFn?: string;
};

const Heatmap = ({
  width,
  height = 800,
  backgroundColor = '#ffffff',
  data,
  getChildData,
  xTerms,
  yTerms,
  termProps,
  yLabelJustify = 'right',
  onToggleExpandCollapse,
  onCollapseSingleCellChange,
  defaultXLabelRotation = 0,
  defaultMaxGraphWidth = 800,
  defaultCellHeight = 30,
  descendantScoreMode,
  rendererMargins,
  speciesTree = null,
  speciesAxis = 'flat',
  onSpeciesAxisChange,
  defaultRowOrdering = 'alphabetical',
  defaultRowAggFn = 'mean',
}: HeatmapProps) => {
  // COMPONENT STATE
  const [hoveredCell, setHoveredCell] = useState(null);
  const [clickedCell, setClickedCell] = useState(null);
  const [showLegend, setShowLegend] = useState(() => getStoredValue(STORAGE_KEYS.SHOW_LEGEND, true));
  const [xLabelRotation, setXLabelRotation] = useState(() =>
    getStoredValue(STORAGE_KEYS.X_LABEL_ROTATION, defaultXLabelRotation)
  );
  const [yLabelAlign, setYLabelAlign] = useState(() => getStoredValue(STORAGE_KEYS.Y_LABEL_ALIGN, yLabelJustify));
  const [graphWidth, setGraphWidth] = useState(width);
  const [graphHeight, setGraphHeight] = useState(height);
  // Full SVG height requested from the settings field. Null keeps the row pitch
  // at defaultCellHeight instead of stretching into the initial placeholder height.
  const [minSvgHeight, setMinSvgHeight] = useState<number | null>(null);
  // Visible width of the graph area. A wider drawing scrolls inside it instead of being squashed.
  const [maxGraphWidth, setMaxGraphWidth] = useState(defaultMaxGraphWidth);
  const [cellWidth, setCellWidth] = useState(() => getStoredValue(STORAGE_KEYS.CELL_WIDTH, 50));
  const [colorPalette, setColorPalette] = useState(() => getStoredValue(STORAGE_KEYS.COLOR_PALETTE, 'viridis'));
  const [bgColor, setBgColor] = useState(() => getStoredValue(STORAGE_KEYS.BACKGROUND_COLOR, backgroundColor));
  const [marginLeft, setMarginLeft] = useState(() => getStoredValue(STORAGE_KEYS.MARGIN_LEFT, 200));
  // Settings (and the stored default) are a floor. Auto-sizing may grow past it to fit
  // a long expanded label, and must be able to shrink back to it on collapse.
  const yLabelWidthFloorRef = useRef(marginLeft);
  // Set once the painted labels for the current tree have been measured.
  const measuredYLabelKeyRef = useRef<string | null>(null);
  const [showDescMax, setShowDescMax] = useState(() => getStoredValue(STORAGE_KEYS.SHOW_DESC_MAX, 'none'));
  const [showBestDescendant, setShowBestDescendant] = useState(() => getStoredValue(STORAGE_KEYS.SHOW_BDS, true));
  const [showDescendantPath, setShowDescendantPath] = useState(() => getStoredValue(STORAGE_KEYS.SHOW_BDS_PATH, true));
  const [showMissingData, setShowMissingData] = useState(() => getStoredValue(STORAGE_KEYS.SHOW_MISSING_DATA, true));
  const [showSettings, setShowSettings] = useState(() => getStoredValue(STORAGE_KEYS.SHOW_SETTINGS, false));
  const [useAdaptiveScale, setUseAdaptiveScale] = useState(() =>
    getStoredValue(STORAGE_KEYS.USE_ADAPTIVE_SCALE, false)
  );
  const [rowOrdering, setRowOrdering] = useState(() => getStoredValue(STORAGE_KEYS.ROW_ORDERING, defaultRowOrdering));
  const [rowAggFn, setRowAggFn] = useState(() => getStoredValue(STORAGE_KEYS.ROW_AGG_FN, defaultRowAggFn));
  const [collapseSingleCell, setCollapseSingleCell] = useState(() => readCollapseSingleCell());
  const yLabelKey = useMemo(() => visibleYLabelKey(yTerms), [yTerms]);
  const yLabelKeyRef = useRef(yLabelKey);
  yLabelKeyRef.current = yLabelKey;

  // Add state to track input values during editing
  const [graphWidthInput, setGraphWidthInput] = useState(maxGraphWidth);
  const [graphHeightInput, setGraphHeightInput] = useState(String(graphHeight));

  // Update local input state without updating the actual graphWidth
  const handleGraphWidthChange = (event) => {
    setGraphWidthInput(event.target.value);
  };

  // Update the actual graphWidth and localStorage on blur
  const handleGraphWidthBlur = (event) => {
    const { value } = event.target;
    setMaxGraphWidth(value);
  };

  // Update local input state without updating the actual graphHeight
  const handleGraphHeightChange = (event) => {
    setGraphHeightInput(event.target.value);
  };

  // Update the actual graphHeight and localStorage on blur
  const handleGraphHeightBlur = (event) => {
    const value = Number(event.target.value);
    if (!Number.isFinite(value) || value <= 0) return;
    setMinSvgHeight(value);
    setGraphHeight(value);
  };

  useEffect(() => {
    setGraphHeightInput(String(graphHeight));
  }, [graphHeight]);

  // Move visibleTermIds before colorScale
  // Memoize the visible term IDs calculation
  const visibleTermIds = useMemo(() => {
    const ids = new Set();

    const traverse = (term, parent) => {
      if (parent && !childRowVisible(parent, term)) return;
      ids.add(term.id);
      if (term.children?.length) term.children.forEach((child) => traverse(child, term));
    };

    yTerms.forEach((term) => traverse(term, null));
    return ids;
  }, [yTerms]);

  // Update the colorScale useMemo to use adaptive scale
  const colorScale = useMemo(() => {
    // Filter values to only include visible terms
    const visibleValues = data
      .filter((d) => visibleTermIds.has(d.y))
      .map((d) => d.value)
      .filter((d) => d !== null);

    const maxValue = useAdaptiveScale ? Math.max(...visibleValues, 0) : 100;

    return d3
      .scaleLinear()
      .domain(THRESHOLDS.map((t) => t * maxValue))
      .range(COLORS[colorPalette]);
  }, [data, visibleTermIds, colorPalette, useAdaptiveScale]);

  // handle display property changes
  const updateCellWidth = ({ target: { value } }) => {
    setCellWidth(value);
    localStorage.setItem(STORAGE_KEYS.CELL_WIDTH, JSON.stringify(value));
  };

  const updateShowLegend = () => {
    const value = !showLegend;
    setShowLegend(value);
    localStorage.setItem(STORAGE_KEYS.SHOW_LEGEND, JSON.stringify(value));
  };

  const updateYLabelWidth = ({ target: { value } }) => {
    yLabelWidthFloorRef.current = value;
    setMarginLeft(value);
    localStorage.setItem(STORAGE_KEYS.MARGIN_LEFT, JSON.stringify(value));
  };

  // Glyph measurement replaces the character-count estimate. The settings value
  // stays a floor, so a wider manual width is kept and a narrower one still grows.
  const onYLabelWidth = useCallback((needed: number) => {
    measuredYLabelKeyRef.current = yLabelKeyRef.current;
    const floor = Number(yLabelWidthFloorRef.current);
    const next = Math.max(needed, Number.isFinite(floor) ? floor : 0);
    setMarginLeft((current) => (Math.abs(Number(current) - next) < 1 ? current : next));
  }, []);

  const updateXLabelRotation = ({ target: { value } }) => {
    try {
      const parsedValue = parseInt(value, 10);
      setXLabelRotation(parsedValue);
      localStorage.setItem(STORAGE_KEYS.X_LABEL_ROTATION, JSON.stringify(parsedValue));
    } catch (error) {
      console.error(`[Heatmap] updateXLabelRotation: ${error}`);
    }
  };

  const updateYLabelAlign = ({ target: { value } }) => {
    setYLabelAlign(value);
    localStorage.setItem(STORAGE_KEYS.Y_LABEL_ALIGN, JSON.stringify(value));
  };

  const updateColorPalette = ({ target: { value } }) => {
    setColorPalette(value);
    localStorage.setItem(STORAGE_KEYS.COLOR_PALETTE, JSON.stringify(value));
  };

  const updateBgColor = ({ target: { value } }) => {
    setBgColor(value);
    localStorage.setItem(STORAGE_KEYS.BACKGROUND_COLOR, JSON.stringify(value));
  };

  const updateShowDescMax = ({ target: { value } }) => {
    setShowDescMax(value);
    localStorage.setItem(STORAGE_KEYS.SHOW_DESC_MAX, JSON.stringify(value));
  };

  const updateShowBestDescendant = () => {
    const value = !showBestDescendant;
    setShowBestDescendant(value);
    localStorage.setItem(STORAGE_KEYS.SHOW_BDS, JSON.stringify(value));
  };

  const updateShowDescendantPath = () => {
    if (!showBestDescendant) return;
    const value = !showDescendantPath;
    setShowDescendantPath(value);
    localStorage.setItem(STORAGE_KEYS.SHOW_BDS_PATH, JSON.stringify(value));
  };

  const updateShowMissingData = () => {
    const value = !showMissingData;
    setShowMissingData(value);
    localStorage.setItem(STORAGE_KEYS.SHOW_MISSING_DATA, JSON.stringify(value));
  };

  const updateShowSettings = () => {
    const value = !showSettings;
    setShowSettings(value);
    localStorage.setItem(STORAGE_KEYS.SHOW_SETTINGS, JSON.stringify(value));
  };
  const updateRowOrdering = ({ target: { value } }) => {
    setRowOrdering(value);
    localStorage.setItem(STORAGE_KEYS.ROW_ORDERING, value);
  };
  const updateRowAggFn = ({ target: { value } }) => {
    setRowAggFn(value);
    localStorage.setItem(STORAGE_KEYS.ROW_AGG_FN, value);
  };
  const updateCollapseSingleCell = () => {
    const value = !collapseSingleCell;
    setCollapseSingleCell(value);
    localStorage.setItem(STORAGE_KEYS.COLLAPSE_SINGLE_CELL, JSON.stringify(value));
    onCollapseSingleCellChange?.(value);
  };

  // Add handler for adaptive scale toggle
  const updateUseAdaptiveScale = () => {
    const value = !useAdaptiveScale;
    setUseAdaptiveScale(value);
    localStorage.setItem(STORAGE_KEYS.USE_ADAPTIVE_SCALE, JSON.stringify(value));
  };

  // DEBUG: remove console log in prod
  // console.log(`[Heatmap] yTerms:\n${JSON.stringify(yTerms, null, 2)}`);
  // console.log(`[Heatmap] data:\n${JSON.stringify(data)}`);

  // choose plot dimensions based on number of visible terms (y axis) and longest term label
  useEffect(() => {
    // console.log(`[Heatmap] (Re)calculating graph height...`);
    // console.log(`[Heatmap] drilldown:\n${JSON.stringify(drilldown)}`);
    function longestVisibleLabel(terms) {
      let maxExtent = 0;

      function traverse(item, depth, parent) {
        if (parent && !childRowVisible(parent, item)) return;
        const cellToggle = (item.children || []).some((child) => child?.isSingleCell || child?.groupedUnderAnatEntity)
          ? 18
          : 0;
        const extent = (item.label?.length || 0) * 7.5 + depth * 20 + cellToggle;
        maxExtent = Math.max(maxExtent, extent);
        if (item.children?.length) item.children.forEach((child) => traverse(child, depth + 1, item));
      }

      terms.forEach((term) => traverse(term, 0, null));
      return maxExtent;
    }

    const maxLabelExtent = longestVisibleLabel(yTerms);
    // console.log(`[Heatmap] yTerms:\n${JSON.stringify(yTerms, null, 2)}`);
    // Floor at the user's width, not the current margin. The current margin has already
    // been grown to fit a longer expanded label, so using it here would never shrink.
    const floor = Number(yLabelWidthFloorRef.current);
    const flexMarginLeft = Math.max(maxLabelExtent + 50, Number.isFinite(floor) ? floor : 0);
    // Functional update so a wider width just requested by the renderer (cells + slanted
    // top labels) is not replaced by the graphWidth value captured in this effect.
    setGraphWidth((current) => Math.max(flexMarginLeft + 50, current));
    // The renderer measures the painted labels in layout and records that key first.
    // Skip the estimate then, so it cannot put the wide character-count margin back.
    if (measuredYLabelKeyRef.current === yLabelKey) return;
    setMarginLeft(flexMarginLeft);
  }, [yTerms, yLabelKey]);

  const displayData = useMemo(() => (data?.length ? [...data].sort((a, b) => a.y.localeCompare(b.y)) : data), [data]);

  // With a single gene (column), sum === mean === max, so the aggregation choice is meaningless.
  const hasMultipleGenes = useMemo(() => {
    if (!data?.length) return false;
    const seen = new Set();
    for (const d of data) {
      seen.add(d.x);
      if (seen.size > 1) return true;
    }
    return false;
  }, [data]);

  const downloadTsv = () => {
    if (!data) return;

    // Extract headers from the first object
    const headers = Object.keys(data[0]);

    // Convert headers to a tab-separated string
    const headerString = headers.join('\t');

    // Convert each JSON object to a tab-separated string
    const dataStrings = data.map((obj) => headers.map((header) => obj[header]).join('\t'));

    // Combine headers and data strings into a single string
    const tsvString = [headerString, ...dataStrings].join('\n');

    const tsvBlob = new Blob([tsvString], { type: 'text/tab-separated-values;charset=utf-8' });
    const tsvUrl = URL.createObjectURL(tsvBlob);

    const downloadLink = document.createElement('a');
    downloadLink.href = tsvUrl;
    downloadLink.download = 'Bgee-genex-heatmap.tsv';
    document.body.appendChild(downloadLink);
    downloadLink.click();
    document.body.removeChild(downloadLink);
  };

  const svgRef = useRef<SVGSVGElement | null>(null);
  const downloadSvg = () => {
    const svgElement = svgRef.current;
    if (!svgElement) return;

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgElement);

    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);

    const downloadLink = document.createElement('a');
    downloadLink.href = svgUrl;
    downloadLink.download = 'Bgee-genex-heatmap.svg';
    document.body.appendChild(downloadLink);
    downloadLink.click();
    document.body.removeChild(downloadLink);
  };

  const downloadPng = () => {
    const svgElement = svgRef.current;
    if (!svgElement) return;

    // Create a Blob from the SVG
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgElement);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);

    // Create an Image object to load the SVG
    const img = new Image();
    img.onload = () => {
      // Create a canvas with the same dimensions
      const canvas = document.createElement('canvas');
      canvas.width = svgElement.width.baseVal.value;
      canvas.height = svgElement.height.baseVal.value;

      // Draw the image onto the canvas
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);

      // Convert canvas to PNG and trigger download
      canvas.toBlob((blob) => {
        if (!blob) return;

        const pngUrl = URL.createObjectURL(blob);
        const downloadLink = document.createElement('a');
        downloadLink.href = pngUrl;
        downloadLink.download = 'Bgee-genex-heatmap.png';
        document.body.appendChild(downloadLink);
        downloadLink.click();
        document.body.removeChild(downloadLink);
        URL.revokeObjectURL(pngUrl);
      }, 'image/png');
    };
    img.src = svgUrl;
  };

  const parsedMaxGraphWidth = Number(maxGraphWidth);
  const scrollViewportMax =
    Number.isFinite(parsedMaxGraphWidth) && parsedMaxGraphWidth > 0 ? parsedMaxGraphWidth : undefined;
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const update = () => {
      const next = el.clientWidth;
      setViewportWidth((prev) => (Math.abs(prev - next) < 1 ? prev : next));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const descendantMode = descendantScoreMode || showDescMax;
  const framesDescendantScore = descendantMode === 'bds' || descendantMode === 'border';
  const effectiveDescendantMode = framesDescendantScore && !showBestDescendant ? 'none' : descendantMode;

  return (
    <div className="heatmap-container" style={{ backgroundColor: bgColor, maxWidth: '100%', minWidth: 0 }}>
      {onSpeciesAxisChange ? (
        <div
          className="is-flex is-align-items-center mb-2"
          data-testid="species-axis-toggle"
          role="group"
          aria-label="Species axis"
          style={{ gap: '0.5rem' }}
        >
          <span className="has-text-weight-semibold">Species axis</span>
          <div className="buttons has-addons mb-0">
            <button
              type="button"
              className={`button is-small ${speciesAxis === 'tree' ? 'is-primary' : ''}`}
              aria-pressed={speciesAxis === 'tree'}
              onClick={() => onSpeciesAxisChange('tree')}
            >
              Tree
            </button>
            <button
              type="button"
              className={`button is-small ${speciesAxis === 'flat' ? 'is-primary' : ''}`}
              aria-pressed={speciesAxis === 'flat'}
              onClick={() => onSpeciesAxisChange('flat')}
            >
              Flat
            </button>
          </div>
        </div>
      ) : null}
      <div className="columns is-gapless" style={{ maxWidth: '100%', minWidth: 0 }}>
        <div className="column" style={{ minWidth: 0, maxWidth: '100%' }}>
          <div
            ref={viewportRef}
            style={{
              width: '100%',
              maxWidth: scrollViewportMax != null ? `min(100%, ${scrollViewportMax}px)` : '100%',
              minWidth: 0,
            }}
          >
            <div
              className="heatmap-scroll"
              style={{
                overflowX: 'auto',
                width: '100%',
                maxWidth: '100%',
                minWidth: 0,
                position: 'relative',
              }}
            >
              <Renderer
                ref={svgRef}
                width={graphWidth}
                height={minSvgHeight != null ? minSvgHeight - COLOR_LEGEND_HEIGHT : 0}
                backgroundColor={bgColor}
                data={displayData}
                drilldown={yTerms}
                termProps={termProps}
                hoveredCell={hoveredCell}
                setHoveredCell={setHoveredCell}
                clickedCell={clickedCell}
                setClickedCell={setClickedCell}
                onToggleExpandCollapse={onToggleExpandCollapse}
                colorScale={colorScale}
                marginLeft={marginLeft}
                onYLabelWidth={onYLabelWidth}
                xLabelRotation={xLabelRotation}
                showLegend={showLegend}
                showMissingData={showMissingData}
                showDescMax={effectiveDescendantMode}
                showDescendantPath={showBestDescendant && showDescendantPath}
                colorLegendWidth={200}
                colorLegendHeight={COLOR_LEGEND_HEIGHT}
                maxCellWidth={cellWidth}
                availableWidth={viewportWidth}
                setGraphWidth={setGraphWidth}
                getChildData={getChildData}
                xTerms={xTerms}
                defaultCellHeight={defaultCellHeight}
                rowOrdering={rowOrdering}
                rowAggFn={rowAggFn}
                collapseSingleCell={collapseSingleCell}
                setGraphHeight={setGraphHeight}
                rendererMargins={rendererMargins}
                speciesTree={speciesTree}
                speciesAxis={speciesAxis}
              />

              <Tooltip interactionData={hoveredCell} width={graphWidth} height={graphHeight - COLOR_LEGEND_HEIGHT} />
            </div>
          </div>
        </div>

        {clickedCell && (
          <div className="column is-4">
            <DetailView
              interactionData={clickedCell}
              xPos={0}
              yPos={0}
              width={500}
              style={{
                position: 'sticky',
                top: '1rem',
              }}
              onClose={() => setClickedCell(null)}
            />
          </div>
        )}
      </div>

      <div
        className="card"
        style={{
          position: 'relative',
          zIndex: 1,
        }}
      >
        <header className="card-header">
          <div className="card-header-title">
            <span className="mr-2">Download</span>
            <Bulma.Button
              className="download-btn is-small mr-2"
              onClick={downloadPng}
              renderAs="a"
              target="_blank"
              rel="noreferrer"
            >
              PNG
              <span className="icon is-small ml-1">
                <ion-icon name="download-outline" />
              </span>
            </Bulma.Button>

            <Bulma.Button
              className="download-btn is-small mr-2"
              onClick={downloadSvg}
              renderAs="a"
              target="_blank"
              rel="noreferrer"
            >
              SVG
              <span className="icon is-small ml-1">
                <ion-icon name="download-outline" />
              </span>
            </Bulma.Button>

            <Bulma.Button
              className="download-btn is-small mr-2"
              onClick={downloadTsv}
              renderAs="a"
              target="_blank"
              rel="noreferrer"
            >
              TSV
              <span className="icon is-small ml-1">
                <ion-icon name="download-outline" />
              </span>
            </Bulma.Button>
          </div>
        </header>
      </div>

      <div
        className="card"
        style={{
          position: 'relative',
          zIndex: 1,
        }}
      >
        <header className="card-header">
          <p className="card-header-title">
            Settings
            <span style={{ marginLeft: '10px' }} />
            <a href="#collapsible-settings" data-action="collapse" onClick={updateShowSettings}>
              {showSettings ? 'Collapse' : 'Expand'}
            </a>
          </p>
        </header>

        <div id="collapsible-settings" className={`is-collapsible ${showSettings ? 'is-active' : ''}`}>
          {showSettings ? (
            <div className="card-content">
              <div className="columns">
                <div className="column">
                  <h1>DISPLAY</h1>
                  <table>
                    <tbody>
                      <tr>
                        <td>Graph width:</td>
                        <td>
                          <input
                            type="text"
                            size={10}
                            value={graphWidthInput}
                            onChange={handleGraphWidthChange}
                            onBlur={handleGraphWidthBlur}
                          />
                        </td>
                      </tr>
                      <tr>
                        <td>Graph height:</td>
                        <td>
                          <input
                            type="text"
                            size={10}
                            value={graphHeightInput}
                            onChange={handleGraphHeightChange}
                            onBlur={handleGraphHeightBlur}
                          />
                        </td>
                      </tr>
                      <tr>
                        <td>Cell width:</td>
                        <td>
                          <input type="text" size={10} value={cellWidth} onChange={updateCellWidth} />
                        </td>
                      </tr>
                      <tr>
                        <td>Show Legend:</td>
                        <td>
                          <input type="checkbox" checked={showLegend} onChange={updateShowLegend} />
                        </td>
                      </tr>
                      <tr>
                        <td>Y label width:</td>
                        <td>
                          <input type="text" size={10} value={marginLeft} onChange={updateYLabelWidth} />
                        </td>
                      </tr>
                      {SHOW_DEBUG_OPTIONS ? (
                        <tr>
                          <td>X label rotation:</td>
                          <td>
                            <input type="text" size={10} value={xLabelRotation} onChange={updateXLabelRotation} />
                          </td>
                        </tr>
                      ) : null}
                      {SHOW_DEBUG_OPTIONS ? (
                        <tr>
                          <td>Y label justify:</td>
                          <td>
                            <select value={yLabelAlign} onChange={updateYLabelAlign}>
                              <option value="left">left</option>
                              <option value="right">right</option>
                            </select>
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
                <div className="column">
                  <h1>STYLE</h1>
                  <table>
                    <tbody>
                      <tr>
                        <td>color palette:</td>
                        <td>
                          <select value={colorPalette} onChange={updateColorPalette}>
                            <option value="magma">magma</option>
                            <option value="inferno">inferno</option>
                            <option value="plasma">plasma</option>
                            <option value="viridis">viridis</option>
                            <option value="cividis">cividis</option>
                            <option value="rocket">rocket</option>
                            <option value="mako">mako</option>
                            <option value="turbo">turbo</option>
                          </select>
                        </td>
                      </tr>
                      <tr>
                        <td>background color:</td>
                        <td>
                          <input type="text" size={10} value={bgColor} onChange={updateBgColor} />
                        </td>
                      </tr>
                      <tr>
                        <td>adaptive color scale:</td>
                        <td>
                          <input type="checkbox" checked={useAdaptiveScale} onChange={updateUseAdaptiveScale} />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="column">
                  <div>
                    <h1>DATA</h1>
                    <table>
                      <tbody>
                        <tr>
                          <td>Row ordering:</td>
                          <td>
                            <select value={rowOrdering} onChange={updateRowOrdering}>
                              <option value="alphabetical">alphabetically</option>
                              <option value="expression">expression score</option>
                            </select>
                          </td>
                        </tr>
                        {hasMultipleGenes ? (
                          <tr>
                            <td>Aggregation function:</td>
                            <td>
                              <select
                                value={rowAggFn}
                                onChange={updateRowAggFn}
                                disabled={rowOrdering !== 'expression'}
                              >
                                <option value="sum">sum</option>
                                <option value="mean">mean</option>
                                <option value="max">max</option>
                              </select>
                            </td>
                          </tr>
                        ) : null}
                        {framesDescendantScore ? (
                          <>
                            <tr>
                              <td>Show best descendant score:</td>
                              <td>
                                <input
                                  type="checkbox"
                                  checked={showBestDescendant}
                                  onChange={updateShowBestDescendant}
                                  aria-label="Show best descendant score"
                                />
                              </td>
                            </tr>
                            <tr>
                              <td>Indicate path to best descendant score:</td>
                              <td>
                                <input
                                  type="checkbox"
                                  checked={showBestDescendant && showDescendantPath}
                                  onChange={updateShowDescendantPath}
                                  disabled={!showBestDescendant}
                                  aria-label="Indicate path to best descendant score"
                                  title={
                                    showBestDescendant
                                      ? descendantMode === 'bds'
                                        ? 'Show the chevron on the row to open, and a star on the term that holds the best score'
                                        : 'Show the triangles that trace the best descendant score'
                                      : 'Turn on best descendant score to show the path'
                                  }
                                />
                              </td>
                            </tr>
                          </>
                        ) : null}
                        {SHOW_DEBUG_OPTIONS ? (
                          <tr>
                            <td>Show missing data:</td>
                            <td>
                              <input type="checkbox" checked={showMissingData} onChange={updateShowMissingData} />
                            </td>
                          </tr>
                        ) : null}
                        <tr>
                          <td>Collapse single-cell data:</td>
                          <td>
                            <input
                              type="checkbox"
                              checked={collapseSingleCell}
                              onChange={updateCollapseSingleCell}
                              title="Hide cell types. Use the chevron on an organ to show them again."
                              aria-label="Collapse single-cell data"
                            />
                          </td>
                        </tr>
                        {SHOW_DEBUG_OPTIONS ? (
                          <tr>
                            <td>Show max. descendant score as:</td>
                            <td>
                              <select value={showDescMax} onChange={updateShowDescMax}>
                                <option value="border">border</option>
                                <option value="center">center</option>
                                <option value="split">split cell</option>
                                <option value="none">none</option>
                              </select>
                            </td>
                          </tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default Heatmap;
