/* TypeScript specific
import { InteractionData } from "./Heatmap";
*/
import { PARENT_DESCENDANT_MARK_LABEL } from './descendantScore';
import styles from './tooltip.module.css';

/* TypeScript specific
type TooltipProps = {
  interactionData: InteractionData | null;
  width: number;
  height: number;
};
*/

export const Tooltip = ({ interactionData, width, height }) => {
  // }: TooltipProps) => { // TypeScript specific
  if (!interactionData) {
    return null;
  }

  // Calculate position to keep tooltip within viewport bounds
  const tooltipX = Math.min(interactionData.clientX, window.innerWidth - 200); // Assume max tooltip width of 200px
  const tooltipY = Math.min(interactionData.clientY, window.innerHeight - 100); // Assume max tooltip height of 100px

  return (
    // Wrapper div: a rect on top of the viz area
    <div
      style={{
        width,
        height,
        position: 'absolute',
        top: 0,
        left: 0,
        pointerEvents: 'none',
      }}
      // transform={`translate(${interactionData.xPos}, ${interactionData.xPos})`}
    >
      {/* The actual box with dark background */}
      <div
        className={styles.tooltip}
        style={{
          position: 'fixed',
          left: tooltipX,
          top: tooltipY,
        }}
      >
        {interactionData.speciesLabel ? <TooltipRow label="species" value={interactionData.speciesLabel} /> : null}
        <TooltipRow label="gene" value={interactionData.xLabel} />
        <TooltipRow label="anatomy" value={interactionData.yLabel} />
        <TooltipRow label="value" value={String(interactionData.value)} />
        {interactionData.maxExpScore != null ? (
          <TooltipRow label="best descendant score" value={String(interactionData.maxExpScore)} />
        ) : null}
        {interactionData.bestDescendantHighlight ||
        PARENT_DESCENDANT_MARK_LABEL[interactionData.bestDescendantOfParent] ? (
          <TooltipRow
            label={
              interactionData.pathCue === 'star'
                ? 'star'
                : interactionData.pathCue === 'chevron'
                  ? 'chevron'
                  : 'triangle'
            }
            value={
              interactionData.bestDescendantHighlight ||
              PARENT_DESCENDANT_MARK_LABEL[interactionData.bestDescendantOfParent]
            }
          />
        ) : null}
        <TooltipRow label="expressed" value={String(interactionData.isExpressed)} />
      </div>
    </div>
  );
};

/* TypeScript specific
type TooltipRowProps = {
  label: string;
  value: string;
};
*/

const TooltipRow = ({ label, value }) => (
  // }: TooltipRowProps) => ( // TypeScript specific
  <div>
    <b>{label}</b>
    <span>: </span>
    <span>{value}</span>
  </div>
);

export default Tooltip;
