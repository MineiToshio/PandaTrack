/**
 * `User.budgetAmount` is persisted in minor units, like every other money column
 * (`PurchasedProduct.lineTotal`, `StorePayment.amount`). The collector still enters whole currency
 * units — the settings boundary converts, and `BUDGET_MINOR_UNITS_PER_MAJOR` divides evenly
 * into every bound below so "no fractional subunits" stays enforceable server-side.
 */
export const BUDGET_MINOR_UNITS_PER_MAJOR = 100;

/**
 * Maximum whole-currency budget in minor units, within the PostgreSQL INTEGER range.
 */
export const MAX_BUDGET_AMOUNT_MINOR = 999_999_900;

export const MIN_BUDGET_AMOUNT_MINOR = BUDGET_MINOR_UNITS_PER_MAJOR;

export const BUDGET_RESET_DAY_MIN = 1;
export const BUDGET_RESET_DAY_MAX = 31;
