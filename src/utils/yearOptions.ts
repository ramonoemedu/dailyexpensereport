const FIRST_YEAR = 2024;

/** Years offered in filters: from the first year of data to the current year (or a later selected one). */
export function getYearOptions(selected = 0): number[] {
  const last = Math.max(new Date().getFullYear(), selected, FIRST_YEAR);
  return Array.from({ length: last - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i);
}
