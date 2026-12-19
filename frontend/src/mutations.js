// Chronicle/history narration, kept in static/clientlogic.js for the no-build pages.
import "../../static/clientlogic.js";

const shared = globalThis.EnfoldedClient;
export const scaleActLine = shared.scaleActLine;
export const causalNoticeLine = shared.causalNoticeLine;

export function mutationLine(mutation) {
  return shared.mutationLine(mutation);
}

export function describeMutation(mutation) {
  return shared.describeMutation(mutation);
}

export function describeChronicleEntry(mutation) {
  return shared.describeChronicleEntry(mutation);
}

// The chronicle stores times in UTC ("2026-12-19 16:40:02"). Shown as the
// reader's own month, day and minute, in the same short shape.
export function localWhen(at) {
  const stamp = typeof at === "string" ? new Date(at.replace(" ", "T").replace(/(\.\d+)?$/, "") + "Z") : null;
  if (!stamp || Number.isNaN(stamp.getTime())) return (at || "").slice(5, 16);
  const two = n => String(n).padStart(2, "0");
  return `${two(stamp.getMonth() + 1)}-${two(stamp.getDate())} ${two(stamp.getHours())}:${two(stamp.getMinutes())}`;
}
