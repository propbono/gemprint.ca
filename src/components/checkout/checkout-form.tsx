"use client";

import { placeOrder } from "@/actions/checkout";
import { useCart } from "@/components/cart/cart-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cartTotal, lineTotal } from "@/lib/cart";
import type { CheckoutAddress } from "@/lib/checkout";
import type { Address } from "@/payload-types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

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

function emptyAddress(recipient: string): CheckoutAddress {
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

function toFormAddress(
  address: Address | null,
  fallbackRecipient: string
): CheckoutAddress {
  if (!address) return emptyAddress(fallbackRecipient);
  return {
    recipient: address.recipient || fallbackRecipient,
    line1: address.line1 || "",
    line2: address.line2 || "",
    city: address.city || "",
    province: address.province || "ON",
    postalCode: address.postalCode || "",
    country: address.country || "Canada",
  };
}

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

function AddressFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: CheckoutAddress;
  onChange: (field: keyof CheckoutAddress, next: string) => void;
}) {
  return (
    <div className="mt-4 grid gap-4">
      <div>
        <Label htmlFor={`${idPrefix}-recipient`}>Recipient *</Label>
        <Input
          id={`${idPrefix}-recipient`}
          required
          autoComplete="name"
          value={value.recipient}
          onChange={(event) => onChange("recipient", event.target.value)}
        />
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-line1`}>Street address *</Label>
        <Input
          id={`${idPrefix}-line1`}
          required
          autoComplete="address-line1"
          value={value.line1}
          onChange={(event) => onChange("line1", event.target.value)}
        />
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-line2`}>Apt / unit (optional)</Label>
        <Input
          id={`${idPrefix}-line2`}
          autoComplete="address-line2"
          value={value.line2}
          onChange={(event) => onChange("line2", event.target.value)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-city`}>City *</Label>
          <Input
            id={`${idPrefix}-city`}
            required
            autoComplete="address-level2"
            value={value.city}
            onChange={(event) => onChange("city", event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-province`}>Province *</Label>
          <Input
            id={`${idPrefix}-province`}
            required
            autoComplete="address-level1"
            value={value.province}
            onChange={(event) => onChange("province", event.target.value)}
          />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-postalCode`}>Postal code *</Label>
          <Input
            id={`${idPrefix}-postalCode`}
            required
            autoComplete="postal-code"
            placeholder="M6G 3Y9"
            value={value.postalCode}
            onChange={(event) => onChange("postalCode", event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-country`}>Country *</Label>
          <Input
            id={`${idPrefix}-country`}
            required
            autoComplete="country-name"
            value={value.country}
            onChange={(event) => onChange("country", event.target.value)}
          />
        </div>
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
  const [contact, setContact] = useState({
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
  });
  const [shipping, setShipping] = useState<CheckoutAddress>(() =>
    toFormAddress(savedShipping, customer.name)
  );
  const [billing, setBilling] = useState<CheckoutAddress>(() =>
    toFormAddress(savedBilling ?? savedShipping, customer.name)
  );
  const [billingSameAsShipping, setBillingSameAsShipping] = useState(
    savedBilling == null || addressesMatch(savedBilling, savedShipping)
  );

  const lines = state.lines;
  const subtotal = cartTotal(state);

  function setContactField(field: keyof typeof contact, value: string) {
    setContact((current) => ({ ...current, [field]: value }));
  }

  function setShippingField(field: keyof CheckoutAddress, value: string) {
    setShipping((current) => ({ ...current, [field]: value }));
  }

  function setBillingField(field: keyof CheckoutAddress, value: string) {
    setBilling((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const result = await placeOrder({
      lines: lines.map((line) => ({
        productId: line.productId,
        variantId: line.variantId,
        optionIds: line.optionIds,
        quantity: line.quantity,
        printFileId: line.printFileId ?? null,
        notes: notes[line.id]?.trim() || null,
      })),
      contact,
      shippingAddress: shipping,
      billingSameAsShipping,
      billingAddress: billingSameAsShipping ? shipping : billing,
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
    <form
      onSubmit={handleSubmit}
      className="grid gap-8 lg:grid-cols-[1fr_20rem]"
    >
      <div className="grid gap-6">
        <section className="rounded-lg border p-5">
          <h2 className="text-lg font-semibold text-secondary-foreground">
            Your items
          </h2>
          <ul className="mt-4 grid gap-4">
            {lines.map((line) => (
              <li key={line.id} className="grid gap-2">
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
                <div>
                  <Label htmlFor={`note-${line.id}`}>Notes (optional)</Label>
                  <Textarea
                    id={`note-${line.id}`}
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
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-lg border p-5">
          <h2 className="text-lg font-semibold text-secondary-foreground">
            Contact
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="contact-name">Name *</Label>
              <Input
                id="contact-name"
                required
                autoComplete="name"
                value={contact.name}
                onChange={(event) =>
                  setContactField("name", event.target.value)
                }
              />
            </div>
            <div>
              <Label htmlFor="contact-phone">Phone *</Label>
              <Input
                id="contact-phone"
                type="tel"
                required
                autoComplete="tel"
                value={contact.phone}
                onChange={(event) =>
                  setContactField("phone", event.target.value)
                }
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="contact-email">Email</Label>
              <Input
                id="contact-email"
                type="email"
                required
                readOnly
                autoComplete="email"
                value={contact.email}
                className="cursor-not-allowed text-muted-foreground"
              />
            </div>
          </div>
        </section>

        <section className="rounded-lg border p-5">
          <h2 className="text-lg font-semibold text-secondary-foreground">
            Shipping address
          </h2>
          <AddressFields
            idPrefix="shipping"
            value={shipping}
            onChange={setShippingField}
          />
        </section>

        <section className="rounded-lg border p-5">
          <div className="flex items-center gap-2">
            <Checkbox
              id="billing-same"
              checked={billingSameAsShipping}
              onCheckedChange={(checked) =>
                setBillingSameAsShipping(checked === true)
              }
            />
            <Label htmlFor="billing-same" className="font-normal">
              Billing address same as shipping
            </Label>
          </div>
          {!billingSameAsShipping && (
            <>
              <h2 className="mt-4 text-lg font-semibold text-secondary-foreground">
                Billing address
              </h2>
              <AddressFields
                idPrefix="billing"
                value={billing}
                onChange={setBillingField}
              />
            </>
          )}
        </section>
      </div>

      <aside className="h-fit rounded-lg border p-5">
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
  );
}
