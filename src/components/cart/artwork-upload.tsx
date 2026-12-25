"use client";

import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/use-toast";
import { FUNNEL_EVENTS, buildArtworkUploadedProps } from "@/lib/analytics";
import { captureEvent } from "@/lib/capture";
import { MAX_UPLOAD_BYTES, artworkGuidance } from "@/lib/uploads";
import { useRef, useState } from "react";
import { useCart } from "./cart-provider";

type UploadStatus =
  | { phase: "idle" }
  | { phase: "uploading" }
  | { phase: "error"; message: string }
  | { phase: "unavailable"; message: string };

type InitResponse = {
  url?: string;
  key?: string;
  token?: string;
  error?: string;
  unavailable?: boolean;
  guidance?: string;
};

type FinalizeResponse = {
  id?: number;
  displayName?: string;
  uploadToken?: string;
  error?: string;
};

type InitResult =
  | { ok: true; url: string; key: string; token: string }
  | { ok: false; message: string; unavailable?: boolean };

type FinalizeResult =
  | { ok: true; id: number; displayName: string; uploadToken: string }
  | { ok: false; message: string };

function validateFile(file: File): string | null {
  if (file.type !== "application/pdf") return "Only PDF files are accepted.";
  if (file.size <= 0) return "The selected file is empty.";
  return null;
}

async function initUpload(file: File): Promise<InitResult> {
  try {
    const response = await fetch("/api/storefront/uploads/init", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fileName: file.name,
        contentType: file.type,
        size: file.size,
      }),
    });
    const data = (await response.json()) as InitResponse;
    if (!response.ok) {
      if (response.status === 503 || data.unavailable) {
        return {
          ok: false,
          unavailable: true,
          message:
            data.guidance ??
            "Artwork upload is currently unavailable — please email your artwork instead.",
        };
      }
      return {
        ok: false,
        message: data.error ?? "Could not start the upload.",
      };
    }
    if (!(data.url && data.key && data.token)) {
      return { ok: false, message: "Could not start the upload." };
    }
    return { ok: true, url: data.url, key: data.key, token: data.token };
  } catch {
    return { ok: false, message: "Upload failed. Please try again." };
  }
}

async function putFile(url: string, file: File): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "PUT",
      headers: { "content-type": "application/pdf" },
      body: file,
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function finalizeUpload(
  key: string,
  token: string,
  file: File
): Promise<FinalizeResult> {
  try {
    const response = await fetch("/api/storefront/uploads/finalize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        key,
        token,
        fileName: file.name,
        size: file.size,
      }),
    });
    const data = (await response.json()) as FinalizeResponse;
    if (!(response.ok && data.id && data.uploadToken)) {
      return {
        ok: false,
        message: data.error ?? "Could not finalize the upload.",
      };
    }
    return {
      ok: true,
      id: data.id,
      displayName: data.displayName ?? file.name,
      uploadToken: data.uploadToken,
    };
  } catch {
    return { ok: false, message: "Upload failed. Please try again." };
  }
}

function AttachedArtwork({
  fileName,
  onRemove,
}: {
  fileName: string | null;
  onRemove: () => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3">
      <span className="font-medium text-foreground">
        Attached: {fileName ?? "Artwork file"}
      </span>
      <button
        type="button"
        className="text-sm font-medium text-destructive underline-offset-4 hover:underline"
        onClick={onRemove}
      >
        Remove
      </button>
    </div>
  );
}

function OversizedArtworkNotice({
  fileName,
  uploading,
  onChooseFile,
  onRemove,
}: {
  fileName: string | null | undefined;
  uploading: boolean;
  onChooseFile: () => void;
  onRemove: () => void;
}) {
  return (
    <div
      data-testid="artwork-too-large-instructions"
      className="mt-2 flex flex-col gap-2"
    >
      <p className="font-medium text-foreground">
        This file is over the 64 MB upload limit
        {fileName ? ` (${fileName})` : ""}.
      </p>
      <p className="text-muted-foreground">
        You can still place your order. After you get your order number, email
        the artwork to{" "}
        <a className="font-medium underline" href="mailto:orders@gemprint.ca">
          orders@gemprint.ca
        </a>{" "}
        with your order number and we&apos;ll match it to this item. Or choose a
        smaller PDF (64 MB or less) to attach now.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={uploading}
          aria-busy={uploading || undefined}
          onClick={onChooseFile}
          className="flex items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50"
        >
          {uploading && <Spinner className="size-3.5" />}
          {uploading ? "Uploading…" : "Choose a smaller PDF"}
        </button>
        <button
          type="button"
          className="text-sm font-medium text-destructive underline-offset-4 hover:underline"
          onClick={onRemove}
        >
          Remove
        </button>
      </div>
    </div>
  );
}

