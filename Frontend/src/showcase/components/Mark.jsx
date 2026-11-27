export default function Mark({ size = 28 }) {
  return (
    <svg width={size * 1.6} height={size} viewBox="0 0 48 30" aria-hidden="true" className="mark">
      <path d="M2 26 H46 M8 4 H40" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="square" />
      <path d="M2 26 L8 4 L16 26 L24 4 L32 26 L40 4 L46 26" stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="miter" />
      <rect x="22" y="2" width="4" height="4" fill="var(--sodium)" />
    </svg>
  );
}
