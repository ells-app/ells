/** The searchable "add a station" list and where a new station lands. */
import { CARD_STEP, clearSpot } from "./cardPlaces";
import { PALETTE, type PaletteEntry } from "./catalog";
import { ko } from "../copy/ko";

export const STATION_GROUPS = [
  ["session", ko.addStation.stationGroups, ""],
  ["control", ko.addStation.stationGroups2, ""],
  ["stage", ko.team.learningGroup, ko.addStation.stationGroups4],
] as const;

/** Entries whose name or group contains every word typed. */
export function searchStations(query: string): PaletteEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return PALETTE.filter((p) => {
    const group = STATION_GROUPS.find(([id]) => id === p.group)![1];
    const haystack = `${p.id} ${p.title} ${p.label} ${group}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

/** A card place that covers nothing: right of `from`, or below everything. */
export function freeSpot(places: { id: string; position: { x: number; y: number } }[], from?: string): { x: number; y: number } {
  const source = places.find((p) => p.id === from);
  const taken = places.map((p) => p.position);
  if (source) return clearSpot({ x: source.position.x + CARD_STEP.x, y: source.position.y }, taken);
  if (!places.length) return { x: 0, y: 0 };
  return { x: Math.min(...taken.map((p) => p.x)), y: Math.max(...taken.map((p) => p.y)) + CARD_STEP.y };
}
