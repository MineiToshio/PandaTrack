import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { hasInternalNoteMarker, stripInternalNoteMarkers } from "../src/lib/strings/stripInternalNoteMarkers";

/**
 * Removes internal provenance markers (`[import:...]`, `[image-intake:...]`) from user-facing notes.
 *
 * Dry-run by default; `--apply` writes. Idempotent: a second run finds nothing to change. Writes go
 * through raw SQL on purpose, so `updatedAt` is left alone (the product backfill compares it) and
 * each row is only updated while its note still equals the value that was read.
 *
 * Usage: `npx tsx scripts/stripInternalNoteMarkers.ts [--apply] [--only=purchased_product,order]`
 */

type Row = { id: string; note: string | null };
type Target = { table: "purchased_product" | "order"; read: () => Promise<Row[]> };

const MARKER_PREFIXES = ["[import:", "[image-intake:"];
const markerFilter = { OR: MARKER_PREFIXES.map((prefix) => ({ note: { contains: prefix } })) };

const TARGETS: Target[] = [
  {
    table: "purchased_product",
    read: () => prisma.purchasedProduct.findMany({ where: markerFilter, select: { id: true, note: true } }),
  },
  { table: "order", read: () => prisma.order.findMany({ where: markerFilter, select: { id: true, note: true } }) },
];

class ScriptError extends Error {}

function parseArgs(args: string[]): { apply: boolean; only: Set<string> | null } {
  let apply = false;
  let only: Set<string> | null = null;
  for (const arg of args) {
    if (arg === "--apply") apply = true;
    else if (arg.startsWith("--only=")) only = new Set(arg.slice("--only=".length).split(",").filter(Boolean));
    else throw new ScriptError("Unknown argument. Use no arguments for a dry run, --apply to persist");
  }
  const known = new Set<string>(TARGETS.map((target) => target.table));
  if (only && [...only].some((table) => !known.has(table))) throw new ScriptError("Unknown table in --only");
  return { apply, only };
}

async function writeNote(table: Target["table"], row: Row, next: string | null): Promise<number> {
  // Compare-and-set: a note edited since the read is left for the next run instead of overwritten.
  return table === "purchased_product"
    ? prisma.$executeRaw`UPDATE purchased_product SET note = ${next} WHERE id = ${row.id} AND note IS NOT DISTINCT FROM ${row.note}`
    : prisma.$executeRaw`UPDATE "order" SET note = ${next} WHERE id = ${row.id} AND note IS NOT DISTINCT FROM ${row.note}`;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    throw new ScriptError("Development only");
  }
  const { apply, only } = parseArgs(process.argv.slice(2));
  const host = new URL(process.env.DATABASE_URL ?? "").host;
  const report: Record<string, { marked: number; changed: number; toNull: number; written: number; skipped: number }> =
    {};

  for (const target of TARGETS) {
    if (only && !only.has(target.table)) continue;
    const rows = await target.read();
    const pending = rows
      .filter((row) => hasInternalNoteMarker(row.note))
      .map((row) => ({ row, next: stripInternalNoteMarkers(row.note) }));
    let written = 0;
    if (apply) {
      for (const { row, next } of pending) written += await writeNote(target.table, row, next);
    }
    report[target.table] = {
      marked: rows.length,
      changed: pending.length,
      toNull: pending.filter(({ next }) => next === null).length,
      written,
      skipped: apply ? pending.length - written : 0,
    };
  }
  console.log(JSON.stringify({ host, apply, tables: report }));
}

main()
  .catch((error: unknown) => {
    console.error(
      error instanceof ScriptError
        ? error.message
        : "Strip failed " + (error instanceof Error ? error.name : "unexpected error"),
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
