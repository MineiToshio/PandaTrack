import { describe, expect, it } from "vitest";
import {
  getActiveAdminNavItemId,
  getActiveNavItem,
  getActiveNavItemId,
  getAdminNavItems,
  getAllNavItems,
  getBottomNavItems,
  isBottomNavRoute,
  getPrivateAppNavItems,
  getPrivateAppPathSegment,
} from "../navigationConfig";

describe("getPrivateAppPathSegment", () => {
  it("returns the second segment when it is a known private app segment", () => {
    expect(getPrivateAppPathSegment("/es/dashboard")).toBe("dashboard");
    expect(getPrivateAppPathSegment("/en/stores")).toBe("stores");
    expect(getPrivateAppPathSegment("/es/orders")).toBe("orders");
    expect(getPrivateAppPathSegment("/en/deliveries")).toBe("deliveries");
    expect(getPrivateAppPathSegment("/es/settings")).toBe("settings");
    expect(getPrivateAppPathSegment("/es/progress")).toBe("progress");
  });

  it("returns undefined when pathname has no second segment", () => {
    expect(getPrivateAppPathSegment("/es")).toBeUndefined();
    expect(getPrivateAppPathSegment("/")).toBeUndefined();
    expect(getPrivateAppPathSegment("")).toBeUndefined();
  });

  it("returns undefined when second segment is not a known private app segment", () => {
    expect(getPrivateAppPathSegment("/es/unknown")).toBeUndefined();
    expect(getPrivateAppPathSegment("/en/foo/bar")).toBeUndefined();
  });
});

describe("getActiveNavItem", () => {
  it("returns the nav item matching the pathname segment", () => {
    expect(getActiveNavItem("/es/dashboard").id).toBe("dashboard");
    expect(getActiveNavItem("/en/stores").id).toBe("stores");
    expect(getActiveNavItem("/es/settings").id).toBe("settings");
  });

  it("names the header after Orders when pathname does not match any segment", () => {
    expect(getActiveNavItem("/es").id).toBe("orders");
    expect(getActiveNavItem("/es/unknown").id).toBe("orders");
    expect(getActiveNavItem("").id).toBe("orders");
  });
});

describe("getActiveNavItemId", () => {
  it("highlights the section of a nested route", () => {
    expect(getActiveNavItemId("/es/orders/abc")).toBe("orders");
    expect(getActiveNavItemId("/en/dashboard")).toBe("dashboard");
  });

  it("highlights nothing on the admin space or an unknown route", () => {
    expect(getActiveNavItemId("/es/admin")).toBeUndefined();
    expect(getActiveNavItemId("/es/admin/audit")).toBeUndefined();
    expect(getActiveNavItemId("/es/unknown")).toBeUndefined();
    expect(getActiveNavItemId("/es")).toBeUndefined();
  });
});

describe("getBottomNavItems", () => {
  it("keeps the four daily sections, Orders first", () => {
    expect(getBottomNavItems().map((i) => i.id)).toEqual(["orders", "dashboard", "deliveries", "stores"]);
  });
});

describe("isBottomNavRoute", () => {
  it.each([
    "/es/orders",
    "/es/dashboard",
    "/es/deliveries",
    "/es/stores",
    "/es/stores/akiba",
    "/es/stores/akiba/edit",
    "/en/progress/medals",
    "/en/settings",
    "/en/admin/audit",
  ])("shows the bar on %s", (pathname) => {
    expect(isBottomNavRoute(pathname)).toBe(true);
  });

  it.each(["/es/orders/new", "/es/orders/new/image", "/es/orders/abc", "/en/deliveries/d1", "/en/stores/new"])(
    "leaves the bottom edge to the screen's own action bar on %s",
    (pathname) => {
      expect(isBottomNavRoute(pathname)).toBe(false);
    },
  );
});

