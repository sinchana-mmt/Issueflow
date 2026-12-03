import { STATUS_LABEL } from "@/lib/constants";

type Slice = { status: string; count: number };

/*
  Status colours live in globals.css (--chart-*) so light and dark each get their
  own validated steps. Both sets pass the lightness band, chroma floor, CVD
  separation and normal-vision floor; the light set sits just under 3:1 against
  white, which is why every slice is also named in the legend and, when it is big
  enough, labelled on the chart itself.
*/
const COLOR: Record<string, string> = {
  OPEN: "var(--chart-open)",
  PENDING: "var(--chart-pending)",
  IN_PROGRESS: "var(--chart-progress)",
  CLOSED: "var(--chart-closed)",
};

const SIZE = 210;
const R = 92;
const CENTER = SIZE / 2;
const GAP = 2; // surface-coloured gap between neighbouring slices

function point(angle: number, radius: number) {
  const radians = ((angle - 90) * Math.PI) / 180;
  return [CENTER + radius * Math.cos(radians), CENTER + radius * Math.sin(radians)] as const;
}

function wedge(start: number, end: number) {
  const [x1, y1] = point(start, R);
  const [x2, y2] = point(end, R);
  const large = end - start > 180 ? 1 : 0;
  return `M ${CENTER} ${CENTER} L ${x1} ${y1} A ${R} ${R} 0 ${large} 1 ${x2} ${y2} Z`;
}

export function StatusPie({ slices }: { slices: Slice[] }) {
  const rows = slices.filter((row) => row.count > 0);
  const total = rows.reduce((sum, row) => sum + row.count, 0);

  if (total === 0) {
    return (
      <div className="rounded-xl border border-line bg-panel p-4 shadow-card">
        <h3 className="text-sm font-semibold">Issues by status</h3>
        <p className="mt-6 text-sm text-faint">No issues yet.</p>
      </div>
    );
  }

  // Each slice starts where the ones before it end, so the angles come from a
  // running total of the preceding counts rather than a mutable cursor.
  const drawn = rows.map((row, index) => {
    const before = rows.slice(0, index).reduce((sum, earlier) => sum + earlier.count, 0);
    const share = row.count / total;
    const start = (before / total) * 360;
    const end = start + share * 360;
    return { ...row, share, start, end, mid: (start + end) / 2 };
  });

  return (
    <div className="rounded-xl border border-line bg-panel p-4 shadow-card">
      <h3 className="text-sm font-semibold">Issues by status</h3>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="h-[210px] w-[210px] shrink-0"
          role="img"
          aria-label={`Issues by status. ${drawn.map((row) => `${STATUS_LABEL[row.status]} ${row.count}`).join(", ")}.`}
        >
          {drawn.length === 1 ? (
            <circle cx={CENTER} cy={CENTER} r={R} fill={COLOR[drawn[0].status]}>
              <title>{`${STATUS_LABEL[drawn[0].status]}: ${drawn[0].count} of ${total} (100%)`}</title>
            </circle>
          ) : (
            drawn.map((row) => (
              <path
                key={row.status}
                d={wedge(row.start, row.end)}
                fill={COLOR[row.status]}
                stroke="var(--panel)"
                strokeWidth={GAP}
                strokeLinejoin="round"
              >
                <title>{`${STATUS_LABEL[row.status]}: ${row.count} of ${total} (${Math.round(row.share * 100)}%)`}</title>
              </path>
            ))
          )}
          {/* Direct labels on slices with room for them. Percentages stay in a
              text ink, never the series colour. */}
          {drawn
            .filter((row) => row.share >= 0.08)
            .map((row) => {
              const [x, y] = point(row.mid, R * 0.62);
              return (
                <text
                  key={row.status}
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="fill-white text-[11px] font-semibold"
                  style={{ paintOrder: "stroke", stroke: "rgb(0 0 0 / 0.28)", strokeWidth: 2.5 }}
                >
                  {Math.round(row.share * 100)}%
                </text>
              );
            })}
        </svg>

        <ul className="min-w-[150px] space-y-2">
          {drawn.map((row) => (
            <li key={row.status} className="flex items-center gap-2 text-sm">
              <span
                className="h-3 w-3 shrink-0 rounded-[3px]"
                style={{ background: COLOR[row.status] }}
                aria-hidden
              />
              <span className="text-muted">{STATUS_LABEL[row.status]}</span>
              <span className="ml-auto tabular-nums font-medium">{row.count}</span>
              <span className="w-10 text-right tabular-nums text-xs text-faint">
                {Math.round(row.share * 100)}%
              </span>
            </li>
          ))}
          <li className="flex items-center gap-2 border-t border-line pt-2 text-sm">
            <span className="h-3 w-3 shrink-0" aria-hidden />
            <span className="text-muted">Total</span>
            <span className="ml-auto tabular-nums font-semibold">{total}</span>
            <span className="w-10" />
          </li>
        </ul>
      </div>
    </div>
  );
}
