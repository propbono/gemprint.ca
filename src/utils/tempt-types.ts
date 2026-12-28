export type CategorySlug =
  | "business-cards"
  | "flyers"
  | "postcards"
  | "brochures"
  | "real-estate-signs"
  | "election-signs"
  | "banners-signage"
  | "promotional-products"
  | "ncr-forms"
  | "door-hangers";

export type PrintProducts = ProductsCategory[];

// TODO: add ZOD schema validation
export type ProductsCategory = {
  name: string;
  description: string;
  category: CategorySlug;
  images: { href: string; alt: string }[];
  features: {
    heading: string;
    subheading: string;
    items: { title: string; content: string }[];
  };
};
