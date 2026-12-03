import { INSPECTION_ITEMS } from './inspectionClient.js';

const safeCoord = (v, fb = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};

const NEXT_STATE = Object.freeze({
  OK: 'KUSURLU',
  KUSURLU: 'KRITIK',
  KRITIK: 'OK',
});

function toneClassOf(state) {
  if (state === 'KRITIK') return 'is-sig';
  if (state === 'KUSURLU') return 'is-amb';
  return 'is-mute';
}

/**
 * OPUS-07 (BUG-13): CAR (KM şasi) ve MACH (SMH iş makinesi) teknik SVG ozaliti.
 * 8 etkileşimli bölge doğrudan zimmet_muayeneleri sütunlarına bağlanır;
 * tutanak yokken (values=null) tüm bölgeler 0 sahte kusurla nötr çizilir ve tüm koordinatlar Number.isFinite korumalıdır.
 */
export default function InspectBlueprintSvg({ isMachine = false, values = null, interactive = false, onToggleZone = null }) {
  const kind = isMachine ? 'MACH' : 'CAR';
  const hasRecord = values !== null && typeof values === 'object';

  const handleZoneActivate = (col) => {
    if (!interactive || typeof onToggleZone !== 'function') return;
    const cur = hasRecord && (values[col] === 'KUSURLU' || values[col] === 'KRITIK') ? values[col] : 'OK';
    onToggleZone(col, NEXT_STATE[cur] || 'KUSURLU');
  };

  return (
    <svg
      viewBox="0 0 220 320"
      className="dx-bp"
      role="img"
      data-testid="inspect-blueprint-svg"
      data-blueprint-kind={kind}
      aria-label={isMachine ? 'İş makinesi teknik üst ozaliti ve 8 muayene bölgesi' : 'Araç teknik şasi ozaliti ve 8 muayene bölgesi'}
    >
      <defs>
        <pattern id={`bpgrid-${kind}`} width="11" height="11" patternUnits="userSpaceOnUse">
          <path d="M11 0 H0 V11" className="bp-grid" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="220" height="320" fill={`url(#bpgrid-${kind})`} />

      {isMachine ? (
        <g className="bp-body">
          {/* Sol ve sağ palet yürüyüş takımları */}
          <rect x="20" y="124" width="34" height="156" />
          <rect x="166" y="124" width="34" height="156" />
          {[0, 1, 2, 3, 4, 5, 6].map((i) => {
            const y = safeCoord(136 + i * 22, 136);
            return (
              <g key={i}>
                <line x1="20" x2="54" y1={y} y2={y} />
                <line x1="166" x2="200" y1={y} y2={y} />
              </g>
            );
          })}
          {/* Üst kule, ROPS operatör kabini ve karşı ağırlık */}
          <rect x="56" y="132" width="108" height="132" />
          <rect x="64" y="142" width="44" height="62" />
          <rect x="74" y="266" width="72" height="24" />
          <circle cx="110" cy="198" r="24" />
          {/* Hidrolik bom, arm ve kazıcı kova */}
          <path d="M102 132 L102 58 M118 132 L118 58 M110 132 L110 52" />
          <path d="M84 18 H136 L130 54 H90 Z" />
          <line x1="88" x2="132" y1="28" y2="28" />
        </g>
      ) : (
        <g className="bp-body">
          {/* Çekici / kamyon ön kupa, cam ve şasi kolları */}
          <path d="M54 16 H166 L174 38 V96 H46 V38 Z" />
          <rect x="62" y="42" width="96" height="36" />
          <rect x="42" y="102" width="136" height="192" />
          <line x1="82" x2="82" y1="102" y2="294" />
          <line x1="138" x2="138" y1="102" y2="294" />
          <line x1="42" x2="178" y1="150" y2="150" />
          <line x1="42" x2="178" y1="204" y2="204" />
          <line x1="42" x2="178" y1="254" y2="254" />
          {/* 6 tekerlek / aks grubu */}
          {[
            [28, 50],
            [178, 50],
            [28, 206],
            [178, 206],
            [28, 248],
            [178, 248],
          ].map(([rx, ry]) => (
            <rect key={`${rx}-${ry}`} x={safeCoord(rx)} y={safeCoord(ry)} width="14" height="32" />
          ))}
        </g>
      )}

      {INSPECTION_ITEMS.map((item) => {
        const [rawX, rawY] = isMachine ? item.machPos : item.carPos;
        const cx = safeCoord(rawX, 110);
        const cy = safeCoord(rawY, 160);
        const rawState = hasRecord ? values[item.col] : null;
        const state = rawState === 'KRITIK' || rawState === 'KUSURLU' ? rawState : hasRecord ? 'OK' : 'NEUTRAL';
        const isDefect = state === 'KRITIK' || state === 'KUSURLU';
        const label = isMachine ? item.machLabel : item.carLabel;
        const stateText = state === 'KRITIK' ? 'KRİTİK' : state === 'KUSURLU' ? 'KUSURLU' : state === 'OK' ? 'SAĞLAM' : 'Kayıt yok';

        return (
          <g
            key={item.col}
            className={`bp-mk ${isDefect ? toneClassOf(state) : ''}`}
            transform={`translate(${cx} ${cy})`}
            data-testid={`blueprint-zone-${item.col}`}
            data-zone-state={state}
            role={interactive ? 'button' : undefined}
            tabIndex={interactive ? 0 : undefined}
            aria-label={`${item.no}. ${label}: ${stateText}`}
            style={interactive ? { cursor: 'pointer' } : undefined}
            onClick={interactive ? () => handleZoneActivate(item.col) : undefined}
            onKeyDown={
              interactive
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleZoneActivate(item.col);
                    }
                  }
                : undefined
            }
          >
            <title>{`${item.no}. ${label} — ${stateText}`}</title>
            <circle r={isDefect ? 10 : 8} style={!isDefect ? { opacity: hasRecord ? 0.78 : 0.45 } : undefined} />
            <text y="3.5" textAnchor="middle">
              {item.no}
            </text>
          </g>
        );
      })}

      <text x="8" y="312" className="bp-t">
        {isMachine ? 'İŞ MAKİNESİ TEKNİK OZALİTİ (SMH)' : 'ARAÇ ŞASİ / GÖVDE OZALİTİ (KM)'}
      </text>
    </svg>
  );
}
