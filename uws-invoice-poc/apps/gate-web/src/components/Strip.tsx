import type { Field } from "@uws/domain";
import type { ScanResponse } from "../api";

/** The part of the photo a value came from, enlarged. For phones, where the whole bill does not fit beside the form. */
export function Strip({ box, scan }: { box: NonNullable<Field["box"]>; scan: ScanResponse }) {
  const { width, height } = scan.photoSize;
  const pad = 0.6 * box.h * height;
  const x = Math.max(0, box.x * width - pad * 2), y = Math.max(0, box.y * height - pad);
  const w = Math.min(width - x, box.w * width + pad * 4), h = Math.min(height - y, box.h * height + pad * 2);
  return (
    <svg className="strip" viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label="This detail on the bill">
      <image href={scan.photoUrl} width={width} height={height} />
    </svg>
  );
}
