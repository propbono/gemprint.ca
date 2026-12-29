"use client";

import { resendCustomerVerification } from "@/actions/account";
import { placeOrder } from "@/actions/checkout";
import { startPayment } from "@/actions/payment";
import { useCart } from "@/components/cart/cart-provider";
import { StepCircle } from "@/components/rebuild-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import {
  FUNNEL_EVENTS,
  buildCheckoutFailedProps,
  buildOrderPlacedProps,
} from "@/lib/analytics";
import { captureEvent } from "@/lib/capture";
import {
  type CartLine,
  cartTotal,
  designServiceTotal,
  lineDesignFee,
  lineHasArtwork,
  lineTotal,
} from "@/lib/cart";
import {
  CANADIAN_PROVINCES,
  type OrderTotals,
  type ShippingPricing,
  type ShippingResult,
  computeShipping,
  computeTotals,
} from "@/lib/checkout";
import { checkoutAddressSchema } from "@/lib/checkout-schemas";
import { formatDesignFee } from "@/lib/design-service";
import { responsiveImage } from "@/lib/responsive-image";
import { roundMoney } from "@/lib/money";
import {
  joinPaymentMethods,
  paymentMethodCopyLabel,
} from "@/lib/payments/copy";
import type { PaymentMethodOption } from "@/lib/payments/types";
import type { Address } from "@/payload-types";
import {
  ADDRESS,
  OPENING_HOURS_DISPLAY,
  PHONE_DISPLAY,
  PHONE_TEL,
} from "@/utils/constants";
import { zodResolver } from "@hookform/resolvers/zod";
import { StorefrontLink } from "@/components/storefront-link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { type Control, useForm } from "react-hook-form";
import { LuFileCheck2, LuLock, LuMapPin, LuTruck } from "react-icons/lu";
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
  shippingPricing: ShippingPricing;
  paymentMethods?: PaymentMethodOption[];
};

type PlacedOrder = {
  orderId: number;
  orderNumber: string;
  totals: OrderTotals;
};

const PLACED_ORDER_STORAGE_KEY = "gemprint:checkout:placed-order";

type StoredPlacedOrder = {
  customerEmail: string;
  order: PlacedOrder;
};

function isPlacedOrder(value: unknown): value is PlacedOrder {
  if (!value || typeof value !== "object") return false;
  const candidate = value as PlacedOrder;
  return (
    typeof candidate.orderId === "number" &&
    typeof candidate.orderNumber === "string" &&
    candidate.totals != null &&
    typeof candidate.totals.total === "number"
  );
}

function readPlacedOrder(customerEmail: string): PlacedOrder | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PLACED_ORDER_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const stored = parsed as StoredPlacedOrder;
    if (
      typeof stored.customerEmail !== "string" ||
      stored.customerEmail.toLowerCase() !== customerEmail.toLowerCase()
    ) {
      window.sessionStorage.removeItem(PLACED_ORDER_STORAGE_KEY);
      return null;
    }
    return isPlacedOrder(stored.order) ? stored.order : null;
  } catch {
    return null;
  }
}

function persistPlacedOrder(customerEmail: string, order: PlacedOrder): void {
  if (typeof window === "undefined") return;
  try {
    const blob: StoredPlacedOrder = { customerEmail, order };
    window.sessionStorage.setItem(
      PLACED_ORDER_STORAGE_KEY,
      JSON.stringify(blob)
    );
  } catch {}
}

function clearPlacedOrder(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PLACED_ORDER_STORAGE_KEY);
  } catch {}
}

type AddressValues = z.infer<typeof checkoutAddressSchema>;
type AddressInput = z.input<typeof checkoutAddressSchema>;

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

type CheckoutFormInput = z.input<typeof checkoutFormSchema>;
type CheckoutFormValues = z.output<typeof checkoutFormSchema>;

const ADDRESS_COMPARE_FIELDS = [
  "recipient",
  "line1",
  "line2",
  "city",
  "province",
  "postalCode",
  "country",
] as const;

