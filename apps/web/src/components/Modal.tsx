"use client";

import { useEffect, type ReactNode } from "react";

/** A question in the middle of the screen; Esc is the same as giving up. */
export function Modal({ title, children, onClose, testId }: { title: string; children: ReactNode; onClose: () => void; testId: string }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-scrim p-4">
      <div role="alertdialog" aria-modal="true" aria-label={title} data-testid={testId} className="card w-full max-w-md p-6">
        <p className="text-base font-black">{title}</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">{children}</div>
      </div>
    </div>
  );
}
