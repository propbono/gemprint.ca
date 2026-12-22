"use client";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { STEP_TITLES, configuratorSteps } from "@/lib/configurator-steps";
import type { StorefrontOptionGroup } from "@/lib/storefront";
import { cn } from "@/utils/cn";
import { useState } from "react";
import { LuCheck } from "react-icons/lu";

/**
 * Rebuild-kit (v2) product details: tabbed Overview / Specifications / File
 * setup on the left, FAQ accordion on the right. Client-side tabs so the page
 * keeps its Payload + live-price data model.
 */

const FILE_RULES = [
  {
    title: "Bleed",
    detail: "Extend backgrounds 0.125 in past the trim line on every side.",
  },
  {
    title: "Safe zone",
    detail: "Keep text and logos 0.125 in inside the trim line.",
  },
  {
    title: "Resolution",
    detail: "Images at 300 dpi at final print size.",
  },
  {
    title: "Colour",
    detail: "CMYK colour mode. RGB files are converted automatically.",
  },
];

const HIGHLIGHTS = [
  "Free file check before printing",
  "Digital proof for your approval",
  "Rush options available",
  "Free pickup in Toronto",
];

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "specs", label: "Specifications" },
  { id: "files", label: "File setup" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export type ProductDetailsProps = {
  productName: string;
  description: string | null;
  optionGroups: StorefrontOptionGroup[];
  faqs: { title: string; text: string }[];
};

/** Specifications in the same order as the configurator's steps. */
function specGroupsFor(optionGroups: StorefrontOptionGroup[]) {
  return configuratorSteps(optionGroups, null).flatMap((step) => {
    if (step.kind === "size") {
      return [
        { label: step.group.label ?? STEP_TITLES.size, group: step.group },
      ];
    }
    if (step.kind === "finish") {
      return step.groups.map((group) => ({
        label: group.label ?? group.group,
        group,
      }));
    }
    if (step.kind === "sides") {
      return [{ label: STEP_TITLES.sides, group: step.group }];
    }
    if (step.kind === "turnaround") {
      return [
        {
          label: step.group.label ?? STEP_TITLES.turnaround,
          group: step.group,
        },
      ];
    }
    return [];
  });
}

export function ProductDetails({
  productName,
  description,
  optionGroups,
  faqs,
}: ProductDetailsProps) {
  const [active, setActive] = useState<TabId>("overview");
  const specGroups = specGroupsFor(optionGroups);
  const overview =
    description ??
    `Order ${productName} online — premium printing for Toronto & the GTA. Configure your options for a live price and we will check your files before we print.`;

  return (
    <section
      aria-label="Product information"
      className="grid gap-10 lg:grid-cols-[1.4fr_1fr] lg:gap-16"
    >
      <div className="flex flex-col gap-6">
        <div
          role="tablist"
          aria-label="Product information"
          className="flex w-full justify-start gap-4 border-b"
        >
          {TABS.map((tab) => {
            const selected = active === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`product-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`product-panel-${tab.id}`}
                onClick={() => setActive(tab.id)}
                className={cn(
                  "-mb-px border-b-2 px-0 pb-3 text-base transition-colors",
                  selected
                    ? "border-foreground font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {active === "overview" && (
          <div
            role="tabpanel"
            id="product-panel-overview"
            aria-labelledby="product-tab-overview"
            className="flex flex-col gap-6"
          >
            <p className="max-w-2xl text-lg leading-relaxed text-pretty">
              {overview}
            </p>
            <ul className="grid gap-3 sm:grid-cols-2">
              {HIGHLIGHTS.map((item) => (
                <li key={item} className="flex items-center gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary">
                    <LuCheck
                      className="size-3.5 text-primary-foreground"
                      aria-hidden="true"
                    />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>
        )}

        {active === "specs" && (
          <div
            role="tabpanel"
            id="product-panel-specs"
            aria-labelledby="product-tab-specs"
          >
            <dl className="divide-y rounded-xl border bg-card">
              {specGroups.map(({ label, group }) => (
                <div
                  key={group.group}
                  className="grid grid-cols-[8rem_1fr] gap-4 px-4 py-3 sm:grid-cols-[10rem_1fr]"
                >
                  <dt className="font-mono text-sm text-muted-foreground">
                    {label}
                  </dt>
                  <dd className="text-sm font-medium">
                    {(group.values ?? [])
                      .map((option) => option.value)
                      .join(" · ")}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {active === "files" && (
          <div
            role="tabpanel"
            id="product-panel-files"
            aria-labelledby="product-tab-files"
            className="flex flex-col gap-6"
          >
            <ul className="grid gap-4 sm:grid-cols-2">
              {FILE_RULES.map((rule) => (
                <li
                  key={rule.title}
                  className="flex flex-col gap-1 rounded-xl border bg-card p-4"
                >
                  <span className="font-medium">{rule.title}</span>
                  <span className="text-sm leading-relaxed text-muted-foreground">
                    {rule.detail}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-bold tracking-tight">
          Questions, answered
        </h2>
        <Accordion type="single" collapsible>
          {faqs.map((faq) => (
            <AccordionItem key={faq.title} value={faq.title}>
              <AccordionTrigger className="text-left text-base">
                {faq.title}
              </AccordionTrigger>
              <AccordionContent className="leading-relaxed text-muted-foreground">
                {faq.text}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
