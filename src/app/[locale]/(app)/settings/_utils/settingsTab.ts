import { SETTINGS_TABS } from "@/lib/constants";

export type SettingsTab = (typeof SETTINGS_TABS)[number];

/**
 * Reads the `?tab=` search param into a settings tab, so another surface can link straight to the
 * pane that owns a setting (the dashboard's budget card opens Preferences). Anything else, missing
 * or repeated, falls back to the shell's default tab.
 */
export function parseSettingsTab(value: string | string[] | undefined): SettingsTab | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  return SETTINGS_TABS.find((tab) => tab === candidate);
}
