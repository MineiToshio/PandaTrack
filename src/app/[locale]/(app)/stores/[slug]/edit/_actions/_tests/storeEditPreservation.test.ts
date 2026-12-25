import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Saving a store edit must never delete what the edit form did not show or did not submit. These
 * tests run the real server actions, schema, queries and mutations against an in-memory database, so
 * they compare the stored rows before and after instead of asserting on individual Prisma calls.
 * The submitted `FormData` mirrors what `StoreForm` renders for each seller type.
 */

type Row = Record<string, unknown>;

const { db, prismaMock, sessionMock, deleteLogoMock, captureExceptionMock } = vi.hoisted(() => {
  const db = {
    store: {} as Row,
    presences: [] as Row[],
    productTypes: [] as Row[],
    importCountries: [] as Row[],
    channels: [] as Row[],
    addresses: [] as Row[],
    changeRequests: [] as Row[],
  };

  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, expected]) => {
      if (key === "OR") return (expected as Row[]).some((clause) => matches(row, clause));
      if (expected && typeof expected === "object" && "not" in expected) return row[key] !== (expected as Row).not;
      return row[key] === expected;
    });

  const relation = (key: keyof typeof db, defaults: Row, uniqueBy: string[] = []) => ({
    deleteMany: async ({ where }: { where: Row }) => {
      (db[key] as Row[]) = (db[key] as Row[]).filter((row) => !matches(row, where));
    },
    createMany: async ({ data }: { data: Row[] }) => {
      for (const entry of data) {
        const row = { ...defaults, ...entry };
        if (uniqueBy.length > 0 && (db[key] as Row[]).some((other) => uniqueBy.every((f) => other[f] === row[f]))) {
          throw new Error(`Unique constraint failed on ${uniqueBy.join(",")}`);
        }
        (db[key] as Row[]).push(row);
      }
    },
  });

  const readStore = (select: Record<string, { where?: Row } | boolean>) => ({
    ...db.store,
    presences: db.presences,
    productTypeAssignments: db.productTypes,
    importCountries: db.importCountries,
    contactChannels: db.channels.filter((row) => matches(row, (select.contactChannels as { where?: Row })?.where)),
    addresses: db.addresses.filter((row) => matches(row, (select.addresses as { where?: Row })?.where)),
  });

  const client = {
    store: {
      findFirst: async ({ select }: { select: Record<string, boolean> }) => readStore(select),
      findUnique: async ({ select }: { select: Record<string, boolean> }) => readStore(select),
      update: async ({ data }: { data: Row }) => {
        Object.assign(db.store, data);
        return { id: db.store.id, slug: db.store.slug };
      },
    },
    storePresence: relation("presences", {}),
    storeProductTypeAssignment: relation("productTypes", {}),
    storeImportCountry: relation("importCountries", {}),
    storeContactChannel: relation("channels", { label: null, customTypeLabel: null, isPublic: true }, [
      "storeId",
      "type",
      "value",
    ]),
    storeAddress: relation("addresses", { district: null, isPublic: true }),
    storeReport: { findFirst: async () => null },
    storeChangeRequest: {
      findFirst: async ({ where }: { where: Row }) => db.changeRequests.find((row) => matches(row, where)) ?? null,
      findUnique: async ({ where }: { where: Row }) => db.changeRequests.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }: { where: Row }) => db.changeRequests.filter((row) => matches(row, where)),
      create: async ({ data }: { data: Row }) => {
        const row = { id: `cr-${db.changeRequests.length + 1}`, status: "PENDING", ...data };
        // The real column is JSON: `undefined` values do not survive the round trip.
        db.changeRequests.push(JSON.parse(JSON.stringify(row)) as Row);
        return { id: row.id };
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const row = db.changeRequests.find((candidate) => matches(candidate, where))!;
        Object.assign(row, data);
        return { id: row.id };
      },
      delete: async ({ where }: { where: Row }) => {
        db.changeRequests = db.changeRequests.filter((row) => !matches(row, where));
      },
    },
  };

  return {
    db,
    prismaMock: { ...client, $transaction: async (callback: (tx: typeof client) => unknown) => callback(client) },
    sessionMock: { userId: "creator", isAdmin: false },
    deleteLogoMock: vi.fn().mockResolvedValue(undefined),
    captureExceptionMock: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth/auth-server", () => ({
  getSession: async () => ({ user: { id: sessionMock.userId } }),
  getIsAdmin: () => sessionMock.isAdmin,
  requireAdmin: async () => ({ user: { id: "admin" } }),
  AdminAccessError: class AdminAccessError extends Error {},
}));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: () => ({ capture: vi.fn() }) }));
vi.mock("@/lib/data/admin/adminAuditMutations", () => ({ writeAuditEntry: vi.fn() }));
vi.mock("@/lib/store/logo", () => ({
  getPendingStoreLogoObjectKey: vi.fn(),
  getStoreLogoObjectKey: vi.fn(),
  processStoreLogoFile: vi.fn(),
  StoreLogoError: class StoreLogoError extends Error {},
}));
vi.mock("@/lib/store/logoStorage", () => ({
  deleteStoreLogoObject: deleteLogoMock,
  uploadStoreLogoBuffer: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/data/catalog/countryQueries", () => ({ listCountryCodesCached: async () => [] }));
vi.mock("@/lib/data/catalog/storeProductTypeQueries", () => ({ listActiveStoreProductTypeKeysCached: async () => [] }));
vi.mock("../../_components/EditStoreForm", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === "NEXT_REDIRECT") throw error;
  },
}));
vi.mock("@sentry/nextjs", () => ({ captureException: captureExceptionMock, withScope: vi.fn() }));

