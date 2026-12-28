/** A vehicle number, drawn like the yellow plate on a commercial truck. */
export function Plate({ number }: { number: string | null }) {
  if (!number) return <span className="no-plate">No vehicle number</span>;
  const parts = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/.exec(number);
  return <span className="plate">{parts ? parts.slice(1).filter(Boolean).join(" ") : number}</span>;
}
