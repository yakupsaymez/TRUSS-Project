/** KPI mikro-izi: 96×24 px, son nokta işaretli. locked → düz kilit çizgisi (veri DOM'a yazılmaz). */
export default function Spark({ values, locked = false, tone = '' }) {
  const W = 96;
  const H = 24;
  if (locked || !values?.length) {
    return (
      <svg width={W} height={H} className="dx-spark is-lock" aria-hidden="true">
        <line x1="0" x2={W} y1={H / 2 + 0.5} y2={H / 2 + 0.5} />
      </svg>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const k = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (W - 4) + 2, H - 3 - ((v - min) / k) * (H - 6)]);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={W} height={H} className={`dx-spark ${tone}`} aria-hidden="true">
      <path d={pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')} />
      <rect x={lx - 2} y={ly - 2} width="4" height="4" />
    </svg>
  );
}
