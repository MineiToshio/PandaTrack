import { afterEach, describe, expect, it, vi } from "vitest";
import { readPayableProducts } from "../payableProductsRequest";

const REQUEST = { storeId: "s1", userId: "u1" };
const { signal } = new AbortController();

function respond(response: Partial<Response>) {
  const fetchMock = vi.fn(async () => response as Response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("asking for what can be paid", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes a redirect to sign in as an ended session, without following it", async () => {
    // What a browser gives for a redirect it was told not to follow.
    const fetchMock = respond({ type: "opaqueredirect", status: 0 });
    expect(await readPayableProducts(REQUEST, signal)).toEqual({ ok: false, error: "unauthorized" });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/stores/s1/payable-products",
      expect.objectContaining({ redirect: "manual", cache: "no-store", signal }),
    );
  });

  it.each([
    ["a page", new Response("<!DOCTYPE html><title>Sign in</title>")],
    ["an unknown shape", Response.json({ store: null })],
    ["a date that is not one", Response.json({ ok: true, store: { products: [{ purchaseDate: "yesterday" }] } })],
  ])("does not take %s for an answer", async (_name, response) => {
    respond(response);
    await expect(readPayableProducts(REQUEST, signal)).rejects.toThrow();
  });

  const listOf = (storeId: string) => ({
    ok: true,
    store: { store: { id: storeId, name: "Kenshin" }, today: "2026-12-23", currencies: [], products: [] },
  });

  it("takes a list, or an explained failure, when the status says the same", async () => {
    respond(Response.json(listOf("s1")));
    expect(await readPayableProducts(REQUEST, signal)).toMatchObject(listOf("s1"));
    respond(Response.json({ ok: true, store: null }));
    expect(await readPayableProducts(REQUEST, signal)).toEqual({ ok: true, store: null });
    respond(Response.json({ ok: false, error: "server_error" }, { status: 500 }));
    expect(await readPayableProducts(REQUEST, signal)).toEqual({ ok: false, error: "server_error" });
  });

  it.each([
    ["a list that came with a failure", Response.json(listOf("s1"), { status: 500 })],
    ["a failure that came as a success", Response.json({ ok: false, error: "server_error" })],
    ["the list of another store", Response.json(listOf("s2"))],
  ])("refuses %s", async (_name, response) => {
    respond(response);
    await expect(readPayableProducts(REQUEST, signal)).rejects.toThrow(/^Payable products answered/);
  });
});
