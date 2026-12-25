import { ROUTES } from "@/lib/constants";

export type NavItemId = "dashboard" | "stores" | "orders" | "deliveries" | "progress" | "settings";

export interface NavItem {
  id: NavItemId;
  pathSegment: string;
  href: (locale: string) => string;
  labelKey: string;
}

/** Where the header points when a route has no menu entry of its own. */
const ORDERS_NAV_ITEM: NavItem = {
  id: "orders",
  pathSegment: "orders",
  href: (locale) => `/${locale}${ROUTES.ordersPending}`,
  labelKey: "nav.purchases",
};

const NAV_ROUTE_ITEMS: NavItem[] = [
  ORDERS_NAV_ITEM,
  {
    id: "dashboard",
    pathSegment: "dashboard",
    href: (locale) => `/${locale}${ROUTES.dashboard}`,
    labelKey: "nav.dashboard",
  },
  {
    id: "deliveries",
    pathSegment: "deliveries",
    href: (locale) => `/${locale}${ROUTES.deliveriesAll}`,
    labelKey: "nav.deliveries",
  },
  { id: "stores", pathSegment: "stores", href: (locale) => `/${locale}${ROUTES.storesOpen}`, labelKey: "nav.stores" },
  {
    id: "progress",
    pathSegment: "progress",
    href: (locale) => `/${locale}${ROUTES.progress}`,
    labelKey: "nav.progress",
  },
  {
    id: "settings",
    pathSegment: "settings",
    href: (locale) => `/${locale}${ROUTES.settings}`,
    labelKey: "nav.settings",
  },
];

const PRIMARY_NAV_ITEM_IDS: NavItemId[] = ["orders", "dashboard", "deliveries", "stores", "progress"];

/** The daily sections a phone keeps one tap away; everything else stays behind "More". */
const BOTTOM_NAV_ITEM_IDS: NavItemId[] = ["orders", "dashboard", "deliveries", "stores"];

export type AdminNavItemId = "moderation" | "audit" | "imageIntake" | "progression";

/** Nested segment of the photo-quota console, composed onto `ROUTES.admin`. */
const ADMIN_IMAGE_INTAKE_SEGMENT = "/image-intake";

export interface AdminNavItem {
  id: AdminNavItemId;
  href: (locale: string) => string;
  /** Label key resolved against the `admin` namespace (all admin copy lives there, BR-02-01). */
  labelKey: string;
}

/**
 * The grouped "Administración" section rendered in the collector shell for administrators only.
 * It is presentation gated by `isAdmin`; `requireAdmin()` remains the real boundary (BR-02-05).
 */
const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  { id: "moderation", href: (locale) => `/${locale}${ROUTES.admin}`, labelKey: "nav.moderation" },
  {
    id: "imageIntake",
    href: (locale) => `/${locale}${ROUTES.admin}${ADMIN_IMAGE_INTAKE_SEGMENT}`,
    labelKey: "nav.imageIntake",
  },
  { id: "progression", href: (locale) => `/${locale}${ROUTES.adminProgression}`, labelKey: "nav.progression" },
  { id: "audit", href: (locale) => `/${locale}${ROUTES.adminAudit}`, labelKey: "nav.audit" },
];

export function getAdminNavItems(): AdminNavItem[] {
  return ADMIN_NAV_ITEMS;
}

/**
 * Returns the active admin nav item id for a pathname inside the admin space, or `undefined` when
 * the pathname is not an admin route. The audit route is nested, so it is matched before the
 * landing; any other `/admin/*` path highlights the moderation landing entry.
 */
export function getActiveAdminNavItemId(pathname: string): AdminNavItemId | undefined {
  const segments = pathname.split("/").filter(Boolean);
  const adminSegmentIndex = 1;
  if (segments[adminSegmentIndex] !== "admin") return undefined;
  if (segments[adminSegmentIndex + 1] === "audit") return "audit";
  if (segments[adminSegmentIndex + 1] === "image-intake") return "imageIntake";
  if (segments[adminSegmentIndex + 1] === "progression") return "progression";
  return "moderation";
}

/**
 * Visibility the collector controls. `Progreso` disappears from every nav surface at once while
 * "Ocultar mi progresión" is on, which is why the flag is read here rather than in each renderer:
 * a surface that forgot to ask would be the one that leaks the layer back in (`FR-12-38`).
 */
export type NavVisibilityOptions = {
  showProgression?: boolean;
};

function applyVisibility(items: NavItem[], options?: NavVisibilityOptions): NavItem[] {
  if (options?.showProgression === false) {
    return items.filter((item) => item.id !== "progress");
  }
  return items;
}

export function getPrivateAppNavItems(options?: NavVisibilityOptions): NavItem[] {
  return applyVisibility(
    NAV_ROUTE_ITEMS.filter((item) => PRIMARY_NAV_ITEM_IDS.includes(item.id)),
    options,
  );
}

export function getAllNavItems(options?: NavVisibilityOptions): NavItem[] {
  return applyVisibility([...NAV_ROUTE_ITEMS], options);
}

export function getBottomNavItems(): NavItem[] {
  return NAV_ROUTE_ITEMS.filter((item) => BOTTOM_NAV_ITEM_IDS.includes(item.id));
}

/**
 * False below the order and delivery lists and on the new store form: those screens keep their own
 * action bar at the bottom edge of a phone.
 */
export function isBottomNavRoute(pathname: string): boolean {
  const [, section, child] = pathname.split("/").filter(Boolean);
  if (child === undefined) return true;
  if (section === "orders" || section === "deliveries") return false;
  return !(section === "stores" && child === "new");
}

/**
 * Returns the path segment (single segment) for a private app pathname like "/es/dashboard" or "/en/stores".
 * Used to highlight active nav and to derive page title. Returns undefined if pathname does not match a known segment.
 */
export function getPrivateAppPathSegment(pathname: string): string | undefined {
  const segments = pathname.split("/").filter(Boolean);
  const segmentIndex = 1;
  if (segments.length <= segmentIndex) return undefined;
  const segment = segments[segmentIndex];
  const known = NAV_ROUTE_ITEMS.map((item) => item.pathSegment);
  return known.includes(segment) ? segment : undefined;
}

/** The menu entry to highlight, or `undefined` on a route without one (the admin space, for one). */
export function getActiveNavItemId(pathname: string): NavItemId | undefined {
  const segment = getPrivateAppPathSegment(pathname);
  return NAV_ROUTE_ITEMS.find((item) => item.pathSegment === segment)?.id;
}

/** The nav item that names the header. Routes without an entry of their own read as Orders. */
export function getActiveNavItem(pathname: string): NavItem {
  const activeId = getActiveNavItemId(pathname);
  return NAV_ROUTE_ITEMS.find((item) => item.id === activeId) ?? ORDERS_NAV_ITEM;
}
