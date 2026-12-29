import { ko } from "../copy/ko";

/** "노선도 읽는 법": what each shape on the map means. */
const ITEMS: [string, string, React.ReactNode][] = [
  [ko.mapHelp.items, ko.mapHelp.items2,
    <path key="p" d="M8 24 V10 Q8 4 14 4 H46 Q52 4 52 10 V24" fill="none" stroke="var(--color-line-2)" strokeWidth="4" />],
  [ko.mapHelp.items3, ko.mapHelp.items4,
    <path key="p" d="M4 15 H16 Q22 15 22 8 H44 Q44 15 56 15 M16 15 Q22 15 22 22 H44 Q44 15 56 15" fill="none" stroke="var(--color-line-2)" strokeWidth="4" />],
  [ko.mapHelp.items5, ko.mapHelp.items6,
    <path key="p" d="M4 12 H30 Q38 12 38 20 V24 H48 M50 17 V30" fill="none" stroke="var(--color-dim)" strokeWidth="4" />],
  [ko.mapHelp.items7, ko.mapHelp.items8,
    <rect key="p" x="19" y="4" width="22" height="22" rx="3" fill="var(--color-surface)" stroke="var(--color-line-3)" strokeWidth="4" />],
  [ko.mapHelp.items9, ko.mapHelp.items10,
    <g key="p" fill="var(--color-surface)" stroke="var(--color-line-3)"><circle cx="30" cy="15" r="12" strokeWidth="3" /><circle cx="30" cy="15" r="6" strokeWidth="2.5" /></g>],
  [ko.mapHelp.items11, ko.mapHelp.items12,
    <path key="p" d="M4 15 H56" stroke="var(--color-outer)" strokeWidth="4" strokeDasharray="2 8" strokeLinecap="round" />],
];

export function MapHelp() {
  return (
    <details data-testid="map-help">
      <summary className="panel-title cursor-pointer">{ko.mapHelp.mapHelp}</summary>
      {ITEMS.map(([name, text, drawing]) => (
        <div key={name} className="mt-3 flex gap-2">
          <svg width="60" height="32" className="shrink-0" aria-hidden>{drawing}</svg>
          <div>
            <div className="text-[13.5px] font-bold">{name}</div>
            <p className="text-[12.5px] leading-relaxed text-dim">{text}</p>
          </div>
        </div>
      ))}
    </details>
  );
}
