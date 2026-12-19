/** A category as the rebuild header needs it (serializable, built from Payload data). */
export type RebuildHeaderCategory = {
  slug: string;
  name: string;
  image: string | null;
  fromPrice: number | null;
  blurb: string | null;
  featured: boolean;
};

export type RebuildHeaderProps = {
  categories: RebuildHeaderCategory[];
  storefrontEnabled?: boolean;
  className?: string;
};
