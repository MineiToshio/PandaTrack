import { describe, expect, it } from "vitest";
import { getDevHosts } from "@/lib/auth/devOrigins";

describe("getDevHosts", () => {
  it("keeps each host once, without scheme or port", () => {
    expect(getDevHosts("http://localhost:3001, http://192.0.2.10:3001/,http://192.0.2.10:3002")).toEqual([
      "localhost",
      "192.0.2.10",
    ]);
  });

  it("ignores what is not an origin instead of stopping the server", () => {
    expect(getDevHosts("192.0.2.10,,not an origin,http://192.0.2.11:3001")).toEqual(["192.0.2.11"]);
    expect(getDevHosts("")).toEqual([]);
    expect(getDevHosts(undefined)).toEqual([]);
  });
});
