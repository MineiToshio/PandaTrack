import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/styles";
import { figureLinkAnalytics } from "../_utils/dashboardLinks";

export type DashboardFigureLinkProps = {
  href: string;
  /** Which figure was opened, for analytics. */
  figure: string;
  /** Accessible name. It has to carry the visible amount. */
  label: string;
  className?: string;
  children: ReactNode;
};

/** An amount that opens the list it was added up from. It keeps the ink of the text around it. */
export default function DashboardFigureLink({ href, figure, label, className, children }: DashboardFigureLinkProps) {
  return (
    <Link
      href={href}
      aria-label={label}
      {...figureLinkAnalytics(figure)}
      className={cn(
        "underline decoration-[color:var(--accent)] decoration-1 underline-offset-4 hover:decoration-2",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
        className,
      )}
    >
      {children}
    </Link>
  );
}
