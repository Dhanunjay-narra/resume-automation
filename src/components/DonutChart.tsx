"use client";

import React from "react";

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

interface DonutChartProps {
  segments: DonutSegment[];
  centerValue: string | number;
  centerLabel?: string;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

/**
 * Lightweight, zero-dependency SVG donut chart tuned for our calm pastel theme.
 */
export function DonutChart({
  segments,
  centerValue,
  centerLabel,
  size = 84,
  strokeWidth = 10,
  className = "",
}: DonutChartProps) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);

  let cumulativeOffset = 0;

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        role="img"
        aria-label={segments
          .map((s) => `${s.label}: ${s.value}`)
          .join(", ")}
      >
        {/* Subtle base track */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#EDE2D5"
          strokeWidth={strokeWidth}
        />

        {total > 0 &&
          segments.map((segment) => {
            const safeVal = Math.max(0, segment.value);
            if (safeVal === 0) return null;
            const fraction = safeVal / total;
            const dashLength = fraction * circumference;
            const gap = total > safeVal ? Math.min(2, dashLength * 0.15) : 0;
            const offset = cumulativeOffset;
            cumulativeOffset += dashLength;

            return (
              <circle
                key={segment.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={segment.color}
                strokeWidth={strokeWidth}
                strokeDasharray={`${Math.max(0, dashLength - gap)} ${circumference}`}
                strokeDashoffset={-offset}
                strokeLinecap="butt"
                className="transition-[stroke-dasharray,stroke-dashoffset] duration-500 ease-out"
              >
                <title>{`${segment.label}: ${safeVal} (${Math.round(
                  fraction * 100
                )}%)`}</title>
              </circle>
            );
          })}
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
        <span className="text-sm font-semibold tabular-nums text-ink">
          {centerValue}
        </span>
        {centerLabel && (
          <span className="text-[10px] text-quiet-ink">{centerLabel}</span>
        )}
      </div>
    </div>
  );
}
