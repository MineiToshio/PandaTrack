import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The read behind "Pagar productos" is not a Server Action, so it would overtake any write still on
 * its way. It waits for those that go through `trackBalanceWrite`, which is only worth something if
 * none is left out. What moves a balance is already known: it refreshes every collection surface.
 */

const MOVES_BALANCES = /\brevalidateCollectionSurfaces\b/;
/** They live next to a write without being one, or are ordered by the payment flow itself. */
const NOT_TRACKED_HERE = new Set([
  "listAllStorePaymentsAction",
  "getSettlementContextAction",
  // Nothing is read while a payment has no known outcome, and `resolve` only asks for that outcome.
  "payProductsAction",
  "resolvePaymentAttemptAction",
  // Tracked where it is called, inside the payment controller.
  "undoPaymentAction",
]);
/** A page hands these to a form, which is the one that calls them. */
const CALLED_BY_FORM: Record<string, string> = {
  createOrderAction: "src/app/[locale]/(app)/orders/_components/share/ProductForm.tsx",
  editOrderAction: "src/app/[locale]/(app)/orders/_components/share/ProductForm.tsx",
  editDeliveryAction: "src/app/[locale]/(app)/deliveries/_components/share/DeliveryEditForm.tsx",
  correctArrivalAction: "src/app/[locale]/(app)/deliveries/_components/share/DeliveryEditForm.tsx",
};

const files = readdirSync(join(process.cwd(), "src"), { recursive: true, encoding: "utf8" })
  .map((path) => `src/${path}`)
  .filter((path) => /\.tsx?$/.test(path) && !/_tests\/|\.test\.|^src\/test\//.test(path))
  .map((path) => ({ path, source: readFileSync(join(process.cwd(), path), "utf8") }));

const isServerModule = (source: string) => source.startsWith('"use server"');

const actions = files
  .filter(({ source }) => isServerModule(source) && MOVES_BALANCES.test(source))
  .flatMap(({ source }) => [...source.matchAll(/^export async function (\w+)/gm)].map((match) => match[1]));

const count = (source: string, pattern: string) => [...source.matchAll(new RegExp(pattern, "g"))].length;

/**
 * Uses of an imported action that nobody tracks. Any mention but the import and a tracked call counts,
 * so storing it, passing it on or renaming it on import does too. It reads text: an action that comes
 * through another module, or a namespace import, is out of its sight.
 */
function findUntracked(source: string, name: string): boolean {
  const imports = [...source.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"[^"]*"/g)];
  const statement = imports.find((match) => new RegExp(`\\b${name}\\b`).test(match[1]));
  if (!statement) return false;
  if (new RegExp(`\\b${name}\\s+as\\b`).test(statement[1])) return true;
  const code = source.replace(statement[0], "").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  return count(code, `\\b${name}\\b`) !== count(code, `\\btrackBalanceWrite\\(\\s*${name}\\(`);
}

describe("balance writes guard", () => {
  it("sees the actions that move balances", () => {
    expect(actions).toEqual(
      expect.arrayContaining([
        "applyProductCreditAction",
        "cancelOrderAction",
        "deleteStorePaymentAction",
        "quickArrivalAction",
        "undoReopenAction",
        ...Object.keys(CALLED_BY_FORM),
        ...NOT_TRACKED_HERE,
      ]),
    );
  });

  it("finds a call left out, however it is written", () => {
    const header = 'import {\n  cancelOrderAction,\n} from "../_actions/productLifecycleActions";\n';
    const find = (code: string) => findUntracked(header + code, "cancelOrderAction");
    expect(find("await trackBalanceWrite(cancelOrderAction(id));")).toBe(false);
    expect(find("await trackBalanceWrite(\n  cancelOrderAction(id),\n);")).toBe(false);
    expect(find("await cancelOrderAction(id);")).toBe(true);
    expect(find("trackBalanceWrite(cancelOrderAction(id)); void cancelOrderAction(other);")).toBe(true);
    expect(find("<Form action={cancelOrderAction} />")).toBe(true);
    expect(find("const run = cancelOrderAction; await run(id);")).toBe(true);
    const renamed = header.replace("cancelOrderAction,", "cancelOrderAction as cancel,");
    expect(findUntracked(`${renamed}await cancel(id);`, "cancelOrderAction")).toBe(true);
  });

  it("has every one of them tracked wherever it is called", () => {
    const names = actions.filter((name) => !NOT_TRACKED_HERE.has(name) && !(name in CALLED_BY_FORM));
    const untracked = files.flatMap(({ path, source }) =>
      isServerModule(source)
        ? []
        : names.filter((name) => findUntracked(source, name)).map((name) => `${path}: ${name}`),
    );
    expect(untracked, "Wrap the call in trackBalanceWrite (src/lib/orders/balanceWrites.ts)").toEqual([]);
  });

  it("has the forms track the action they are given", () => {
    for (const path of new Set(Object.values(CALLED_BY_FORM))) {
      const source = files.find((file) => file.path === path)?.source ?? "";
      expect(source, path).toMatch(/\btrackBalanceWrite\(\s*action\(/);
      expect(count(source, "\\baction\\("), path).toBe(count(source, "\\btrackBalanceWrite\\(\\s*action\\("));
      // Nor kept in a variable or handed over to something else that would call it.
      expect(source, path).not.toMatch(/[=(]\s*action\s*[;,)]/);
    }
  });

  it("has the undo of a payment tracked by its own flow", () => {
    const controller = files.find(({ path }) => path.endsWith("PayProducts/payProductsController.ts"))?.source;
    expect(controller).toMatch(/writes\.track\(api\.undo\(/);
  });
});
