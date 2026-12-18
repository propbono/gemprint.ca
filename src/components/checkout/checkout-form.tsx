"use client";

import { placeOrder } from "@/actions/checkout";
import { useCart } from "@/components/cart/cart-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cartTotal, lineTotal } from "@/lib/cart";
import { CANADIAN_PROVINCES, checkoutAddressSchema } from "@/lib/checkout";
import type { Address } from "@/payload-types";
import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, type Control } from "react-hook-form";
import { z } from "zod";

type Customer = {
  name: string;
  email: string;
  phone: string;
};

type CheckoutFormProps = {
  customer: Customer;
  savedShipping: Address | null;
  savedBilling: Address | null;
};

type AddressValues = z.infer<typeof checkoutAddressSchema>;

const checkoutFormSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required.").max(200),
    phone: z.string().trim().min(1, "Phone is required.").max(40),
    shippingAddress: checkoutAddressSchema,
    billingSameAsShipping: z.boolean(),
    billingAddress: checkoutAddressSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (!(data.billingSameAsShipping || data.billingAddress)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["billingAddress"],
        message: "Billing address is required.",
      });
    }
  });

type CheckoutFormValues = z.infer<typeof checkoutFormSchema>;

const ADDRESS_COMPARE_FIELDS = [
  "recipient",
  "line1",
  "line2",
  "city",
  "province",
  "postalCode",
  "country",
] as const;

function addressesMatch(a: Address | null, b: Address | null): boolean {
  if (!(a && b)) return a === b;
  return ADDRESS_COMPARE_FIELDS.every(
    (field) => (a[field] ?? "") === (b[field] ?? "")
  );
}

function emptyAddress(recipient: string): AddressValues {
  return {
    recipient,
    line1: "",
    line2: "",
    city: "",
    province: "ON",
    postalCode: "",
    country: "Canada",
  };
}

function provinceCode(
  value: string | null | undefined
): AddressValues["province"] {
  return (CANADIAN_PROVINCES as readonly string[]).includes(value ?? "")
    ? (value as AddressValues["province"])
    : "ON";
}

function toFormAddress(
  address: Address | null,
  fallbackRecipient: string
): AddressValues {
  if (!address) return emptyAddress(fallbackRecipient);
  return {
    recipient: address.recipient || fallbackRecipient,
    line1: address.line1 || "",
    line2: address.line2 || "",
    city: address.city || "",
    province: provinceCode(address.province),
    postalCode: address.postalCode || "",
    country: address.country || "Canada",
  };
}

