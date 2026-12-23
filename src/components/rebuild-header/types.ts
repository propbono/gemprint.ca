/** A category as the rebuild header needs it (serializable, built from Payload data). */
export type RebuildHeaderProduct = {
  slug: string;
  name: string;
  description: string | null;
  image: string | null;
  fromPrice: number | null;
};

export type RebuildHeaderCategory = {
  slug: string;
  name: string;
  image: string | null;
  fromPrice: number | null;
  blurb: string | null;
  featured: boolean;
  products: RebuildHeaderProduct[];
};

export type RebuildHeaderProps = {
  categories: RebuildHeaderCategory[];
  storefrontEnabled?: boolean;
  className?: string;
};

/** Minimal serialisable customer session for the client-side header menus. */
export type HeaderAccount = {
  signedIn: true;
  name: string;
  email: string;
} | null;
