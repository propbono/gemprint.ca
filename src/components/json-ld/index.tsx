type JsonLdProps = {
  id: string;
  data: Record<string, unknown>;
};

/**
 * Renders JSON-LD as a server-rendered inline script so crawlers see the
 * structured data in the initial HTML response (next/script injected it
 * client-side only, leaving the served HTML with zero ld+json tags).
 */
export const JsonLd = ({ id, data }: JsonLdProps) => (
  <script
    id={id}
    type="application/ld+json"
    // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD must be a server-rendered inline script; "<" is escaped below.
    dangerouslySetInnerHTML={{
      __html: JSON.stringify(data).replace(/</g, "\\u003c"),
    }}
  />
);
