"use client";

import { useEffect, useState } from "react";
import { api, downloadUrl } from "@/lib/api";
import type { ResultDocument } from "@/lib/convert";
import { markdownBlocks, inlineParts, withoutTitle, type Block } from "@/lib/markdown";
import { ko } from "../copy/ko";

function Inline({ text }: { text: string }) {
  return (
    <>
      {inlineParts(text).map((p, i) =>
        p.kind === "bold" ? <strong key={i}>{p.text}</strong> : p.kind === "code" ? <code key={i} className="rounded bg-bg px-1 text-[0.92em]">{p.text}</code> : <span key={i}>{p.text}</span>,
      )}
    </>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case "heading":
      return <h3 className={block.level <= 2 ? "mt-2 text-lg font-black" : "mt-1 text-base font-bold"}><Inline text={block.text} /></h3>;
    case "code":
      return <pre className="overflow-x-auto rounded-field bg-bg p-3 text-[13px]">{block.text}</pre>;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List className={`flex flex-col gap-1 pl-5 ${block.ordered ? "list-decimal" : "list-disc"}`}>
          {block.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}
        </List>
      );
    }
    case "table":
      return (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={i} className={i === 0 ? "font-bold" : ""}>
                  {row.map((cell, j) => <td key={j} className="border border-line px-2 py-1 align-top"><Inline text={cell} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return <p className="whitespace-pre-wrap"><Inline text={block.text} /></p>;
  }
}

export function Markdown({ text, under }: { text: string; under?: string }) {
  return (
    <div className="flex flex-col gap-3 leading-relaxed [overflow-wrap:anywhere]">
      {withoutTitle(markdownBlocks(text), under).map((b, i) => <BlockView key={i} block={b} />)}
    </div>
  );
}

/** The result of a team run as documents: one at a time, with copy and download. */
export function Documents({ runId, documents }: { runId: string; documents: ResultDocument[] }) {
  const [at, setAt] = useState(0);
  const [copied, setCopied] = useState(false);
  const doc = documents[Math.min(at, documents.length - 1)];
  if (!doc) return null;
  const many = documents.length > 1;
  const item = many ? doc.item_index : undefined;
  const copy = () => void navigator.clipboard.writeText(doc.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  return (
    <section className="card flex flex-col gap-4 p-6" data-testid="documents" aria-label={ko.team.result}>
      {many && (
        <div className="flex flex-wrap gap-1.5 border-b border-line pb-3" role="tablist" aria-label={ko.team.items}>
          {documents.map((d, i) => (
            <button key={d.item_index} type="button" role="tab" aria-selected={i === at}
              className={`max-w-56 truncate rounded-field border px-2.5 py-1 text-[13px] ${i === at ? "border-ink font-bold text-ink" : "border-line text-dim hover:text-ink"}`}
              onClick={() => setAt(i)}>
              {d.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-xl font-black">{doc.title}</h2>
        <button type="button" className="btn-secondary" data-testid="copy-document" onClick={copy}>{copied ? ko.team.copied : ko.team.copy}</button>
        <a className="btn-secondary" data-testid="download-md" href={downloadUrl(runId, "md", item)}>{ko.team.saveMd}</a>
        <a className="btn-secondary" data-testid="download-docx" href={downloadUrl(runId, "docx", item)}>{ko.team.saveDocx}</a>
        {many && <a className="btn-primary" data-testid="download-all" href={downloadUrl(runId, "docx")}>{ko.team.saveAll(ko.team.count(documents.length))}</a>}
      </div>
      <Markdown text={doc.text} under={doc.title} />
    </section>
  );
}

/** A run's documents once it has any; asked again whenever `version` changes (the run moved on). */
export function useDocuments(runId: string | null, version: string): ResultDocument[] {
  const [got, setGot] = useState<{ runId: string; documents: ResultDocument[] } | null>(null);
  useEffect(() => {
    if (!runId) return;
    let alive = true;
    api.documents(runId).then((documents) => alive && setGot({ runId, documents })).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [runId, version]);
  return got && got.runId === runId ? got.documents : [];
}
