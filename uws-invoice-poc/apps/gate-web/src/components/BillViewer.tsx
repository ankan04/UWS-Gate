import type { Field } from "@uws/domain";
import { useEffect, useState } from "react";

/** The upright bill. Zooms to the detail being checked and marks it. */
export function BillViewer({ url, sizes, page = 1, box, label }: { url: string; sizes: { width: number; height: number }[]; page?: number; box?: Field["box"]; label: string }) {
  const [zoom, setZoom] = useState(true);
  // The guard can leaf through the pages; checking a detail goes to its page
  const [shown, setShown] = useState(page);
  useEffect(() => setShown(page), [page, box]);
  if (shown !== page) box = undefined;
  const size = sizes[shown - 1], src = `${url}?page=${shown}`;
  // Scaling around the detail's own centre can never show past the edge of the page
  const style = box && { transformOrigin: `${(box.x + box.w / 2) * 100}% ${(box.y + box.h / 2) * 100}%`, transform: zoom ? "scale(2)" : undefined };
  return (
    <aside className="viewer" aria-label="The bill">
      <div className="viewer-bar">
        <span>{box ? label : sizes.length > 1 ? `Page ${shown} of ${sizes.length}` : "Whole bill"}</span>
        {sizes.length > 1 && <><button type="button" className="quiet" disabled={shown === 1} onClick={() => setShown(shown - 1)}>Previous page</button><button type="button" className="quiet" disabled={shown === sizes.length} onClick={() => setShown(shown + 1)}>Next page</button></>}
        {box && <button type="button" className="quiet" onClick={() => setZoom(!zoom)}>{zoom ? "Show whole bill" : "Zoom to detail"}</button>}
        <a href={src} target="_blank" rel="noreferrer">Open full size</a>
      </div>
      <div className="viewer-page" style={{ aspectRatio: `${size.width} / ${size.height}`, "--ratio": size.width / size.height } as React.CSSProperties}>
        <div className="viewer-zoom" style={style}>
          <img src={src} alt="The bill being checked" />
          {box && <span className="mark" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />}
        </div>
      </div>
    </aside>
  );
}
