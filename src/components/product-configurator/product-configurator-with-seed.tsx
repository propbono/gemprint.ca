"use client";

import { parseConfigSeed } from "@/lib/config-seed";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import {
  ProductConfigurator,
  type ProductConfiguratorProps,
} from "./product-configurator";

/** Applies the client-side `?config=` seed behind Suspense so the page stays ISR. */
export function ProductConfiguratorWithSeed(props: ProductConfiguratorProps) {
  return (
    <Suspense fallback={<ProductConfigurator {...props} />}>
      <SeededProductConfigurator {...props} />
    </Suspense>
  );
}

function SeededProductConfigurator(props: ProductConfiguratorProps) {
  const searchParams = useSearchParams();
  const seed = parseConfigSeed(searchParams.get("config"));
  return (
    <ProductConfigurator
      {...props}
      initialSelected={seed.options ?? props.initialSelected}
      initialQuantity={seed.quantity ?? props.initialQuantity}
    />
  );
}
