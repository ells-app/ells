"use client";

import type { ExportOut, ItemOut } from "@/lib/convert";
import { fmtCost, fmtTokens } from "@/lib/format";
import { ko } from "../copy/ko";

const ITEM_STATUS: Record<string, { text: string; tone: string }> = {
  pending: { text: ko.runSummaryPanel.itemStatusText, tone: "text-dim" },
  running: { text: ko.runSummaryPanel.itemStatusText2, tone: "text-ink" },
  completed: { text: ko.runSummaryPanel.itemStatusText3, tone: "text-ink" },
  failed: { text: ko.runSummaryPanel.itemStatusText4, tone: "text-ink" },
  rejected: { text: ko.runSummaryPanel.itemStatusText5, tone: "text-ink" },
};

export type SummaryTotals = { calls: number; tokensIn: number; tokensOut: number; costUsd: number };

/** "실행 요약": every item's final score, tries and whether it passed; the run's totals; the export files. */
export function RunSummaryPanel({
  items,
  exports,
  totals,
  onSelectItem,
  selectedItem,
}: {
  items: ItemOut[];
  exports: ExportOut[];
  totals: SummaryTotals;
  onSelectItem?: (index: number) => void;
  selectedItem?: number | null;
}) {
  if (items.length === 0 && exports.length === 0) return null;
  const ended = items.filter((i) => ["completed", "failed", "rejected"].includes(i.status)).length;
  const passed = items.filter((i) => i.passed).length;
  return (
    <section className="flex flex-col gap-3 text-xs" data-testid="run-summary">
      <h3 className="text-xs font-semibold text-dim">{ko.runSummaryPanel.runSummaryPanel}</h3>
      {items.length > 0 && (
        <>
          <p data-testid="summary-counts">{ko.runSummaryPanel.runSummaryPanel2(ended, items.length)}<span className="text-ink">{passed}</span>{ko.runSummaryPanel.runSummaryPanel3(ended - passed)}
          </p>
          <table className="w-full border-collapse text-left">
            <thead className="text-dim">
              <tr>
                <th className="py-1 pr-2 font-medium">{ko.runSummaryPanel.runSummaryPanel4}</th>
                <th className="py-1 pr-2 font-medium">{ko.runSummaryPanel.runSummaryPanel5}</th>
                <th className="py-1 pr-2 text-right font-medium">{ko.runSummaryPanel.runSummaryPanel6}</th>
                <th className="py-1 pr-2 text-right font-medium">{ko.runSummaryPanel.runSummaryPanel7}</th>
                <th className="py-1 font-medium">{ko.runSummaryPanel.runSummaryPanel8}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const st = ITEM_STATUS[i.status] ?? { text: i.status, tone: "text-dim" };
                return (
                  <tr
                    key={i.item_index}
                    data-testid={`summary-item-${i.item_index}`}
                    onClick={onSelectItem ? () => onSelectItem(i.item_index) : undefined}
                    className={`border-t border-line ${onSelectItem ? "cursor-pointer hover:bg-bg" : ""} ${selectedItem === i.item_index ? "bg-bg" : ""}`}
                    title={i.error ?? undefined}
                  >
                    <td className="max-w-28 truncate py-1 pr-2" title={i.label}>{i.label || `#${i.item_index + 1}`}</td>
                    <td className={`py-1 pr-2 ${st.tone}`}>{st.text}</td>
                    <td className="py-1 pr-2 text-right">{i.score != null ? i.score : "-"}</td>
                    <td className="py-1 pr-2 text-right">{i.attempts || "-"}</td>
                    <td className="py-1">
                      {["completed", "failed", "rejected"].includes(i.status) ? (
                        i.passed ? <span className="text-ink">{ko.runSummaryPanel.runSummaryPanel9}</span> : <span className="text-dim">✗</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {items.filter((i) => i.error).map((i) => (
            <p key={i.item_index} className="rounded-field border border-ink bg-tint-out px-2 py-1.5 text-on-tint-out" data-testid={`summary-error-${i.item_index}`}>
              {i.label || `#${i.item_index + 1}`}: {i.error}
            </p>
          ))}
        </>
      )}
      <p className="text-dim" data-testid="summary-totals">{ko.runSummaryPanel.runSummaryPanel10(totals.calls, fmtTokens(totals.tokensIn, totals.tokensOut), fmtCost(totals.costUsd))}
      </p>
      <div>
        <div className="mb-1 text-dim">{ko.runSummaryPanel.runSummaryPanel11}</div>
        {exports.length === 0 ? (
          <p className="text-dim">{ko.runSummaryPanel.runSummaryPanel12}</p>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="summary-exports">
            {exports.map((e) => (
              <li key={e.path} className="break-all">
                data/{e.path}, <span className="text-ink">{ko.runSummaryPanel.runSummaryPanel13(e.lines)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
