"use client";

import { useMemo } from "react";
import QRCode from "qrcode";

interface DemoUpiQrCodeProps {
  payload: string;
  size?: number;
}

/**
 * Renders a real ISO-18004 QR SVG for the non-payable demo payload so the
 * code looks crisp and authentic while never encoding a real `upi://pay` URI.
 */
export function DemoUpiQrCode({ payload, size = 224 }: DemoUpiQrCodeProps) {
  const { modulesSize, activeCells } = useMemo(() => {
    const safePayload =
      payload.startsWith("upi:") || payload.startsWith("UPI:")
        ? `AWAAZ-DUKAAN-DEMO-NONPAYABLE|${payload}`
        : payload;
    const qr = QRCode.create(safePayload, { errorCorrectionLevel: "M" });
    const dim = qr.modules.size;
    const cells: Array<{ x: number; y: number }> = [];
    for (let row = 0; row < dim; row += 1) {
      for (let col = 0; col < dim; col += 1) {
        if (qr.modules.get(row, col)) {
          cells.push({ x: col, y: row });
        }
      }
    }
    return { modulesSize: dim, activeCells: cells };
  }, [payload]);

  const quietZone = 2;
  const viewDim = modulesSize + quietZone * 2;

  return (
    <div
      className="inline-flex flex-col items-center rounded-3xl border-2 border-slate-200 bg-white p-4 shadow-sm"
      data-testid="demo-upi-qr-container"
      data-qr-payload={payload}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${viewDim} ${viewDim}`}
        role="img"
        aria-label="Simulated Demo UPI QR Code"
        shapeRendering="crispEdges"
        className="h-52 w-52 sm:h-56 sm:w-56"
      >
        <rect
          x={0}
          y={0}
          width={viewDim}
          height={viewDim}
          fill="#ffffff"
        />
        {activeCells.map((cell) => (
          <rect
            key={`${cell.x}-${cell.y}`}
            x={cell.x + quietZone}
            y={cell.y + quietZone}
            width={1}
            height={1}
            fill="#0f172a"
          />
        ))}
      </svg>
      <div className="mt-2 flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-bold tracking-wide text-slate-600">
        <span>NON-PAYABLE DEMO QR</span>
      </div>
    </div>
  );
}
