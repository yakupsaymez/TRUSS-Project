/** KPI mikro-izi: 96×24 px, son nokta işaretli. locked / boş / tek nokta zırhlı (0 NaN). */
export default function Spark({ values, locked = false, tone = '' }) {
  const W = 96;
  const H = 24;
  const finite = Array.isArray(values) ? values.filter((v) => Number.isFinite(v)) : [];
  if (locked || finite.length === 0) {
    return (
      <svg width={W} height={H} className="dx-spark is-lock" aria-hidden="true">
        <line x1="0" x2={W} y1={H / 2 + 0.5} y2={H / 2 + 0.5} />
      </svg>
    );
  }
  if (finite.length === 1) {
    const midY = H / 2 + 0.5;
    return (
      <svg width={W} height={H} className={`dx-spark ${tone}`} aria-hidden="true">
        <line x1="2" x2={W - 2} y1={midY} y2={midY} />
        <rect x={W - 4} y={midY - 2} width="4" height="4" />
      </svg>
    );
  }
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const k = max - min || 1;
  const pts = finite.map((v, i) => [
    (i / (finite.length - 1)) * (W - 4) + 2,
    H - 3 - ((v - min) / k) * (H - 6),
  ]);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={W} height={H} className={`dx-spark ${tone}`} aria-hidden="true">
      <path d={pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')} />
      <rect x={(lx - 2).toFixed(1)} y={(ly - 2).toFixed(1)} width="4" height="4" />
    </svg>
  );
}
