import { queryOptions } from "@tanstack/react-query";
import type { MyShift } from "./time.functions";

/** The clock control owns polling; other displays observe the same result. */
export function myShiftQuery(fetchShift: () => Promise<MyShift>, poll = true) {
  return queryOptions({
    queryKey: ["my-shift"],
    queryFn: fetchShift,
    staleTime: 15_000,
    refetchInterval: poll ? 15_000 : false,
    refetchIntervalInBackground: false,
  });
}