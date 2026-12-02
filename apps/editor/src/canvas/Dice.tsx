/** A die showing five, drawn rather than typed: the ⚄ character isn't in the editor's fonts, and some systems have no fallback for it. */
export function Dice({ className }: { className?: string }) {
  const dots = [[5, 5], [11, 5], [8, 8], [5, 11], [11, 11]];
  return (
    <svg className={className} viewBox="0 0 16 16" width="1em" height="1em" aria-hidden="true" focusable="false">
      <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {dots.map(([cx, cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.25" fill="currentColor" />)}
    </svg>
  );
}
