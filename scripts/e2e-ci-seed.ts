import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { normalizeStoreName } from "@/lib/store/duplicateMatch";

const COUNTRY_CODE = "PE";
const PRODUCT_TYPE_KEY = "figures";
const STORE_NAME = "Paper Planet Collectibles";
const STORE_SLUG = "e2e-paper-planet-collectibles";

const credentialsSchema = z.object({
  E2E_USER_EMAIL: z.email().transform((email) => email.toLowerCase()),
  E2E_USER_PASSWORD: z.string().min(8),
});

function assertDisposableDatabase(): void {
  const url = URL.parse(process.env.DATABASE_URL ?? "");
  // Require an explicit database and reject query parameters, which pg can use to override the target.
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new Error("Refusing to seed: DATABASE_URL must name a local PostgreSQL database at localhost or 127.0.0.1 without URL parameters.");
  }
  if (url.pathname === "/pandatrack_dev") {
    throw new Error("Refusing to seed pandatrack_dev. Use a disposable database for E2E fixtures.");
  }
}

async function main(): Promise<void> {
  assertDisposableDatabase();
  const credentials = credentialsSchema.safeParse(process.env);
  if (!credentials.success) {
    throw new Error("Set E2E_USER_EMAIL to a valid email and E2E_USER_PASSWORD to at least 8 characters.");
  }
  const { E2E_USER_EMAIL: email, E2E_USER_PASSWORD: password } = credentials.data;
  const { prisma } = await import("@/lib/prisma");
  const { generateUniqueUsernameForNewUser } = await import("@/lib/user-settings/usernameGeneration");

  try {
    const changed = await prisma.$transaction(async (tx) => {
      const existingUser = await tx.user.findUnique({ where: { email }, select: { id: true } });
      let userId = existingUser?.id;
      if (!userId) {
        userId = randomUUID();
        const now = new Date();
        const { username } = await generateUniqueUsernameForNewUser(email);
        // Match Better Auth's credential sign-up and skip the verification email for this fixture.
        await tx.user.create({
          data: {
            id: userId,
            name: "CI Collector",
            email,
            emailVerified: true,
            username,
            createdAt: now,
            updatedAt: now,
            accounts: {
              create: {
                id: randomUUID(),
                accountId: userId,
                providerId: "credential",
                password: await hashPassword(password),
                createdAt: now,
                updatedAt: now,
              },
            },
          },
        });
      }

      const countries = await tx.country.createMany({ data: { code: COUNTRY_CODE }, skipDuplicates: true });
      const productTypes = await tx.storeProductType.createMany({ data: { key: PRODUCT_TYPE_KEY }, skipDuplicates: true });
      const stores = await tx.store.createMany({
        data: {
          slug: STORE_SLUG,
          name: STORE_NAME,
          searchName: normalizeStoreName(STORE_NAME),
          countryCode: COUNTRY_CODE,
          sellerType: "RETAILER",
          status: "APPROVED",
          createdByUserId: userId,
        },
        skipDuplicates: true,
      });

      return !existingUser || countries.count + productTypes.count + stores.count > 0;
    });
    console.log(changed ? "Seeded critical E2E fixtures." : "No-op: critical E2E fixtures already exist.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed to seed critical E2E fixtures.");
  process.exitCode = 1;
});
