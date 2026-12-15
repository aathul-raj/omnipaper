/** A tiny attention-over-time line. Pure SVG, no client JS. */
export function Sparkline({ points, width = 72, height = 18 }: { points: number[]; width?: number; height?: number }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = width / (points.length - 1);
  const d = points
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(height - 2 - ((v - min) / span) * (height - 4)).toFixed(1)}`)
    .join(' ');
  const last = points[points.length - 1];
  const lastY = height - 2 - ((last - min) / span) * (height - 4);
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={width} cy={lastY} r="1.8" fill="currentColor" transform="translate(-1.5,0)" />
    </svg>
  );
}
