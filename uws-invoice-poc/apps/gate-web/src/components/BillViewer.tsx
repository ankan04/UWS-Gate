import type { Field } from "@uws/domain";
import { useState } from "react";

/** The upright bill. Zooms to the detail being checked and marks it. */
export function BillViewer({ url, size, box, label }: { url: string; size: { width: number; height: number }; box?: Field["box"]; label: string }) {
  const [zoom, setZoom] = useState(true);
  // Scaling around the detail's own centre can never show past the edge of the page
  const style = box && { transformOrigin: `${(box.x + box.w / 2) * 100}% ${(box.y + box.h / 2) * 100}%`, transform: zoom ? "scale(2)" : undefined };
  return (
    <aside className="viewer" aria-label="The bill">
      <div className="viewer-bar">
        <span>{box ? label : "Whole bill"}</span>
        {box && <button type="button" className="quiet" onClick={() => setZoom(!zoom)}>{zoom ? "Show whole bill" : "Zoom to detail"}</button>}
        <a href={url} target="_blank" rel="noreferrer">Open full size</a>
      </div>
      <div className="viewer-page" style={{ aspectRatio: `${size.width} / ${size.height}`, "--ratio": size.width / size.height } as React.CSSProperties}>
        <div className="viewer-zoom" style={style}>
          <img src={url} alt="The bill being checked" />
          {box && <span className="mark" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />}
        </div>
      </div>
    </aside>
  );
}
