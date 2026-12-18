import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { myCapabilities } from "@/lib/entities.functions";
import { FINANCE_ONLY_MESSAGE } from "@/lib/finance-access";

export function useMyCapabilities() {
  const fn = useServerFn(myCapabilities);
  return useQuery({ queryKey: ["my-capabilities"], queryFn: () => fn() });
}

/** Shows a financial screen only to owners and people an owner authorized; the data itself is also refused by the server. */
export function FinanceGate({ children }: { children: ReactNode }) {
  const caps = useMyCapabilities();
  if (!caps.data) return <p className="p-8 text-sm text-muted-foreground">Loading…</p>;
  if (!caps.data.canFinance) return <p role="alert" className="max-w-3xl mx-auto w-full px-4 md:px-8 py-10 text-sm text-muted-foreground">{FINANCE_ONLY_MESSAGE}</p>;
  return <>{children}</>;
}
