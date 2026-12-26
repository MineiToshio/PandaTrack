import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "@/i18n/locales/en/stores.json";
import es from "@/i18n/locales/es/stores.json";
import StoreTombstoneNotice from "../StoreTombstoneNotice";

const LOCALES = { en, es };

describe.each(["es", "en"] as const)("StoreTombstoneNotice in %s", (locale) => {
  const messages = LOCALES[locale].orderTombstone;
  const renderNotice = (props: React.ComponentProps<typeof StoreTombstoneNotice>) =>
    render(
      <NextIntlClientProvider locale={locale} messages={{ stores: LOCALES[locale] }}>
        <StoreTombstoneNotice {...props} />
      </NextIntlClientProvider>,
    );

  it.each(["neutral", "sanction"] as const)("says the sentence, or a few words where asked: %s", (tone) => {
    const { unmount } = renderNotice({ tone });
    expect(screen.getByText(messages[tone])).toBeVisible();
    unmount();

    renderNotice({ tone, isCompact: true });
    expect(screen.getByText(messages.short[tone])).toBeVisible();
    expect(screen.queryByText(messages[tone])).toBeNull();
  });

  it.each([false, true])("tells the tones apart by words and shape, not only by color (compact: %s)", (isCompact) => {
    const { container } = renderNotice({ tone: "neutral", isCompact });
    const { container: other } = renderNotice({ tone: "sanction", isCompact });
    expect(container.textContent).not.toBe(other.textContent);
    expect(container.querySelector("svg")!.innerHTML).not.toBe(other.querySelector("svg")!.innerHTML);
  });
});