import { applyStoreChangeRequestAction } from "../../../_actions/moderateStoreChangeRequest";
import EditStorePage from "../../page";
import { saveStoreEdit } from "../saveStoreEdit";

const LOGO_URL = "https://cdn.example.com/store-logos/store-1.webp";
const WHATSAPP_URL = "https://wa.me/51987654321";
const FACEBOOK_URL = "https://facebook.com/kyle";

function channel(type: string, value: string, extra: Row = {}): Row {
  return { storeId: "store-1", type, value, label: null, customTypeLabel: null, isPrimary: false, ...extra };
}

function seedStore(sellerType: "RETAILER" | "PERSON" | "PROXY", overrides: Row = {}) {
  db.store = {
    id: "store-1",
    slug: "acme",
    name: "Acme",
    description: "Original description",
    logoUrl: LOGO_URL,
    status: "PENDING",
    sellerType,
    countryCode: "PE",
    createdByUserId: "creator",
    hasStock: true,
    receivesOrders: true,
    isPrivate: sellerType === "PERSON",
    isActive: true,
    ...overrides,
  };
  db.presences = [{ storeId: "store-1", presenceType: "ONLINE" }];
  db.productTypes = [{ storeId: "store-1", productTypeKey: "figures" }];
  db.importCountries = [{ storeId: "store-1", countryCode: "JP" }];
  db.channels = [
    channel("WHATSAPP", WHATSAPP_URL, { isPublic: true, isPrimary: true, label: "Main line" }),
    channel("FACEBOOK", FACEBOOK_URL, { isPublic: true, customTypeLabel: "Page" }),
    channel("PHONE", "51900000000", { isPublic: false }),
  ];
  db.addresses = [
    {
      storeId: "store-1",
      city: "Lima",
      district: "Miraflores",
      addressLine: "Av. Larco 1",
      reference: null,
      isPrimary: true,
      isPublic: true,
    },
    {
      storeId: "store-1",
      city: "Lima",
      district: null,
      addressLine: "Warehouse 9",
      reference: null,
      isPrimary: false,
      isPublic: false,
    },
  ];
  db.changeRequests = [];
}

