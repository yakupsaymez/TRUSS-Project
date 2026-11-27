import React from 'react';
import { cn } from '@/lib/utils';

export default function StackedBarSvgPlaceholder({
  data = [],
  primaryKey,
  secondaryKey,
  primaryLabel = 'Yakıt',
  secondaryLabel = 'Bakım',
  primaryColor = 'var(--chart-1)',
  secondaryColor = 'var(--chart-3)',
  targetValue = 0,
  formatTick = (v) => String(v),
  ariaLabel = 'Maliyet karşılaştırma grafiği',
  className,
}) {
  const rows = Array.isArray(data) ? data : [];
  const width = 640;
  const height = 220;
  const padLeft = 56;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const target = Number(targetValue) > 0 ? Number(targetValue) : 0;
  const maxVal = Math.max(
    1,
    target,
    ...rows.map((r) => (Number(r?.[primaryKey]) || 0) + (Number(r?.[secondaryKey]) || 0))
  );

  const slotW = rows.length > 0 ? plotW / rows.length : plotW;
  const barW = Math.max(12, Math.min(42, slotW * 0.56));
  const toY = (val) => padTop + plotH - Math.min(1, Math.max(0, val / maxVal)) * plotH;

  return (
    <div data-slot="svg-chart" className={cn('w-full', className)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
        className="h-full w-full select-none overflow-visible"
      >
        {[0, 0.5, 1].map((ratio) => {
          const val = maxVal * ratio;
          const y = toY(val);
          return (
            <g key={ratio}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="var(--border)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fill="var(--muted-foreground)"
                fontSize="11"
                className="font-mono tabular-nums"
              >
                {formatTick(val)}
              </text>
            </g>
          );
        })}

        {rows.map((row, idx) => {
          const v1 = Math.max(0, Number(row?.[primaryKey]) || 0);
          const v2 = Math.max(0, Number(row?.[secondaryKey]) || 0);
          const h1 = (v1 / maxVal) * plotH;
          const h2 = (v2 / maxVal) * plotH;
          const x = padLeft + idx * slotW + (slotW - barW) / 2;
          const y1 = padTop + plotH - h1;
          const y2 = y1 - h2;
          const label = String(row?.label ?? '');

          return (
            <g key={`${label}-${idx}`}>
              <title>{`${label} — ${primaryLabel}: ${formatTick(v1)} | ${secondaryLabel}: ${formatTick(v2)}`}</title>
              {h1 > 0 && <rect x={x} y={y1} width={barW} height={h1} fill={primaryColor} />}
              {h2 > 0 && <rect x={x} y={y2} width={barW} height={h2} fill={secondaryColor} />}
              <text
                x={x + barW / 2}
                y={height - 8}
                textAnchor="middle"
                fill="var(--muted-foreground)"
                fontSize="11"
              >
                {label}
              </text>
            </g>
          );
        })}

        {target > 0 && (
          <line
            x1={padLeft}
            y1={toY(target)}
            x2={width - padRight}
            y2={toY(target)}
            stroke="var(--primary)"
            strokeDasharray="4 4"
            strokeWidth="1.5"
          />
        )}
      </svg>
    </div>
  );
}
