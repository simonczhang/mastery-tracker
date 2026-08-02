import { useMemo } from "react";
import { formatDuration } from "../lib/format";

interface Props {
  hours: number;
  goalHours: number;
  color?: string;
  cells?: number;
}

/**
 * The goal rendered as territory. Each cell is an equal slice of the journey,
 * filling left to right — a percentage tells you a number, but 300 mostly-empty
 * squares tell you what 10,000 hours actually means.
 */
export default function MasteryGrid({ hours, goalHours, color = "#c9a227", cells = 600 }: Props) {
  const hoursPerCell = goalHours / cells;
  const exactCells = Math.max(0, hours / hoursPerCell);
  const fullCells = Math.min(Math.floor(exactCells), cells);
  const partialFill = exactCells - fullCells;

  const items = useMemo(
    () =>
      Array.from({ length: cells }, (_, i) => {
        const filled = i < fullCells;
        const frontier = i === fullCells && fullCells < cells;
        return { i, filled, frontier };
      }),
    [cells, fullCells],
  );

  return (
    <div style={{ "--cell": color } as React.CSSProperties}>
      <div className="mastery">
        {items.map(({ i, filled, frontier }) => (
          <div
            key={i}
            className={`mastery-cell${filled ? " filled" : ""}${
              frontier ? " frontier partial" : ""
            }`}
            style={
              {
                // Cap the stagger so the last cells don't wait seconds to appear.
                animationDelay: `${Math.min(i * 2, 1100)}ms`,
                ...(frontier ? { "--fill": `${(partialFill * 100).toFixed(1)}%` } : {}),
              } as React.CSSProperties
            }
            title={`${formatDuration(i * hoursPerCell * 3600)}–${formatDuration(
              (i + 1) * hoursPerCell * 3600,
            )}`}
          />
        ))}
      </div>

      <div className="mastery-legend">
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: color }} />
          <span className="label">{fullCells} banked</span>
        </div>
        <div className="legend-item">
          <span
            className="legend-swatch"
            style={{ background: "var(--panel-2)", outline: "1px solid var(--ember)" }}
          />
          <span className="label">You are here</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: "var(--panel-2)" }} />
          <span className="label">{cells - fullCells} to go</span>
        </div>
        <div className="legend-item">
          {/* Rounded hours make the legend contradict the goal — a 100 h goal
              reads "600 cells × 0.2 h" = 120 h. Hours and minutes divide evenly
              for every goal the app offers, so the arithmetic checks out. */}
          <span className="label">1 cell = {formatDuration(hoursPerCell * 3600)}</span>
        </div>
      </div>
    </div>
  );
}