const sortRows = (rows: Row[]) => [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

/** Everything an edit that only touches the description must leave exactly as it was. */
function hiddenData() {
  return structuredClone({
    channels: sortRows(db.channels),
    addresses: sortRows(db.addresses),
    productTypes: db.productTypes,
    logoUrl: db.store.logoUrl,
    hasStock: db.store.hasStock,
    receivesOrders: db.store.receivesOrders,
  });
}

type FormOptions = {
  description?: string;
  channels?: Array<[string, string]>;
  addresses?: Array<[string, string]>;
  hasStock?: boolean;
  logoAction?: "keep" | "remove";
};

/** The fields `StoreForm` submits for the seeded store, with the given edits applied. */
function editForm(options: FormOptions = {}) {
  const sellerType = db.store.sellerType as string;
  const form = new FormData();
  form.set("slug", "acme");
  form.set("locale", "es");
  form.set("sellerType", sellerType);
  form.set("countryCode", "PE");
  form.set("name", "Acme");
  form.set("description", options.description ?? "Original description");
  form.set("logoAction", options.logoAction ?? "keep");
  form.append("presenceTypes", "ONLINE");
  form.append("importCountries", "JP");
  if (sellerType === "PERSON" && db.store.isPrivate) form.set("isPrivate", "on");
  if (sellerType !== "PROXY") {
    form.append("productTypeKeys", "figures");
    if (options.hasStock ?? true) form.set("hasStock", "on");
    form.set("receivesOrders", "on");
  }
  if (sellerType !== "PERSON") {
    const channels = options.channels ?? [
      ["WHATSAPP", WHATSAPP_URL],
      ["FACEBOOK", FACEBOOK_URL],
    ];
    for (const [type, value] of channels) {
      form.append("contactChannelType", type);
      form.append("contactChannelValue", value);
    }
    for (const [city, addressLine] of options.addresses ?? [["Lima", "Av. Larco 1"]]) {
      form.append("addressCity", city);
      form.append("addressAddressLine", addressLine);
      form.append("addressReference", "");
    }
  }
  return form;
}

async function save(options: FormOptions) {
  await expect(saveStoreEdit(null, editForm(options))).rejects.toThrow("NEXT_REDIRECT");
}

async function directEdit(options: FormOptions) {
  sessionMock.userId = "creator";
  await save(options);
}

async function proposeChange(options: FormOptions) {
  db.store.status = "APPROVED";
  // Only a public store can receive a proposal from somebody else.
  db.store.isPrivate = false;
  sessionMock.userId = "someone-else";
  await save(options);
}

async function approve() {
  return applyStoreChangeRequestAction({ slug: "acme", locale: "es", changeRequestId: "cr-1" });
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionMock.userId = "creator";
  sessionMock.isAdmin = false;
});

describe.each(["PERSON", "RETAILER"] as const)("editing only the description of a %s store", (sellerType) => {
  beforeEach(() => seedStore(sellerType));

  it("keeps every contact, address, logo and row detail on a direct edit", async () => {
    const before = hiddenData();

    await directEdit({ description: "New description" });

    expect(db.store.description).toBe("New description");
    expect(hiddenData()).toEqual(before);
  });

  it("proposes the description alone", async () => {
    await proposeChange({ description: "New description" });

    expect(db.changeRequests[0]!.changes).toEqual({ description: "New description" });
  });

  it("keeps everything when the admin approves the proposal", async () => {
    await proposeChange({ description: "New description" });
    const before = hiddenData();

    await expect(approve()).resolves.toEqual({ success: true, outcome: "applied" });

    expect(db.store.description).toBe("New description");
    expect(hiddenData()).toEqual(before);
  });
});

describe("a PERSON request stored with the emptied fields", () => {
  it("applies the real change and deletes nothing", async () => {
    seedStore("PERSON", { status: "APPROVED" });
    db.changeRequests = [
      {
        id: "cr-1",
        storeId: "store-1",
        requestedById: "someone-else",
        status: "PENDING",
        changes: { description: "New description", contactChannels: [], addresses: [], logoUrl: null },
      },
    ];
    const before = hiddenData();

    await expect(approve()).resolves.toEqual({ success: true, outcome: "applied" });

    expect(db.store.description).toBe("New description");
    expect(hiddenData()).toEqual(before);
  });

  it("ignores a crafted logo removal, keeping the stored object", async () => {
    seedStore("PERSON");

    await directEdit({ logoAction: "remove" });

    expect(db.store.logoUrl).toBe(LOGO_URL);
    expect(deleteLogoMock).not.toHaveBeenCalled();
  });
});