function AttachArtworkButton({
  uploading,
  onClick,
}: {
  uploading: boolean;
  onClick: () => void;
}) {
  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={uploading}
        aria-busy={uploading || undefined}
        onClick={onClick}
        className="flex items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50"
      >
        {uploading && <Spinner className="size-3.5" />}
        {uploading ? "Uploading…" : "Attach print-ready PDF"}
      </button>
    </div>
  );
}

/**
 * One print-ready PDF per line item, uploaded straight to storage (never
 * through an app function body). Shows the product's artwork guidance and, when
 * neither S3 nor local storage is configured, tells the visitor to email
 * instead of failing silently.
 */
export function ArtworkUpload({
  lineId,
  categorySlug,
}: {
  lineId: string;
  categorySlug: string | null;
}) {
  const { state, dispatch } = useCart();
  const { toast } = useToast();
  const line = state.lines.find((candidate) => candidate.id === lineId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<UploadStatus>({ phase: "idle" });

  const attached = Boolean(line?.printFileId);
  const oversized = line?.artworkEmailRequired === true;
  const guidance = artworkGuidance(categorySlug);

  // Over the 64 MB upload limit: never call the upload APIs. Mark the line so
  // it still satisfies the checkout gate, and tell the customer to email the
  // artwork with their order number once the order exists.
  async function handleSelectedFile(file: File) {
    if (file.size > MAX_UPLOAD_BYTES) {
      dispatch({
        type: "setArtworkEmailRequired",
        id: lineId,
        fileName: file.name,
      });
      setStatus({ phase: "idle" });
      toast({
        title: "Artwork over the 64 MB limit",
        description:
          "You can still place your order — after you get your order number, email the artwork to orders@gemprint.ca and we'll match it.",
      });
      return;
    }
    await upload(file);
  }

  async function upload(file: File) {
    const report = (ok: boolean) =>
      captureEvent(
        FUNNEL_EVENTS.artworkUploaded,
        buildArtworkUploadedProps({ ok, category: categorySlug })
      );

    const error = validateFile(file);
    if (error) {
      report(false);
      setStatus({ phase: "error", message: error });
      toast({
        variant: "destructive",
        title: "Could not attach artwork",
        description: error,
      });
      return;
    }

    setStatus({ phase: "uploading" });

    const init = await initUpload(file);
    if (!init.ok) {
      report(false);
      setStatus(
        init.unavailable
          ? { phase: "unavailable", message: init.message }
          : { phase: "error", message: init.message }
      );
      toast({
        variant: "destructive",
        title: init.unavailable
          ? "Artwork upload unavailable"
          : "Could not attach artwork",
        description: init.message,
      });
      return;
    }

    const uploaded = await putFile(init.url, file);
    if (!uploaded) {
      report(false);
      setStatus({
        phase: "error",
        message: "Upload failed. Please try again.",
      });
      toast({
        variant: "destructive",
        title: "Could not attach artwork",
        description: "Upload failed. Please try again.",
      });
      return;
    }

    const finalized = await finalizeUpload(init.key, init.token, file);
    if (!finalized.ok) {
      report(false);
      setStatus({ phase: "error", message: finalized.message });
      toast({
        variant: "destructive",
        title: "Could not attach artwork",
        description: finalized.message,
      });
      return;
    }

    dispatch({
      type: "setPrintFile",
      id: lineId,
      printFileId: finalized.id,
      printFileName: finalized.displayName,
      uploadToken: finalized.uploadToken,
    });
    report(true);
    setStatus({ phase: "idle" });
    toast({
      variant: "success",
      title: "Artwork attached",
      description: finalized.displayName,
    });
  }

  return (
    <div className="mt-3 rounded-md border bg-background p-3 text-sm">
      <p className="text-muted-foreground">{guidance}</p>

      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        aria-label="Upload print-ready PDF"
        className="hidden"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) await handleSelectedFile(file);
        }}
      />

      {attached ? (
        <AttachedArtwork
          fileName={line?.printFileName ?? null}
          onRemove={() => dispatch({ type: "removePrintFile", id: lineId })}
        />
      ) : oversized ? (
        <OversizedArtworkNotice
          fileName={line?.artworkEmailFileName}
          uploading={status.phase === "uploading"}
          onChooseFile={() => inputRef.current?.click()}
          onRemove={() => dispatch({ type: "removePrintFile", id: lineId })}
        />
      ) : (
        <AttachArtworkButton
          uploading={status.phase === "uploading"}
          onClick={() => inputRef.current?.click()}
        />
      )}

      {status.phase === "error" && (
        <p role="alert" className="mt-2 text-destructive">
          {status.message}
        </p>
      )}
      {status.phase === "unavailable" && (
        <output className="mt-2 block text-muted-foreground">
          {status.message}{" "}
          <a className="underline" href="/contact-us">
            Contact us
          </a>
          .
        </output>
      )}
    </div>
  );
}
