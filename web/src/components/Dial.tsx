import { formatPercent } from "../lib/format";

interface Props {
  percent: number;
  live?: boolean;
  size?: number;
}

/** A compact chronograph sub-dial. Reads at a glance, no axis labels needed. */
export default function Dial({ percent, live = false, size = 54 }: Props) {
  const stroke = 3;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  // Sub-1% progress still deserves a visible tick, or year one looks like zero.
  const shown = percent > 0 ? Math.max(percent, 0.6) : 0;
  const offset = circumference * (1 - Math.min(shown, 100) / 100);

  return (
    <div className="dial-wrap" style={{ width: size, height: size }}>
      <svg className="dial" width={size} height={size} aria-hidden="true">
        <circle className="dial-track" cx={size / 2} cy={size / 2} r={r} />
        <circle
          className={`dial-arc${live ? " live" : ""}`}
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="dial-pct">{formatPercent(percent)}</span>
    </div>
  );
}
