/**
 * The trends grid template, shared by the real chart grid and its loading placeholder so the two
 * can never drift apart.
 *
 * The column count is derived from a minimum card width rather than from viewport breakpoints,
 * because the container also narrows when the app sidebar expands. `min(100%, …)` keeps a single
 * card from overflowing a container narrower than the floor. 290px lets the three charts share a
 * row on a wide screen; the chart thins its own axis labels rather than letting them collide.
 */
export const TRENDS_GRID_CLASS = "grid gap-[18px] grid-cols-[repeat(auto-fit,minmax(min(100%,290px),1fr))]";
