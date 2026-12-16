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
