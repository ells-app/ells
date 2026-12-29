"use client";

import { useHelp, type Check } from "./PcStatus";
import { tx } from "../copy";

const card = { fill: "var(--color-surface)", strokeWidth: 2, rx: 9 } as const;
const stop = { fill: "var(--color-surface)", strokeWidth: 3 } as const;

const STEPS = [
  {
    title: tx.home.step1, what: tx.home.step1What, art: (
      <>
        <rect x="45" y="22" width="70" height="44" stroke="var(--color-ink)" {...card} />
        <circle cx="45" cy="44" r="5" stroke="var(--color-line-3)" {...stop} />
        <rect x="55" y="32" width="34" height="6" rx="3" fill="var(--color-ink)" />
        <rect x="55" y="44" width="46" height="4" rx="2" fill="var(--color-line)" />
        <rect x="55" y="52" width="38" height="4" rx="2" fill="var(--color-line)" />
      </>
    ),
  },
  {
    title: tx.home.step2, what: tx.home.step2What, art: (
      <>
        <rect x="6" y="28" width="44" height="32" stroke="var(--color-line)" {...card} />
        <rect x="110" y="28" width="44" height="32" stroke="var(--color-line)" {...card} />
        <path d="M50 44 H110" stroke="var(--color-line-2)" strokeWidth="6" />
        <circle cx="50" cy="44" r="5" stroke="var(--color-line-2)" {...stop} />
        <circle cx="110" cy="44" r="5" stroke="var(--color-line-2)" {...stop} />
      </>
    ),
  },
  {
    title: tx.home.step3, what: tx.home.step3What, art: (
      <>
        <path d="M10 44 H150" stroke="var(--color-line)" strokeWidth="6" strokeLinecap="round" />
        <path d="M10 44 H96" stroke="var(--color-line-3)" strokeWidth="6" strokeLinecap="round" />
        {[20, 58].map((cx) => <circle key={cx} cx={cx} cy="44" r="6" stroke="var(--color-line-3)" {...stop} />)}
        <circle cx="96" cy="44" r="9" fill="var(--color-ink)" stroke="var(--color-surface)" strokeWidth="3" />
        <circle cx="134" cy="44" r="6" stroke="var(--color-line)" {...stop} />
      </>
    ),
  },
];

/** Nothing made yet: what this is, how to begin, and whether the PC is ready. */
export function FirstRun({ checks, onTutorial, onExample }: { checks: Check[]; onTutorial: () => void; onExample: () => void }) {
  const help = useHelp();
  return (
    <div className="mx-auto w-full max-w-[1000px] px-8 py-14" data-testid="home-first">
      <h1 className="text-3xl font-black leading-snug tracking-tight">{tx.home.intro}</h1>
      <p className="mt-2.5 text-[15px] leading-relaxed text-dim">{tx.home.intro2}</p>
      <div className="mt-5 flex gap-2.5">
        <button type="button" className="btn-primary !min-h-11 !px-6 !text-[15px]" data-testid="first-tutorial" onClick={onTutorial}>{tx.home.startTutorial}</button>
        <button type="button" className="btn-secondary !min-h-11 !px-5 !text-[15px]" data-testid="first-example" onClick={onExample}>{tx.home.startExample}</button>
      </div>
      <ul className="mt-10 grid grid-cols-3 gap-4">
        {STEPS.map((s) => (
          <li key={s.title} className="card px-5 py-4">
            <svg aria-hidden viewBox="0 0 160 88" className="h-22 w-full">{s.art}</svg>
            <p className="mt-3 text-[15px] font-bold">{s.title}</p>
            <p className="mt-1.5 text-[13px] leading-relaxed text-dim">{s.what}</p>
          </li>
        ))}
      </ul>
      <section className="card mt-5 px-6 pb-1.5 pt-4">
        <div className="flex flex-wrap items-baseline gap-x-2.5">
          <h2 className="mb-2 text-[15px] font-bold">{tx.home.beforeTitle}</h2>
          <span className="text-[13px] text-dim">{tx.home.beforeNote}</span>
        </div>
        {checks.map((c) => (
          <div key={c.key} className="flex items-center gap-2.5 border-t border-line py-2.5 text-sm" data-testid={`check-${c.key}`} data-ok={String(c.ok)}>
            <svg aria-hidden width="18" height="18" viewBox="0 0 18 18">
              <circle cx="9" cy="9" r="8" fill={c.ok ? "var(--color-line-1)" : "var(--color-line-2)"} />
              <path d={c.ok ? "M5 9.5 L8 12 L13 6.5" : "M9 5 V10 M9 13 V13.2"} stroke="var(--color-surface)" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="font-medium">{c.name}</span>
            <span className="text-dim">{c.value}</span>
            {c.how && <button type="button" className="ml-auto text-[13px] font-medium underline" data-testid={`how-${c.key}`} onClick={() => help.show(c)}>{c.how}</button>}
          </div>
        ))}
      </section>
      {help.dialog}
    </div>
  );
}
