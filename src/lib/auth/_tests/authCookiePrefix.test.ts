import { describe, expect, it } from "vitest";
import { resolveAuthCookiePrefix } from "@/lib/auth/authCookiePrefix";

const LOCAL_DATABASE_URL = "postgresql://pandatrack:local-secret@127.0.0.1:5542/pandatrack_dev?schema=public";
const NEON_DATABASE_URL = "postgresql://neondb_owner:neon-secret@ep-example-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require";
const DEV_PREFIX_PATTERN = /^pandatrack-[0-9a-f]{8}$/;

describe("resolveAuthCookiePrefix", () => {
  it("keeps Better Auth's default cookie names in production", () => {
    expect(resolveAuthCookiePrefix({ nodeEnv: "production", databaseUrl: LOCAL_DATABASE_URL })).toBeUndefined();
    expect(resolveAuthCookiePrefix({ nodeEnv: "production", databaseUrl: undefined })).toBeUndefined();
  });

  it("namespaces the cookie outside production", () => {
    for (const nodeEnv of ["development", "test", undefined]) {
      expect(resolveAuthCookiePrefix({ nodeEnv, databaseUrl: LOCAL_DATABASE_URL })).toMatch(DEV_PREFIX_PATTERN);
    }
  });

  it("gives two different dev databases two different cookie names", () => {
    const local = resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: LOCAL_DATABASE_URL });
    const neon = resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: NEON_DATABASE_URL });

    expect(local).toMatch(DEV_PREFIX_PATTERN);
    expect(neon).toMatch(DEV_PREFIX_PATTERN);
    expect(local).not.toBe(neon);
  });

  it("separates databases that differ only by port or database name", () => {
    const base = resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: LOCAL_DATABASE_URL });
    const otherPort = resolveAuthCookiePrefix({
      nodeEnv: "development",
      databaseUrl: LOCAL_DATABASE_URL.replace(":5542/", ":5543/"),
    });
    const otherName = resolveAuthCookiePrefix({
      nodeEnv: "development",
      databaseUrl: LOCAL_DATABASE_URL.replace("/pandatrack_dev", "/pandatrack_e2e"),
    });

    expect(otherPort).not.toBe(base);
    expect(otherName).not.toBe(base);
  });

  it("is stable for the same database, pinned so an accidental change cannot sign every dev session out", () => {
    const first = resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: LOCAL_DATABASE_URL });
    const second = resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: LOCAL_DATABASE_URL });

    expect(first).toBe(second);
    expect(first).toBe("pandatrack-3834f53e");
  });

  it("ignores the credentials and query string, so a password rotation keeps the session", () => {
    const base = resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: LOCAL_DATABASE_URL });
    const rotated = resolveAuthCookiePrefix({
      nodeEnv: "development",
      databaseUrl: "postgresql://pandatrack:a-brand-new-password@127.0.0.1:5542/pandatrack_dev?sslmode=disable",
    });

    expect(rotated).toBe(base);
    expect(base).not.toContain("local-secret");
  });

  it("falls back to the bare project prefix when the database URL is missing or unparseable", () => {
    expect(resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: undefined })).toBe("pandatrack");
    expect(resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: "not a url" })).toBe("pandatrack");
  });
});