describe("getPrivateAppNavItems", () => {
  it("returns the collector primary nav items in order without settings", () => {
    const items = getPrivateAppNavItems();
    expect(items).toHaveLength(5);
    expect(items.map((i) => i.id)).toEqual(["orders", "dashboard", "deliveries", "stores", "progress"]);
  });

  it("appends progression last, so no existing entry is reordered or demoted", () => {
    const items = getPrivateAppNavItems();
    expect(items.at(-1)?.id).toBe("progress");
    expect(items.at(-1)?.href("es")).toBe("/es/progress");
  });

  it("drops progression when the collector hid the layer, leaving the rest in place", () => {
    const items = getPrivateAppNavItems({ showProgression: false });
    expect(items.map((i) => i.id)).toEqual(["orders", "dashboard", "deliveries", "stores"]);
  });

  it("returns items with href that include locale and route", () => {
    const items = getPrivateAppNavItems();
    expect(items[0].href("es")).toBe("/es/orders?view=pending");
    expect(items[1].href("en")).toBe("/en/dashboard");
    expect(items[3].href("en")).toBe("/en/stores?includeClosed=false");
  });

  it("opens Deliveries without a status filter in both locales", () => {
    const deliveries = getPrivateAppNavItems().find(({ id }) => id === "deliveries");
    expect(deliveries?.href("es")).toBe("/es/deliveries?status=all");
    expect(deliveries?.href("en")).toBe("/en/deliveries?status=all");
  });
});

describe("getAllNavItems", () => {
  it("includes settings after progression, and drops progression when the layer is hidden", () => {
    expect(getAllNavItems().map((i) => i.id)).toEqual([
      "orders",
      "dashboard",
      "deliveries",
      "stores",
      "progress",
      "settings",
    ]);
    expect(getAllNavItems({ showProgression: false }).map((i) => i.id)).toEqual([
      "orders",
      "dashboard",
      "deliveries",
      "stores",
      "settings",
    ]);
  });
});

describe("getAdminNavItems", () => {
  it("returns the grouped Administración section items in order", () => {
    const items = getAdminNavItems();
    expect(items.map((i) => i.id)).toEqual(["moderation", "imageIntake", "progression", "audit"]);
  });

  it("builds locale-prefixed hrefs for the admin landing and the nested routes", () => {
    const items = getAdminNavItems();
    expect(items[0].href("es")).toBe("/es/admin");
    expect(items[1].href("es")).toBe("/es/admin/image-intake");
    expect(items[2].href("es")).toBe("/es/admin/progression");
    expect(items[3].href("en")).toBe("/en/admin/audit");
  });

  it("resolves labels against the admin namespace", () => {
    const items = getAdminNavItems();
    expect(items.map((i) => i.labelKey)).toEqual(["nav.moderation", "nav.imageIntake", "nav.progression", "nav.audit"]);
  });
});

describe("getActiveAdminNavItemId", () => {
  it("matches the moderation landing for the admin root", () => {
    expect(getActiveAdminNavItemId("/es/admin")).toBe("moderation");
    expect(getActiveAdminNavItemId("/en/admin")).toBe("moderation");
  });

  it("matches the audit entry for the nested audit route", () => {
    expect(getActiveAdminNavItemId("/es/admin/audit")).toBe("audit");
    expect(getActiveAdminNavItemId("/en/admin/audit")).toBe("audit");
  });

  it("matches the progression entry for the nested progression route", () => {
    expect(getActiveAdminNavItemId("/es/admin/progression")).toBe("progression");
    expect(getActiveAdminNavItemId("/en/admin/progression")).toBe("progression");
  });

  it("matches the photo-quota entry for the nested image-intake route", () => {
    expect(getActiveAdminNavItemId("/es/admin/image-intake")).toBe("imageIntake");
    expect(getActiveAdminNavItemId("/en/admin/image-intake")).toBe("imageIntake");
  });

  it("returns undefined for non-admin routes so no collector item is displaced", () => {
    expect(getActiveAdminNavItemId("/es/dashboard")).toBeUndefined();
    expect(getActiveAdminNavItemId("/en/stores")).toBeUndefined();
    expect(getActiveAdminNavItemId("/es")).toBeUndefined();
    expect(getActiveAdminNavItemId("")).toBeUndefined();
  });
});