function AddressFields({
  prefix,
  control,
}: {
  prefix: "shippingAddress" | "billingAddress";
  control: Control<CheckoutFormValues>;
}) {
  return (
    <div className="mt-4 grid gap-4">
      <FormField
        control={control}
        name={`${prefix}.recipient`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>Recipient *</FormLabel>
            <FormControl>
              <Input autoComplete="name" aria-required="true" {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name={`${prefix}.line1`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>Street address *</FormLabel>
            <FormControl>
              <Input
                autoComplete="address-line1"
                aria-required="true"
                {...field}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name={`${prefix}.line2`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>Apt / unit (optional)</FormLabel>
            <FormControl>
              <Input autoComplete="address-line2" {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={control}
          name={`${prefix}.city`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>City *</FormLabel>
              <FormControl>
                <Input
                  autoComplete="address-level2"
                  aria-required="true"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={control}
          name={`${prefix}.province`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>Province *</FormLabel>
              <FormControl>
                <select
                  className="mb-3 block h-10 w-full appearance-none rounded border border-input bg-gray-200 px-3 py-2 text-sm shadow-sm transition-colors focus-visible:bg-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-destructive"
                  aria-required="true"
                  {...field}
                >
                  {CANADIAN_PROVINCES.map((province) => (
                    <option key={province} value={province}>
                      {province}
                    </option>
                  ))}
                </select>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={control}
          name={`${prefix}.postalCode`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>Postal code *</FormLabel>
              <FormControl>
                <Input
                  autoComplete="postal-code"
                  placeholder="M6G 3Y9"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={control}
          name={`${prefix}.country`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>Country *</FormLabel>
              <FormControl>
                <Input
                  autoComplete="country-name"
                  aria-required="true"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
    </div>
  );
}

export function CheckoutForm({
  customer,
  savedShipping,
  savedBilling,
}: CheckoutFormProps) {
  const router = useRouter();
  const { state, dispatch } = useCart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [notesOpen, setNotesOpen] = useState<Record<string, boolean>>({});

  const form = useForm<CheckoutFormValues>({
    resolver: zodResolver(checkoutFormSchema),
    defaultValues: {
      name: customer.name,
      phone: customer.phone,
      shippingAddress: toFormAddress(savedShipping, customer.name),
      billingSameAsShipping:
        savedBilling == null || addressesMatch(savedBilling, savedShipping),
      billingAddress: toFormAddress(
        savedBilling ?? savedShipping,
        customer.name
      ),
    },
  });

  const lines = state.lines;
  const subtotal = cartTotal(state);
  const billingSameAsShipping = form.watch("billingSameAsShipping");

  async function onSubmit(values: CheckoutFormValues) {
    setBusy(true);
    setError(null);

    const billingAddress = values.billingSameAsShipping
      ? values.shippingAddress
      : (values.billingAddress ?? values.shippingAddress);

    const result = await placeOrder({
      lines: lines.map((line) => ({
        productId: line.productId,
        variantId: line.variantId,
        optionIds: line.optionIds,
        quantity: line.quantity,
        printFileId: line.printFileId ?? null,
        notes: notes[line.id]?.trim() || null,
      })),
      contact: {
        name: values.name,
        email: customer.email,
        phone: values.phone,
      },
      shippingAddress: values.shippingAddress,
      billingSameAsShipping: values.billingSameAsShipping,
      billingAddress,
    });

    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }

    dispatch({ type: "clear" });
    router.push(`/checkout/confirmation?order=${result.orderId}`);
  }

  if (lines.length === 0) {
    return (
      <div className="rounded-lg border p-8 text-center">
        <h2 className="text-xl font-bold text-secondary-foreground">
          Your cart is empty
        </h2>
        <p className="mt-2 text-muted-foreground">
          Add a print product before checking out.
        </p>
        <Button asChild className="mt-4">
          <Link href="/print-products">Browse print products</Link>
        </Button>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        noValidate
        className="grid gap-8 lg:grid-cols-[1fr_20rem]"
      >
        <div className="grid gap-6">
          <section className="rounded-lg border p-5">
            <h2 className="text-lg font-semibold text-secondary-foreground">
              Your items
            </h2>
            <ul className="mt-4 divide-y">
              {lines.map((line) => (
                <li
                  key={line.id}
                  className="grid gap-2 py-4 first:pt-0 last:pb-0"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{line.productName}</p>
                      <p className="text-sm text-muted-foreground">
                        {line.variantName}
                        {line.optionLabels.length > 0
                          ? ` · ${line.optionLabels.join(" · ")}`
                          : ""}
                        {" · "}Qty {line.quantity}
                      </p>
                      {line.printFileName && (
                        <p className="text-sm text-muted-foreground">
                          Artwork: {line.printFileName}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 font-semibold">
                      ${lineTotal(line).toFixed(2)}
                    </span>
                  </div>

                  {notesOpen[line.id] ? (
                    <div>
                      <Textarea
                        aria-label={`Notes for ${line.productName}`}
                        placeholder="e.g. special instructions for this item"
                        value={notes[line.id] ?? ""}
                        onChange={(event) =>
                          setNotes((current) => ({
                            ...current,
                            [line.id]: event.target.value,
                          }))
                        }
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="justify-self-start text-sm font-medium text-primary underline-offset-4 hover:underline"
                      onClick={() =>
                        setNotesOpen((current) => ({
                          ...current,
                          [line.id]: true,
                        }))
                      }
                    >
                      Add notes
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-lg border p-5">
            <h2 className="text-lg font-semibold text-secondary-foreground">
              Contact
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name *</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete="name"
                        aria-required="true"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Phone *</FormLabel>
                    <FormControl>
                      <Input
                        type="tel"
                        autoComplete="tel"
                        aria-required="true"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="sm:col-span-2">
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <Input
                    type="email"
                    readOnly
                    autoComplete="email"
                    value={customer.email}
                    className="cursor-not-allowed text-muted-foreground"
                  />
                </FormItem>
              </div>
            </div>
          </section>

          <section className="rounded-lg border p-5">
            <h2 className="text-lg font-semibold text-secondary-foreground">
              Shipping address
            </h2>
            <AddressFields prefix="shippingAddress" control={form.control} />
          </section>

          <section className="rounded-lg border p-5">
            <FormField
              control={form.control}
              name="billingSameAsShipping"
              render={({ field }) => (
                <FormItem className="flex items-center gap-2 space-y-0">
                  <FormControl>
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={(checked) =>
                        field.onChange(checked === true)
                      }
                    />
                  </FormControl>
                  <FormLabel className="font-normal">
                    Billing address same as shipping
                  </FormLabel>
                </FormItem>
              )}
            />
            {!billingSameAsShipping && (
              <>
                <h2 className="mt-4 text-lg font-semibold text-secondary-foreground">
                  Billing address
                </h2>
                <AddressFields prefix="billingAddress" control={form.control} />
              </>
            )}
          </section>
        </div>

        <aside className="h-fit rounded-lg border p-5 lg:sticky lg:top-24">
          <h2 className="text-lg font-semibold text-secondary-foreground">
            Summary
          </h2>
          <div className="mt-4 flex items-center justify-between">
            <span className="text-muted-foreground">Subtotal</span>
            <span className="font-semibold">${subtotal.toFixed(2)} CAD</span>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            Prices are re-quoted at checkout. HST (13%) and shipping are added
            when you place the order.
          </p>
          {error && (
            <p className="mt-4 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" className="mt-4 w-full" disabled={busy}>
            {busy ? "Placing order…" : "Place order"}
          </Button>
          <p className="mt-3 text-xs text-muted-foreground">
            By placing this order you agree to be contacted about artwork and
            production. A separate invoice follows.
          </p>
        </aside>
      </form>
    </Form>
  );
}
