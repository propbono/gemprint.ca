// @vitest-environment node
import { describe, expect, it } from "vitest";
import { checkoutConfirmationUrls, checkoutOrigin } from "./checkout-urls";

const FEATURE_BRANCH_URL =
  "https://gemprint-ca-git-fm-preview-origin-gmozers-projects.vercel.app";

describe("checkoutOrigin", () => {
  it("uses the preview deployment origin on a non-develop preview", () => {
    expect(
      checkoutOrigin(
        {},
        {
          NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
          VERCEL_ENV: "preview",
          VERCEL_GIT_COMMIT_REF: "fm/preview-origin",
          VERCEL_BRANCH_URL:
            "gemprint-ca-git-fm-preview-origin-gmozers-projects.vercel.app",
          VERCEL_URL: "gemprint-abc123-gmozers-projects.vercel.app",
        }
      )
    ).toBe(FEATURE_BRANCH_URL);
  });

  it("keeps production, develop preview and local behavior", () => {
    expect(
      checkoutOrigin(
        { requestOrigin: "https://gemprint.ca/" },
        {
          NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
          VERCEL_ENV: "production",
        }
      )
    ).toBe("https://gemprint.ca");
    expect(
      checkoutOrigin(
        {},
        {
          NEXT_PUBLIC_BASE_URL: "https://staging.gemprint.ca",
          VERCEL_ENV: "preview",
          VERCEL_GIT_COMMIT_REF: "develop",
          VERCEL_BRANCH_URL:
            "gemprint-ca-git-develop-gmozers-projects.vercel.app",
        }
      )
    ).toBe("https://staging.gemprint.ca");
    expect(checkoutOrigin({}, {})).toBe("http://localhost:3000");
  });
});

describe("checkoutConfirmationUrls", () => {
  it("builds the confirm and cancel URLs from the origin", () => {
    expect(
      checkoutConfirmationUrls("https://preview.example", "GEM-1530")
    ).toEqual({
      confirm: "https://preview.example/checkout/confirmation?order=GEM-1530",
      cancel:
        "https://preview.example/checkout/confirmation?order=GEM-1530&cancelled=1",
    });
  });
});
