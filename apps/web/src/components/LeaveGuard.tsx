"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useGraphStore } from "@/store/graphStore";
import { askLeave, hasUnsaved, useLeaveStore } from "@/store/leaveStore";
import { Modal } from "./Modal";
import { ko } from "../copy/ko";

/** While the editor is up: every link out of it, the back button and closing the tab ask before unsaved changes are lost. */
export function LeaveGuard() {
  const router = useRouter();
  const open = useLeaveStore((s) => s.pending !== null);
  const { saveAndGo, discardAndGo, cancel } = useLeaveStore.getState();

  useEffect(() => {
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname || !hasUnsaved()) return;
      e.preventDefault();
      e.stopPropagation(); // the link must not run before the answer
      askLeave(() => router.push(url.pathname + url.search));
    };
    // The back button: while something is unsaved, a second history entry for this page sits on top, so that going
    // back stays here and can be asked about. (`history.state` is Next's own; passing it keeps the router in step.)
    let armed = false;
    let leaving = false;
    const arm = () => {
      if (armed || leaving || !hasUnsaved()) return;
      window.history.pushState(window.history.state, "", window.location.href);
      armed = true;
    };
    const back = () => {
      if (!armed) return;
      armed = false;
      if (!hasUnsaved()) return window.history.back(); // saved in the meantime: one step was only the extra entry
      arm();
      askLeave(() => {
        armed = false;
        leaving = true;
        if (window.history.length > 2) window.history.go(-2);
        else router.push("/graphs"); // nothing before the editor in this tab
      });
    };
    arm();
    const watch = useGraphStore.subscribe(arm);
    window.addEventListener("popstate", back);
    const unload = (e: BeforeUnloadEvent) => !leaving && hasUnsaved() && e.preventDefault();
    document.addEventListener("click", click, true);
    window.addEventListener("beforeunload", unload);
    return () => {
      document.removeEventListener("click", click, true);
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("popstate", back);
      watch();
      useLeaveStore.getState().cancel();
    };
  }, [router]);

  if (!open) return null;
  return (
    <Modal title={ko.leave.title} onClose={cancel} testId="leave-dialog">
      <button type="button" className="btn-quiet" data-testid="leave-cancel" onClick={cancel}>{ko.leave.cancel}</button>
      <button type="button" className="btn-secondary" data-testid="leave-discard" onClick={discardAndGo}>{ko.leave.discard}</button>
      <button type="button" className="btn-primary" data-testid="leave-save" onClick={() => void saveAndGo()}>{ko.leave.save}</button>
    </Modal>
  );
}
