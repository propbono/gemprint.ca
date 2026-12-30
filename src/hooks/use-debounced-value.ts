import { useEffect, useState } from "react";

/**
 * Returns `value` delayed until it has stayed unchanged for `delayMs`.
 *
 * Each change clears the pending timer before scheduling the next one, and
 * unmounting clears it too, so rapid updates collapse into a single settled
 * value and a cancelled update can never fire later.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debouncedValue;
}