const SHOP_ADDRESS: Omit<AddressValues, "recipient"> = {
  line1: "315-2 Lambertlodge Ave",
  line2: "",
  city: "Toronto",
  province: "ON",
  postalCode: "M6G 3Y9",
  country: "Canada",
};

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
  control: Control<CheckoutFormInput>;
}) {
  return (
    <div className="grid gap-4">
      <FormField
        control={control}
        name={`${prefix}.recipient`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>Recipient *</FormLabel>
            <FormControl>
              <Input
                autoComplete="name"
                aria-required="true"
                className="h-11 rounded-lg"
                {...field}
              />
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
                className="h-11 rounded-lg"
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
              <Input
                autoComplete="address-line2"
                className="h-11 rounded-lg"
                {...field}
              />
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
                  className="h-11 rounded-lg"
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
                  className="mb-3 block h-11 w-full appearance-none rounded-lg border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors focus-visible:bg-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-destructive"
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
                  className="h-11 rounded-lg uppercase"
                  {...field}
                />
              </FormControl>
              <FormDescription>Format: A1A 1A1</FormDescription>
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
                  className="h-11 rounded-lg"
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

function RadioDot({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border-2 border-foreground"
    >
      {selected && <span className="size-2 rounded-full bg-foreground" />}
    </span>
  );
}

function SectionHeading({ number, title }: { number: number; title: string }) {
  return (
    <legend className="mb-4 flex items-center gap-2.5 text-xl font-bold tracking-tight">
      <StepCircle className="size-7 text-sm">{number}</StepCircle>
      {title}
    </legend>
  );
}

function submitLabel(busy: boolean, hasPaymentStep: boolean): string {
  if (busy) return "Placing order…";
  return hasPaymentStep ? "Continue to payment" : "Place order";
}

function artworkEmailNoteSuffix(line: CartLine): string {
  return line.artworkEmailRequired === true
    ? " · Artwork to be emailed after ordering (over 64 MB)"
    : "";
}

function LineArtworkEmailNotice({ line }: { line: CartLine }) {
  if (line.artworkEmailRequired !== true) return null;
  return (
    <p
      data-testid="checkout-line-artwork-email"
      className="text-xs text-muted-foreground"
    >
      Your file was over the 64 MB upload limit — after you place the order,
      email it to orders@gemprint.ca with your order number and we&apos;ll match
      it to this item.
    </p>
  );
}

function LineArtworkEmailSummary({ line }: { line: CartLine }) {
  if (line.artworkEmailRequired !== true) return null;
  return (
    <span className="font-mono text-xs text-muted-foreground">
      Artwork to be emailed after ordering
    </span>
  );
}

function checkoutBlocked(state: { lines: CartLine[] }): boolean {
  return (
    state.lines.length === 0 ||
    state.lines.some((line) => !lineHasArtwork(line))
  );
}

function CheckoutBlockedNotice({ empty }: { empty: boolean }) {
  if (empty) {
    return (
      <div className="rounded-2xl border p-10 text-center">
        <h2 className="text-xl font-bold text-foreground">
          Your cart is empty
        </h2>
        <p className="mt-2 text-muted-foreground">
          Add a print product before checking out.
        </p>
        <StorefrontLink
          href="/print-products"
          className="mt-5 inline-flex h-11 items-center justify-center rounded-lg bg-primary px-6 text-base font-bold text-primary-foreground hover:bg-primary/90"
        >
          Browse print products
        </StorefrontLink>
      </div>
    );
  }
  return (
    <div
      data-testid="checkout-artwork-blocked"
      className="mx-auto max-w-xl rounded-2xl border p-8 text-center"
    >
      <h2 className="text-2xl font-bold tracking-tight">
        Artwork required before checkout
      </h2>
      <p className="mt-2 text-muted-foreground">
        Attach artwork to every item before checkout, or choose &ldquo;Design it
        for me&rdquo;. If your file is over 64 MB, select it in the cart and
        we&apos;ll show you how to email it after ordering.
      </p>
      <StorefrontLink
        href="/cart"
        className="mt-6 inline-flex h-11 items-center justify-center rounded-lg bg-primary px-6 text-base font-bold text-primary-foreground hover:bg-primary/90"
      >
        Back to cart
      </StorefrontLink>
    </div>
  );
}

function PaymentNote({ methods }: { methods: PaymentMethodOption[] }) {
  const automatic = methods.filter((method) => method.mode === "automatic");
  const manual = methods.filter((method) => method.mode === "manual");

  if (methods.length === 0) {
    return (
      <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <LuLock className="size-3.5" aria-hidden="true" />
          No payment is taken now — this order is placed as a quote.
        </p>
        <p className="text-sm text-muted-foreground">
          A real person checks your artwork and follows up with an invoice
          before anything goes to press.
        </p>
        <div className="grid grid-cols-[1fr_6rem_5rem] gap-2">
          <span className="flex h-11 items-center rounded-md border bg-muted/50 px-3 font-mono text-sm text-muted-foreground">
            Card details collected later
          </span>
          <span className="flex h-11 items-center rounded-md border bg-muted/50 px-3 font-mono text-sm text-muted-foreground">
            MM / YY
          </span>
          <span className="flex h-11 items-center rounded-md border bg-muted/50 px-3 font-mono text-sm text-muted-foreground">
            CVC
          </span>
        </div>
      </div>
    );
  }

  const automaticSummary = joinPaymentMethods(
    automatic.map((method) => paymentMethodCopyLabel(method.id, method.label))
  );
  const manualSummary = joinPaymentMethods(
    manual.map((method) => paymentMethodCopyLabel(method.id, method.label))
  );

  const note =
    automatic.length > 0 && manual.length > 0
      ? `Pay by ${automaticSummary} on our payment provider's secure hosted page — we never see or store your card details — or by ${manualSummary} from your online banking.`
      : automatic.length > 0
        ? "Payments are processed securely on our payment provider's hosted page — we never see or store your card details."
        : `Pay by ${manualSummary} from your online banking — we mark your order paid when your transfer arrives.`;

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <LuLock className="size-3.5" aria-hidden="true" />
        You&apos;ll choose a payment method on the next step.
      </p>
      <p className="text-sm text-muted-foreground">{note}</p>
    </div>
  );
}

function PaymentMethodStep({
  order,
  methods,
  selectedId,
  onSelect,
  onPay,
  onCancel,
  paying,
  error,
}: {
  order: PlacedOrder;
  methods: PaymentMethodOption[];
  selectedId: string;
  onSelect: (id: string) => void;
  onPay: () => void;
  onCancel: () => void;
  paying: boolean;
  error: string | null;
}) {
  const selectedMethod = methods.find((method) => method.id === selectedId);
  const manual = selectedMethod?.mode === "manual";
  return (
    <div className="rounded-2xl border p-6 md:p-8">
      <div className="flex items-center gap-2 text-xl font-bold tracking-tight">
        <StepCircle className="size-7 text-sm">4</StepCircle>
        Payment
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        Order{" "}
        <span className="font-mono font-bold text-foreground">
          {order.orderNumber}
        </span>{" "}
        · total{" "}
        <span className="font-bold text-foreground">
          ${order.totals.total.toFixed(2)} CAD
        </span>
      </p>

      <fieldset className="mt-6">
        <legend className="sr-only">Payment method</legend>
        <div className="flex flex-col gap-2">
          {methods.map((method) => {
            const selected = selectedId === method.id;
            return (
              <label
                key={method.id}
                className={
                  selected
                    ? `flex items-start gap-3 rounded-lg border border-foreground p-4 ring-1 ring-foreground ${paying ? "pointer-events-none opacity-50" : "cursor-pointer"}`
                    : `flex items-start gap-3 rounded-lg border p-4 ${paying ? "pointer-events-none opacity-50" : "cursor-pointer hover:bg-muted"}`
                }
              >
                <input
                  type="radio"
                  name="payment-method"
                  value={method.id}
                  checked={selected}
                  onChange={() => onSelect(method.id)}
                  disabled={paying}
                  className="sr-only"
                />
                <RadioDot selected={selected} />
                <span className="flex flex-1 flex-col">
                  <span className="font-medium">{method.label}</span>
                  <span className="text-sm text-muted-foreground">
                    {method.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {error && (
        <p className="mt-4 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <Button
        type="button"
        onClick={onPay}
        className="mt-6 h-12 w-full rounded-lg text-base font-bold"
        pending={paying}
        pendingLabel={
          manual ? "Starting payment…" : "Redirecting to secure payment…"
        }
        disabled={paying}
      >
        {manual ? "Continue to payment instructions" : "Pay now"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={onCancel}
        className="mt-2 h-11 w-full rounded-lg text-sm font-medium"
        disabled={paying}
      >
        Cancel payment and start over
      </Button>
      <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <LuLock className="size-3.5" aria-hidden="true" />
        {manual
          ? "You'll get instructions for sending your payment on the next screen."
          : "You'll be redirected to a secure hosted page to complete your payment — we never see or store your card details."}
      </p>
    </div>
  );
}

export function deliveryLabel(
  deliveryMethod: "shipping" | "pickup",
  shipping: ShippingResult
): string {
  if (deliveryMethod === "pickup") return "Free pickup";
  if (!shipping.ok) {
    return "Enter postal code to see the shipping rate";
  }
  if (shipping.waived) return "Free";
  return `$${shipping.rate.toFixed(2)}`;
}

function shippingQuotePostalCode(
  deliveryMethod: "shipping" | "pickup",
  remembered: AddressInput | null,
  shippingAddress: AddressInput
): string {
  return deliveryMethod === "pickup" && remembered
    ? remembered.postalCode
    : shippingAddress.postalCode;
}

function ResendVerificationButton({ email }: { email: string }) {
  const { toast } = useToast();
  const [resending, setResending] = useState(false);

  async function handleResend() {
    setResending(true);
    let result: Awaited<ReturnType<typeof resendCustomerVerification>>;
    try {
      result = await resendCustomerVerification({ email });
    } catch {
      result = {
        ok: false,
        error: "Could not resend the verification email. Please try again.",
      };
    }
    setResending(false);
    if (result.ok) {
      toast({
        title: "Verification email sent",
        description: result.message,
      });
    } else {
      toast({
        variant: "destructive",
        title: "Could not resend verification email",
        description: result.error,
      });
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleResend}
      pending={resending}
      pendingLabel="Sending…"
    >
      Resend verification email
    </Button>
  );
}

function CheckoutErrorNotice({
  error,
  emailUnverified,
  customerEmail,
}: {
  error: string | null;
  emailUnverified: boolean;
  customerEmail: string;
}) {
  if (!error) return null;
  return (
    <div className="grid gap-2" role="alert">
      <p className="text-sm text-destructive">{error}</p>
      {emailUnverified ? (
        <ResendVerificationButton email={customerEmail} />
      ) : null}
    </div>
  );
}

export function CheckoutForm({
  customer,
  savedShipping,
  savedBilling,
  shippingPricing,
  paymentMethods = [],
}: CheckoutFormProps) {
  const router = useRouter();
  const { state, dispatch, hydrated } = useCart();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [emailUnverified, setEmailUnverified] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [notesOpen, setNotesOpen] = useState<Record<string, boolean>>({});
  const [deliveryMethod, setDeliveryMethod] = useState<"shipping" | "pickup">(
    "shipping"
  );
  const [placedOrder, setPlacedOrder] = useState<PlacedOrder | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<string>(
    paymentMethods[0]?.id ?? ""
  );
  const [paying, setPaying] = useState(false);
  const shippingAddressBeforePickup = useRef<AddressInput | null>(null);

  const form = useForm<CheckoutFormInput, unknown, CheckoutFormValues>({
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

  useEffect(() => {
    if (!hydrated) return;
    if (state.lines.length > 0) return;
    const persisted = readPlacedOrder(customer.email);
    if (persisted) setPlacedOrder(persisted);
  }, [hydrated, state.lines.length, customer.email]);

  const lines = state.lines;
  // `subtotal` is the taxable base: print lines plus any design-service fees.
  const subtotal = cartTotal(state);
  const designTotal = designServiceTotal(state);
  const itemsSubtotal = roundMoney(subtotal - designTotal);
  const billingSameAsShipping = form.watch("billingSameAsShipping");
  const shippingAddress = form.watch("shippingAddress");
  // Quote shipping from the postal code regardless of the selected delivery
  // method so the Standard shipping row always shows the live rate for that
  // address; pickup simply zeroes the charge in the order summary.
  const shippingQuote: ShippingResult = computeShipping({
    pricing: shippingPricing,
    subtotal,
    surcharges: lines.map((line) => line.shippingSurcharge ?? 0),
    postalCode: shippingQuotePostalCode(
      deliveryMethod,
      shippingAddressBeforePickup.current,
      shippingAddress
    ),
  });
  const shipping: ShippingResult =
    deliveryMethod === "pickup"
      ? { ok: true, band: "gta", rate: 0, waived: false }
      : shippingQuote;
  const totals = computeTotals(subtotal, shipping.ok ? shipping.rate : 0);

  // Keep the billing address out of the form values while "same as shipping"
  // (so the optional schema skips it) and restore it whenever a separate
  // billing address is needed.
  useEffect(() => {
    if (deliveryMethod === "shipping" && billingSameAsShipping) {
      form.setValue("billingAddress", undefined, { shouldValidate: false });
    } else if (!form.getValues("billingAddress")) {
      form.setValue(
        "billingAddress",
        toFormAddress(savedBilling ?? savedShipping, customer.name),
        { shouldValidate: false }
      );
    }
  }, [
    deliveryMethod,
    billingSameAsShipping,
    form,
    customer.name,
    savedBilling,
    savedShipping,
  ]);

  // Pickup ships nowhere: auto-fill the shop address (the server ignores it
  // and skips the shipping charge) and hide the address fields. Remember the
  // customer's address so returning to shipping restores it instead of keeping
  // the shop address in the form.
  useEffect(() => {
    if (deliveryMethod === "pickup") {
      if (shippingAddressBeforePickup.current == null) {
        shippingAddressBeforePickup.current = form.getValues("shippingAddress");
      }
      form.setValue(
        "shippingAddress",
        { ...SHOP_ADDRESS, recipient: customer.name },
        { shouldValidate: false }
      );
    } else if (shippingAddressBeforePickup.current) {
      form.setValue("shippingAddress", shippingAddressBeforePickup.current, {
        shouldValidate: false,
      });
      shippingAddressBeforePickup.current = null;
    }
  }, [deliveryMethod, form, customer.name]);

  async function onSubmit(values: CheckoutFormValues) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    setEmailUnverified(false);

    const isPickup = deliveryMethod === "pickup";
    const billingSameAsShipping = isPickup
      ? false
      : values.billingSameAsShipping;
    const billingAddress = billingSameAsShipping
      ? values.shippingAddress
      : (values.billingAddress ?? values.shippingAddress);

    let result: Awaited<ReturnType<typeof placeOrder>>;
    try {
      result = await placeOrder({
        lines: lines.map((line) => ({
          productId: line.productId,
          variantId: line.variantId,
          optionIds: line.optionIds,
          quantity: line.quantity,
          designService: line.designService === true,
          printFileId: line.printFileId ?? null,
          uploadToken: line.uploadToken ?? null,
          artworkEmailRequired: line.artworkEmailRequired === true,
          notes: notes[line.id]?.trim() || null,
        })),
        contact: {
          name: values.name,
          email: customer.email,
          phone: values.phone,
        },
        deliveryMethod,
        shippingAddress: values.shippingAddress,
        billingSameAsShipping,
        billingAddress,
      });
    } catch {
      captureEvent(
        FUNNEL_EVENTS.checkoutFailed,
        buildCheckoutFailedProps({
          reason: "request_failed",
          itemCount: lines.length,
        })
      );
      setError("Could not place your order. Please try again.");
      toast({
        variant: "destructive",
        title: "Could not place order",
        description: "Could not place your order. Please try again.",
      });
      setBusy(false);
      submittingRef.current = false;
      return;
    }

    if (!result.ok) {
      captureEvent(
        FUNNEL_EVENTS.checkoutFailed,
        buildCheckoutFailedProps({
          reason: result.error,
          itemCount: lines.length,
        })
      );
      setEmailUnverified(result.code === "email_unverified");
      setError(result.error);
      toast({
        variant: "destructive",
        title: "Could not place order",
        description: result.error,
      });
      setBusy(false);
      submittingRef.current = false;
      return;
    }

    captureEvent(
      FUNNEL_EVENTS.orderPlaced,
      buildOrderPlacedProps({
        orderNumber: result.orderNumber,
        itemCount: lines.length,
        subtotal: result.totals.subtotal,
        hst: result.totals.tax,
        shipping: result.totals.shipping,
        total: result.totals.total,
      })
    );

    // The order is placed and the cart is cleared; payment (when any rail is
    // enabled) is a separate step on that order.
    dispatch({ type: "clear" });

    if (paymentMethods.length > 0) {
      const placed = {
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        totals: result.totals,
      };
      persistPlacedOrder(customer.email, placed);
      setPlacedOrder(placed);
      setSelectedProviderId(paymentMethods[0].id);
      setBusy(false);
      return;
    }

    clearPlacedOrder();
    router.push(`/checkout/confirmation?order=${result.orderId}`);
  }

  function cancelPayment() {
    clearPlacedOrder();
    setPlacedOrder(null);
    setError(null);
  }

  async function onPay() {
    if (!placedOrder) return;
    setPaying(true);
    setError(null);

    let result: Awaited<ReturnType<typeof startPayment>>;
    try {
      result = await startPayment({
        orderId: placedOrder.orderId,
        providerId: selectedProviderId,
      });
    } catch {
      setError("Could not start your payment. Please try again.");
      setPaying(false);
      return;
    }

    if (!result.ok) {
      setError(result.error);
      setPaying(false);
      return;
    }

    // Hand the browser to the hosted Checkout Session (external URL).
    clearPlacedOrder();
    window.location.assign(result.redirectTo);
  }

  // `placedOrder` is only set when at least one payment provider is enabled
  // (see `onSubmit`), so a non-null value means the payment step is shown.
  if (placedOrder) {
    return (
      <div className="mx-auto max-w-2xl">
        <PaymentMethodStep
          order={placedOrder}
          methods={paymentMethods}
          selectedId={selectedProviderId}
          onSelect={setSelectedProviderId}
          onPay={onPay}
          onCancel={cancelPayment}
          paying={paying}
          error={error}
        />
      </div>
    );
  }

  if (checkoutBlocked(state)) {
    return <CheckoutBlockedNotice empty={lines.length === 0} />;
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        noValidate
        className="grid gap-14 lg:grid-cols-[1fr_26rem]"
      >
        <div className="flex min-w-0 flex-col gap-10">
          <fieldset className="flex flex-col gap-4">
            <SectionHeading number={1} title="Contact" />
            <div className="grid gap-4 sm:grid-cols-2">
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
                        className="h-11 rounded-lg"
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
                    <FormLabel>
                      Phone{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        For questions about your files
                      </span>
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="tel"
                        autoComplete="tel"
                        aria-required="true"
                        className="h-11 rounded-lg"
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
                    className="h-11 cursor-not-allowed rounded-lg text-muted-foreground"
                  />
                </FormItem>
              </div>
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-4">
            <SectionHeading number={2} title="Delivery" />
            <div className="flex flex-col gap-2">
              <button
                type="button"
                aria-pressed={deliveryMethod === "pickup"}
                onClick={() => setDeliveryMethod("pickup")}
                className={
                  deliveryMethod === "pickup"
                    ? "flex items-start gap-3 rounded-lg border border-foreground p-4 text-left ring-1 ring-foreground"
                    : "flex items-start gap-3 rounded-lg border p-4 text-left hover:bg-muted"
                }
              >
                <RadioDot selected={deliveryMethod === "pickup"} />
                <span className="flex flex-1 flex-col">
                  <span className="font-medium">Pickup in Toronto</span>
                  <span className="text-sm text-muted-foreground">
                    Free · we&apos;ll email you when it&apos;s ready
                  </span>
                </span>
                <span className="font-medium tabular-nums">Free</span>
              </button>
              <button
                type="button"
                aria-pressed={deliveryMethod === "shipping"}
                onClick={() => setDeliveryMethod("shipping")}
                className={
                  deliveryMethod === "shipping"
                    ? "flex items-start gap-3 rounded-lg border border-foreground p-4 text-left ring-1 ring-foreground"
                    : "flex items-start gap-3 rounded-lg border p-4 text-left hover:bg-muted"
                }
              >
                <RadioDot selected={deliveryMethod === "shipping"} />
                <span className="flex flex-1 flex-col">
                  <span className="flex items-center gap-1.5 font-medium">
                    <LuTruck
                      className="size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    Standard shipping
                  </span>
                  <span className="text-sm text-muted-foreground">
                    Across Canada
                  </span>
                </span>
                <span className="text-right text-sm font-medium tabular-nums">
                  {deliveryLabel("shipping", shippingQuote)}
                </span>
              </button>
            </div>

            {deliveryMethod === "pickup" ? (
              <div className="flex items-start gap-3 rounded-lg bg-muted p-4 text-sm">
                <LuMapPin
                  className="mt-0.5 size-4 shrink-0 text-foreground"
                  aria-hidden="true"
                />
                <span className="flex flex-col gap-1">
                  <span className="font-medium">Our Toronto shop</span>
                  <span className="text-muted-foreground">{ADDRESS}</span>
                  <span className="text-muted-foreground">
                    {OPENING_HOURS_DISPLAY} ·{" "}
                    <a
                      href={`tel:${PHONE_TEL}`}
                      className="font-medium text-foreground hover:underline"
                    >
                      {PHONE_DISPLAY}
                    </a>
                  </span>
                </span>
              </div>
            ) : (
              <AddressFields prefix="shippingAddress" control={form.control} />
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-4">
            <SectionHeading number={3} title="Payment" />
            <PaymentNote methods={paymentMethods} />

            {deliveryMethod === "shipping" && (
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
            )}

            {((deliveryMethod === "shipping" && !billingSameAsShipping) ||
              deliveryMethod === "pickup") && (
              <>
                <h3 className="text-lg font-semibold text-foreground">
                  Billing address
                </h3>
                <AddressFields prefix="billingAddress" control={form.control} />
              </>
            )}
          </fieldset>

          {/* Item notes. */}
          <section className="rounded-2xl border p-5">
            <h2 className="text-lg font-bold">Order notes</h2>
            <ul className="mt-4 grid gap-4">
              {lines.map((line) => (
                <li key={line.id} className="grid gap-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{line.productName}</p>
                      <p className="font-mono text-xs text-muted-foreground">
                        Qty {line.quantity}
                        {line.printFileName
                          ? ` · Artwork: ${line.printFileName}`
                          : ""}
                        {artworkEmailNoteSuffix(line)}
                      </p>
                      <LineArtworkEmailNotice line={line} />
                      {line.designService === true && (
                        <p
                          data-testid="checkout-line-design-service"
                          className="text-xs text-muted-foreground"
                        >
                          + design service{" "}
                          {formatDesignFee(lineDesignFee(line))}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums">
                      ${lineTotal(line).toFixed(2)}
                    </span>
                  </div>
                  {notesOpen[line.id] ? (
                    <div className="grid gap-2">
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
                      <button
                        type="button"
                        className="justify-self-start text-sm font-medium underline decoration-primary decoration-2 underline-offset-4"
                        onClick={() =>
                          setNotesOpen((current) => ({
                            ...current,
                            [line.id]: false,
                          }))
                        }
                      >
                        Hide notes
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="justify-self-start text-sm font-medium underline decoration-primary decoration-2 underline-offset-4"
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
        </div>

        <aside className="min-w-0 lg:sticky lg:top-8 lg:self-start">
          <div className="flex flex-col gap-5 rounded-2xl bg-muted p-6">
            <h2 className="text-lg font-bold">Order summary</h2>
            <ul className="flex flex-col gap-4">
              {lines.map((line) => (
                <li key={line.id} className="flex items-center gap-3">
                  <span className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-background ring-1 ring-border">
                    {line.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={line.image}
                        srcSet={responsiveImage(line.image).srcSet}
                        sizes="56px"
                        alt=""
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                    ) : (
                      <LuFileCheck2
                        className="absolute inset-0 m-auto size-5 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-medium">
                      {line.productName}
                    </span>
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {line.quantity} ·{" "}
                      {[line.variantName, ...line.optionLabels]
                        .filter((part) => part)
                        .join(" · ")}
                    </span>
                    <LineArtworkEmailSummary line={line} />
                    {line.designService === true && (
                      <span className="font-mono text-xs text-muted-foreground">
                        + design service {formatDesignFee(lineDesignFee(line))}
                      </span>
                    )}
                  </span>
                  <span className="text-sm font-medium tabular-nums">
                    ${lineTotal(line).toFixed(2)}
                  </span>
                </li>
              ))}
            </ul>
            <dl className="flex flex-col gap-2.5 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd className="font-medium tabular-nums">
                  ${itemsSubtotal.toFixed(2)}
                </dd>
              </div>
              {designTotal > 0 && (
                <div
                  data-testid="summary-design-service"
                  className="flex items-baseline justify-between gap-4"
                >
                  <dt className="text-muted-foreground">Design service</dt>
                  <dd className="font-medium tabular-nums">
                    ${designTotal.toFixed(2)}
                  </dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">Delivery</dt>
                <dd className="font-medium tabular-nums">
                  {deliveryLabel(deliveryMethod, shipping)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">Estimated HST (13%)</dt>
                <dd className="font-medium tabular-nums">
                  ${totals.tax.toFixed(2)}
                </dd>
              </div>
              <div className="my-1.5 border-t" />
              <div className="flex items-baseline justify-between gap-4">
                <dt className="font-medium">Total</dt>
                <dd className="flex items-baseline gap-1.5">
                  <span className="font-mono text-xs text-muted-foreground">
                    CAD
                  </span>
                  <span className="text-2xl font-bold tracking-tight tabular-nums">
                    ${totals.total.toFixed(2)}
                  </span>
                </dd>
              </div>
            </dl>
            <CheckoutErrorNotice
              error={error}
              emailUnverified={emailUnverified}
              customerEmail={customer.email}
            />
            <Button
              type="submit"
              className="h-12 w-full rounded-lg text-base font-bold"
              pending={busy}
              pendingLabel="Placing order…"
            >
              {submitLabel(busy, paymentMethods.length > 0)}
            </Button>
            <p className="text-xs text-muted-foreground">
              By placing this order you agree to be contacted about artwork and
              production. A separate invoice follows.
            </p>
          </div>
        </aside>
      </form>
    </Form>
  );
}
