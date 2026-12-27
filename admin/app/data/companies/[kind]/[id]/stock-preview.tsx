"use client";

import { useState } from "react";
import ui from "./dashboard.module.css";

const ranges = ["1M", "3M", "6M", "YTD", "1Y", "5Y"];

export function StockPreview() {
  const [range, setRange] = useState("1Y");
  const phase = ranges.indexOf(range);
  const points = Array.from({ length: 141 }, (_, i) => {
    const y = 132 - i * 0.68 + 13 * Math.sin(i / 8 + phase) +
      8 * Math.cos(i / 3.4 + phase) + 4 * Math.sin(i * 1.7) + 3 * Math.cos(i * 3);
    return `${i * 5},${y.toFixed(2)}`;
  }).join(" ");
  return (
    <div className={ui.preview}>
      <svg viewBox="0 0 700 170" preserveAspectRatio="none" role="img"
        aria-label={`Illustrative ${range} chart. No company price history connected.`}>
        <defs>
          <linearGradient id="price-fill" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="#458bec" stopOpacity=".24" />
            <stop offset="1" stopColor="#458bec" stopOpacity=".02" />
          </linearGradient>
        </defs>
        <path d="M0 10H700 M0 50H700 M0 90H700 M0 130H700 M0 170H700" stroke="#e5ebf3" />
        <polygon points={`0,170 ${points} 700,170`} fill="url(#price-fill)" />
        <polyline points={points} fill="none" stroke="#316fc0" strokeWidth="2.4"
          strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div role="group" aria-label="Sample chart range">
        {ranges.map((item) => (
          <button key={item} aria-pressed={item === range} onClick={() => setRange(item)}>{item}</button>
        ))}
      </div>
    </div>
  );
}
