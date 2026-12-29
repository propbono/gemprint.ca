"use client";

import { parseConfigSeed } from "@/lib/config-seed";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import {
  ProductConfigurator,
  type ProductConfiguratorProps,
} from "./product-configurator";

/**
 * Client wrapper that applies the optional `?config=<JSON>` seed to the
 * configurator without reading `searchParams` in the server page, keeping the
 * product route statically prerenderable / ISR-cached.
 *
 * The `Suspense` fallback renders the configurator with its default
 * selections (the same tree the server prerenders), so there is no hydration
 * mismatch; once the client knows the URL query, the seeded configurator
 * mounts with the requested option ids/quantity. Invalid or legacy-absent
 * seeds fall back to the defaults.
 */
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
