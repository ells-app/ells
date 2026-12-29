import Link from "next/link";
import type { ReactNode } from "react";
import { HeaderStatus } from "./HeaderStatus";
import { Logo } from "./Logo";
import { ThemeMenu } from "./ThemeMenu";
import { ko } from "../copy/ko";

const MENU = [
  { key: "graphs", href: "/graphs", label: ko.appHeader.menuLabel },
  { key: "runs", href: "/runs", label: ko.appHeader.menuLabel2 },
] as const;

/** Every screen: the name, the two places, then what the screen itself shows (status text left, actions right). */
export function AppHeader({ current, children, actions }: { current?: (typeof MENU)[number]["key"]; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex min-h-14 shrink-0 items-center gap-x-5 border-b border-line bg-surface px-6 py-2">
      <Link href="/" className="flex shrink-0 items-center gap-1.5 text-[19px] leading-none font-black tracking-[-0.04em]" data-testid="home-link">
        <Logo />
        ells
      </Link>
      <nav className="flex shrink-0 gap-4 whitespace-nowrap text-sm">
        {MENU.map((m) => (
          <Link key={m.key} href={m.href} aria-current={current === m.key ? "page" : undefined} data-testid={`nav-${m.key}`}
            className={current === m.key ? "font-bold text-ink" : "text-dim hover:text-ink"}>
            {m.label}
          </Link>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 items-center gap-x-3">{children}</div>
      <HeaderStatus />
      <ThemeMenu />
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
