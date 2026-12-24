// @vitest-environment node
import { randomUUID } from "node:crypto";
import { Client, type Pool } from "pg";
import { expect, it, vi } from "vitest";

const { pools } = vi.hoisted(() => ({ pools: [] as Pool[] }));

vi.mock("pg", async (importOriginal) => {
  const pg = await importOriginal<typeof import("pg")>();
  return {
    ...pg,
    Pool: class SingleConnectionPool extends pg.Pool {
      constructor(config: ConstructorParameters<typeof pg.Pool>[0]) {
        super({ ...config, max: 1, connectionTimeoutMillis: 2000 });
        pools.push(this);
      }
    },
  };
});

const databaseUrl = process.env.DATABASE_URL;
const isLocalDatabase = databaseUrl && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseUrl).hostname);

it.skipIf(!isLocalDatabase)("persists an independent write after a transaction exceeds maxWait", async () => {
  const { prisma } = await import("@/lib/prisma");
  const [pool] = pools;
  const observer = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 2000 });
  const id = `maxwait-${randomUUID()}`;

  await observer.connect();
  try {
    await prisma.$connect();

    // Keep the pool full until Prisma rejects, then let the abandoned start finish before the write.
    const heldConnection = await pool.connect();
    try {
      const work = vi.fn();
      await expect(prisma.$transaction(work, { maxWait: 100 })).rejects.toMatchObject({ code: "P2028" });
      expect(work).not.toHaveBeenCalled();
    } finally {
      heldConnection.release();
    }

    await prisma.verification.create({ data: { id, identifier: "test", value: "test", expiresAt: new Date(0) } });
    const result = await observer.query("SELECT 1 FROM verification WHERE id = $1", [id]);
    expect(result.rowCount).toBe(1);
  } finally {
    try {
      await prisma.$disconnect();
      await pool.end();
      await observer.query("DELETE FROM verification WHERE id = $1", [id]);
    } finally {
      await observer.end();
    }
  }
});
