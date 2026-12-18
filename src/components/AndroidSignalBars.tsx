interface AndroidSignalBarsProps {
  bars: number;
  networkType?: string;
  activeColor?: string;
  inactiveColor?: string;
}

export function AndroidSignalBars({
  bars,
  networkType = '',
  activeColor = '#16A34A',
  inactiveColor = '#CBD5E1',
}: AndroidSignalBarsProps) {
  const clampedBars = Math.max(0, Math.min(4, Math.round(bars)));

  return (
    <div className="inline-flex items-end gap-1" aria-label={`${clampedBars} of 4 signal bars ${networkType}`}>
      {networkType && (
        <span
          className="text-[10px] font-bold leading-none"
          style={{ color: clampedBars > 0 ? activeColor : '#94A3B8' }}
        >
          {networkType}
        </span>
      )}
      <svg
        width="18"
        height="14"
        viewBox="0 0 18 14"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        {[1, 2, 3, 4].map((level, index) => {
          const heights = [4, 7, 10, 13];
          const h = heights[index];
          const x = index * 4.5;
          const y = 14 - h;
          return (
            <rect
              key={level}
              x={x}
              y={y}
              width="3"
              height={h}
              rx="1"
              fill={level <= clampedBars ? activeColor : inactiveColor}
            />
          );
        })}
      </svg>
    </div>
  );
}