describe("a PROXY store, whose form hides the catalog fields", () => {
  it("keeps the stored categories and stock signals on both paths", async () => {
    seedStore("PROXY");
    const before = hiddenData();

    await directEdit({ description: "Direct" });
    expect(hiddenData()).toEqual(before);

    await proposeChange({ description: "Proposed" });
    await approve();
    expect(db.store.description).toBe("Proposed");
    expect(hiddenData()).toEqual(before);
  });
});

describe("stored values the form submits in another shape", () => {
  const LEGACY_WHATSAPP = "51987654321";

  beforeEach(() => {
    seedStore("RETAILER", { receivesOrders: false });
    db.channels[0]!.value = LEGACY_WHATSAPP;
  });

  function legacyForm(description: string) {
    const form = editForm({
      description,
      channels: [
        ["WHATSAPP", LEGACY_WHATSAPP],
        ["FACEBOOK", FACEBOOK_URL],
      ],
    });
    // The form renders a stored `false` as an off switch, which submits nothing.
    form.delete("receivesOrders");
    return form;
  }

  it("keeps an unnormalized contact and a stored `false` on a direct edit", async () => {
    const before = hiddenData();

    await expect(saveStoreEdit(null, legacyForm("New description"))).rejects.toThrow("NEXT_REDIRECT");

    expect(db.store.description).toBe("New description");
    expect(hiddenData()).toEqual(before);
  });

  it("proposes the description alone", async () => {
    db.store.status = "APPROVED";
    sessionMock.userId = "someone-else";

    await expect(saveStoreEdit(null, legacyForm("New description"))).rejects.toThrow("NEXT_REDIRECT");

    expect(db.changeRequests[0]!.changes).toEqual({ description: "New description" });
  });

  it("still normalizes a number the editor typed", async () => {
    await directEdit({ channels: [["WHATSAPP", "912345678"]] });

    expect(db.channels.map((row) => row.value).sort()).toEqual(["51900000000", "https://wa.me/51912345678"]);
  });
});

describe("a private PERSON store", () => {
  it("refuses a proposal from anyone but its creator, as if it did not exist", async () => {
    seedStore("PERSON", { status: "APPROVED" });
    sessionMock.userId = "someone-else";

    await expect(saveStoreEdit(null, editForm({ description: "New" }))).resolves.toEqual({
      success: false,
      error: "storeUnavailable",
    });
    expect(db.changeRequests).toEqual([]);
  });
});

describe("the edit page of a public PERSON store", () => {
  it("sends none of the hidden contact details to the browser", async () => {
    seedStore("PERSON", { status: "APPROVED", isPrivate: false });
    sessionMock.userId = "someone-else";

    const page = await EditStorePage({ params: Promise.resolve({ locale: "es", slug: "acme" }) });
    const payload = JSON.stringify(page);

    expect(payload).toContain("Original description");
    for (const hidden of [WHATSAPP_URL, FACEBOOK_URL, "Av. Larco 1", LOGO_URL]) {
      expect(payload).not.toContain(hidden);
    }
  });
});

describe("values the collector emptied on purpose", () => {
  beforeEach(() => seedStore("RETAILER"));

  const emptied: FormOptions = {
    description: "",
    channels: [],
    addresses: [],
    hasStock: false,
    logoAction: "remove",
  };

  function expectEmptied() {
    expect(db.store.description).toBeNull();
    expect(db.store.logoUrl).toBeNull();
    expect(db.store.hasStock).toBeNull();
    // Only what the form never showed is left.
    expect(db.channels.map((row) => row.value)).toEqual(["51900000000"]);
    expect(db.addresses.map((row) => row.addressLine)).toEqual(["Warehouse 9"]);
  }

  it("are removed on a direct edit", async () => {
    await directEdit(emptied);

    expectEmptied();
  });

  it("are removed when a proposal is approved", async () => {
    await proposeChange(emptied);
    await approve();

    expectEmptied();
  });

  it("removes only the contact that was taken out, leaving the others untouched", async () => {
    await directEdit({ channels: [["WHATSAPP", WHATSAPP_URL]] });

    expect(db.channels).toContainEqual(expect.objectContaining({ value: WHATSAPP_URL, isPrimary: true }));
    expect(db.channels.map((row) => row.value).sort()).toEqual(["51900000000", WHATSAPP_URL]);
  });
});
