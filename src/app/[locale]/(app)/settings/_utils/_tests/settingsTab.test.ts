import { describe, expect, it } from "vitest";
import { parseSettingsTab } from "../settingsTab";

describe("parseSettingsTab", () => {
  it("opens the tab a link names", () => {
    expect(parseSettingsTab("preferences")).toBe("preferences");
    expect(parseSettingsTab("account")).toBe("account");
    expect(parseSettingsTab(["preferences", "account"])).toBe("preferences");
  });

  it("falls back to the default tab for a missing or unknown value", () => {
    expect(parseSettingsTab(undefined)).toBeUndefined();
    expect(parseSettingsTab("")).toBeUndefined();
    expect(parseSettingsTab("budget")).toBeUndefined();
    expect(parseSettingsTab("Preferences")).toBeUndefined();
  });
});
