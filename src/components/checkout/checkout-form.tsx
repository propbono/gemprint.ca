"use client";

import { placeOrder } from "@/actions/checkout";
import { useCart } from "@/components/cart/cart-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cartTotal, lineTotal } from "@/lib/cart";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

type Customer = {
  name: string;
  email: string;
  phone: string;
};

export function CheckoutForm({ customer }: { customer: Customer }) {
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
  const [address, setAddress] = useState({
    recipient: customer.name,
    line1: "",
    line2: "",
    city: "",
    province: "ON",
    postalCode: "",
    country: "Canada",
  });

  const lines = state.lines;
  const subtotal = cartTotal(state);

  function setContactField(field: keyof typeof contact, value: string) {
    setContact((current) => ({ ...current, [field]: value }));
  }

  function setAddressField(field: keyof typeof address, value: string) {
    setAddress((current) => ({ ...current, [field]: value }));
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
      shippingAddress: address,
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
              <Label htmlFor="contact-name">Name</Label>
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
              <Label htmlFor="contact-phone">Phone</Label>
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
                autoComplete="email"
                value={contact.email}
                onChange={(event) =>
                  setContactField("email", event.target.value)
                }
              />
            </div>
          </div>
        </section>

        <section className="rounded-lg border p-5">
          <h2 className="text-lg font-semibold text-secondary-foreground">
            Shipping address
          </h2>
          <div className="mt-4 grid gap-4">
            <div>
              <Label htmlFor="recipient">Recipient</Label>
              <Input
                id="recipient"
                required
                autoComplete="name"
                value={address.recipient}
                onChange={(event) =>
                  setAddressField("recipient", event.target.value)
                }
              />
            </div>
            <div>
              <Label htmlFor="line1">Street address</Label>
              <Input
                id="line1"
                required
                autoComplete="address-line1"
                value={address.line1}
                onChange={(event) =>
                  setAddressField("line1", event.target.value)
                }
              />
            </div>
            <div>
              <Label htmlFor="line2">Apt / unit (optional)</Label>
              <Input
                id="line2"
                autoComplete="address-line2"
                value={address.line2}
                onChange={(event) =>
                  setAddressField("line2", event.target.value)
                }
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="city">City</Label>
                <Input
                  id="city"
                  required
                  autoComplete="address-level2"
                  value={address.city}
                  onChange={(event) =>
                    setAddressField("city", event.target.value)
                  }
                />
              </div>
              <div>
                <Label htmlFor="province">Province</Label>
                <Input
                  id="province"
                  required
                  autoComplete="address-level1"
                  value={address.province}
                  onChange={(event) =>
                    setAddressField("province", event.target.value)
                  }
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="postalCode">Postal code</Label>
                <Input
                  id="postalCode"
                  required
                  autoComplete="postal-code"
                  placeholder="M6G 3Y9"
                  value={address.postalCode}
                  onChange={(event) =>
                    setAddressField("postalCode", event.target.value)
                  }
                />
              </div>
              <div>
                <Label htmlFor="country">Country</Label>
                <Input
                  id="country"
                  required
                  autoComplete="country-name"
                  value={address.country}
                  onChange={(event) =>
                    setAddressField("country", event.target.value)
                  }
                />
              </div>
            </div>
          </div>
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
