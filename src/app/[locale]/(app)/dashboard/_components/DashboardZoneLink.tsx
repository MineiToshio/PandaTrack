import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/styles";

export type DashboardZoneLinkProps = {
  href: string;
  label: string;
  /** Optional PostHog event fired on click (declarative, via the global click listener). */
  posthogEvent?: string;
  posthogProps?: Record<string, unknown>;
  className?: string;
};

/**
 * Small "see more" affordance linking a zone into its owning surface (e.g. orders).
 *
 * On touch the box itself is 44px tall (`min-h-11`), compact from `md` up. Resized rather than
 * expanded with a pseudo-element: in the activity and upcoming-payments zones the link sits 10px
 * under a list of tappable rows, and a pseudo reaching 13px up would take the bottom of the last
 * row (`docs/design/interface-patterns.md` §12, "A dense cluster is RESIZED, never expanded").
 */
export default function DashboardZoneLink({
  href,
  label,
  posthogEvent,
  posthogProps,
  className,
}: DashboardZoneLinkProps) {
  return (
    <Link
      href={href}
      data-ph-event={posthogEvent}
      data-ph-props={posthogProps ? JSON.stringify(posthogProps) : undefined}
      className={cn(
        "inline-flex min-h-11 items-center gap-1 underline-offset-4 hover:underline md:min-h-0",
        "[font-size:var(--text-caption)] [font-weight:var(--font-weight-medium-body)] [color:var(--accent)]",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
        className,
      )}
    >
      {label}
      <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
    </Link>
  );
}
