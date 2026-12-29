"use client";

import { sendContactEmail } from "@/actions/contact";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useToast } from "@/components/ui/use-toast";
import { FUNNEL_EVENTS, buildContactSubmitProps } from "@/lib/analytics";
import { captureEvent } from "@/lib/capture";
import { cn } from "@/utils/cn";
import { useRef, useState } from "react";
import { type SubmitHandler, useForm } from "react-hook-form";
import { Heading } from "../heading";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import {
  CONTACT_LIMITS,
  CONTACT_MESSAGES,
  type ContactFormData,
  EMAIL_PATTERN,
  INQUIRY_TYPES,
  PHONE_PATTERN,
  REFERRAL_SOURCES,
} from "./types";

export const ContactForm = ({ className }: { className?: string }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const formMethods = useForm<ContactFormData>({
    defaultValues: {
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      inquiryType: "",
      referralSource: "",
      message: "",
      sendCopy: false,
      requiredInformation: "",
    },
  });

  const onSubmit: SubmitHandler<ContactFormData> = async (
    data: ContactFormData
  ) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const response = await sendContactEmail(data);

      if (response?.error) {
        toast({
          variant: "destructive",
          title: "Error",
          description: response.error,
        });
      }
      if (response.success) {
        if (!data.requiredInformation) {
          captureEvent(
            FUNNEL_EVENTS.contactSubmit,
            buildContactSubmitProps({
              referralSource: data.referralSource,
              inquiryType: data.inquiryType,
            })
          );
        }
        toast({
          variant: "success",
          title: "Success",
          description:
            "Your message has been sent! We'll get back to you soon.",
        });
        formMethods.reset();
      }
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };

  return (
    <Form {...formMethods}>
      <form
        onSubmit={formMethods.handleSubmit(onSubmit)}
        className={cn("space-y-8", className)}
        noValidate
      >
        <Heading as="h2">Contact Us</Heading>
        <fieldset className="-mx-3 mb-6 flex flex-wrap">
          <legend className="sr-only">Your Name</legend>
          <FormField
            control={formMethods.control}
            name="firstName"
            rules={{
              required: CONTACT_MESSAGES.firstNameRequired,
              validate: (value) =>
                value.length <= CONTACT_LIMITS.firstName ||
                CONTACT_MESSAGES.firstNameMax,
            }}
            render={({ field }) => (
              <FormItem className="mb-6 w-full px-3 md:mb-0 md:w-1/2">
                <FormLabel>First Name *</FormLabel>
                <FormControl>
                  <Input placeholder="First Name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={formMethods.control}
            name="lastName"
            rules={{
              validate: (value) =>
                !value ||
                value.length <= CONTACT_LIMITS.lastName ||
                CONTACT_MESSAGES.lastNameMax,
            }}
            render={({ field }) => (
              <FormItem className="w-full px-3 md:w-1/2">
                <FormLabel>Last Name</FormLabel>
                <FormControl>
                  <Input placeholder="Last Name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </fieldset>
        <fieldset className="-mx-3 mb-6 flex flex-wrap">
          <legend className="sr-only">Contact Information</legend>
          <FormField
            control={formMethods.control}
            name="email"
            rules={{
              required: CONTACT_MESSAGES.emailRequired,
              validate: (value) => {
                if (value.length > CONTACT_LIMITS.email)
                  return CONTACT_MESSAGES.emailMax;
                return (
                  EMAIL_PATTERN.test(value) || CONTACT_MESSAGES.emailInvalid
                );
              },
            }}
            render={({ field }) => (
              <FormItem className="mb-6 w-full px-3 md:mb-0 md:w-1/2">
                <FormLabel>Email Address *</FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    placeholder="********@*****.**"
                    autoComplete="email"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={formMethods.control}
            name="phone"
            rules={{
              required: CONTACT_MESSAGES.phoneRequired,
              validate: (value) => {
                if (value.length > CONTACT_LIMITS.phone)
                  return CONTACT_MESSAGES.phoneMax;
                return (
                  PHONE_PATTERN.test(value) || CONTACT_MESSAGES.phoneInvalid
                );
              },
            }}
            render={({ field }) => (
              <FormItem className="w-full px-3 md:w-1/2">
                <FormLabel>Phone Number *</FormLabel>
                <FormControl>
                  <Input
                    type="tel"
                    placeholder="+1 (555) 555-5555"
                    autoComplete="tel"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </fieldset>
        <fieldset className="-mx-3 mb-6 flex flex-wrap">
          <legend className="sr-only">Inquiry Details</legend>
          <FormField
            control={formMethods.control}
            name="inquiryType"
            render={({ field }) => (
              <FormItem className="mb-6 w-full px-3 md:mb-0 md:w-1/2">
                <FormLabel>Inquiry Type</FormLabel>
                <FormControl>
                  <select
                    className="flex h-10 w-full appearance-none rounded-lg border border-input bg-muted px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    value={field.value}
                    onChange={field.onChange}
                  >
                    <option value="">Select what you're interested in…</option>
                    {INQUIRY_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={formMethods.control}
            name="referralSource"
            render={({ field }) => (
              <FormItem className="mb-6 w-full px-3 md:mb-0 md:w-1/2">
                <FormLabel>How did you hear about us?</FormLabel>
                <FormControl>
                  <select
                    className="flex h-10 w-full appearance-none rounded-lg border border-input bg-muted px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    value={field.value ?? ""}
                    onChange={field.onChange}
                  >
                    <option value="">Select (optional)…</option>
                    {REFERRAL_SOURCES.map((source) => (
                      <option key={source} value={source}>
                        {source}
                      </option>
                    ))}
                  </select>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </fieldset>
        <fieldset className="-mx-3 mb-6 flex flex-wrap">
          <legend className="sr-only">Your Message</legend>
          <FormField
            control={formMethods.control}
            name="message"
            rules={{
              required: CONTACT_MESSAGES.messageRequired,
              validate: (value) =>
                value.length <= CONTACT_LIMITS.message ||
                CONTACT_MESSAGES.messageMax,
            }}
            render={({ field }) => (
              <FormItem className="w-full px-3">
                <FormLabel>Your Message *</FormLabel>
                <FormControl>
                  <Textarea
                    rows={10}
                    placeholder="Tell us about your project..."
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </fieldset>
        <fieldset className="-mx-3 mb-6 flex flex-wrap">
          <legend className="sr-only">Submit</legend>
          <div className="flex w-full justify-between px-3">
            <FormField
              control={formMethods.control}
              name="sendCopy"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center gap-2">
                    <FormControl>
                      <Checkbox
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <FormLabel>Send a copy to my email</FormLabel>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              variant="default"
              type="submit"
              pending={busy}
              pendingLabel="Sending…"
            >
              Send Message
            </Button>
          </div>
        </fieldset>
        <fieldset className="hidden" aria-hidden="true">
          <legend className="sr-only">Do not fill</legend>
          <FormField
            control={formMethods.control}
            name="requiredInformation"
            rules={{
              validate: (value) =>
                !value ||
                value.length <= CONTACT_LIMITS.honeypot ||
                CONTACT_MESSAGES.honeypotMax,
            }}
            render={({ field }) => (
              <FormItem className="w-full px-3">
                <FormLabel>Required Information</FormLabel>
                <FormControl>
                  <Input tabIndex={-1} autoComplete="off" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </fieldset>
      </form>
    </Form>
  );
};
