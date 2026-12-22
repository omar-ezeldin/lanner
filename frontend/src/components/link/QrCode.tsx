import { useMemo } from 'react';
import { encode } from 'uqr';

/** A square code. Dark on white in both themes: phones look for exactly that. */
export function QrCode({ text, size }: { text: string; size: number }) {
  const { path, count } = useMemo(() => {
    const code = encode(text, { ecc: 'L', border: 0 });
    let d = '';
    code.data.forEach((row, y) => {
      // One stroke for neighbours, so no hairlines show between them
      for (let x = 0; x < row.length; x += 1) {
        if (!row[x]) continue;
        const from = x;
        while (row[x + 1]) x += 1;
        d += `M${from} ${y}h${x - from + 1}v1h-${x - from + 1}z`;
      }
    });
    return { path: d, count: code.size };
  }, [text]);
  return (
    <svg
      role="img"
      aria-label="Code to scan with your phone"
      width={size}
      height={size}
      viewBox={`0 0 ${count} ${count}`}
      shapeRendering="crispEdges"
    >
      <path d={path} fill="#0b0f0d" />
    </svg>
  );
}
