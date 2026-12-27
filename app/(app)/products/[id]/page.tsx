import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProductById } from "@/lib/catalog";
import { BOTTLE_SIZES, isSizeAvailable, resolveSizePrice, type Product } from "@/lib/product-utils";
import { PRODUCTS } from "@/lib/products";
import { SITE_URL, absoluteUrl } from "@/lib/site-url";
import ProductDetailClient from "./ProductDetailClient";
import type { ReviewWithProfile } from "@/types/database";

// ── Static params ─────────────────────────────────────────────────────────────
export function generateStaticParams() {
  return PRODUCTS.map((p) => ({ id: p.id }));
}

// ── Metadata ─────────────────────────────────────────────────────────────────
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const product = await getProductById(id);
  if (!product) return { title: "Product — Viale" };

  const title = `${product.name} by ${product.brand} — Viale`;
  const { description } = product;
  const path = `/products/${product.id}`;
  const images = [{ url: product.imageSrc, alt: product.name }];

  return {
    title,
    description,
    alternates: { canonical: path },
    // These replace the root layout's objects outright, so repeat the shared fields.
    openGraph: { type: "website", siteName: "Vialé", locale: "en_IN", title, description, url: path, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

// ── Structured data ──────────────────────────────────────────────────────────
// Mirrors what the page shows: one offer per size on sale, or the default 5ml
// marked out of stock when none are. Ratings are left out on purpose, because
// `product.rating` is a catalogue value and not an average of customer reviews.
function productJsonLd(product: Product) {
  const url = absoluteUrl(`/products/${product.id}`);
  const sizesOnSale = BOTTLE_SIZES.filter((size) => isSizeAvailable(product, size));
  const availability = sizesOnSale.length > 0 ? "InStock" : "OutOfStock";

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description,
    brand: { "@type": "Brand", name: product.brand },
    // Stored as a site-relative path or an absolute Supabase Storage URL.
    image: new URL(product.imageSrc, SITE_URL).href,
    url,
    offers: (sizesOnSale.length > 0 ? sizesOnSale : [5 as const]).map((size) => ({
      "@type": "Offer",
      name: `${size}ml`,
      price: resolveSizePrice(product, size).price,
      priceCurrency: "INR",
      availability: `https://schema.org/${availability}`,
      url,
    })),
  };
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // Product (cached catalogue), reviews, and the authenticated user are all
  // independent — fetch them concurrently instead of waterfalling so the page
  // is bound by the slowest single query rather than their sum.
  const supabase = await createClient();
  const [product, { data: reviews }, { data: { user } }] = await Promise.all([
    getProductById(id),
    supabase
      .from("reviews")
      .select(`
        id, rating, title, body, is_verified_purchase, created_at,
        profile:profiles(full_name, avatar_url)
      `)
      .eq("product_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
    supabase.auth.getUser(),
  ]);

  if (!product) notFound();

  // User's existing review + whether the product is already wishlisted
  let userReview: { id: string; rating: number; title: string | null; body: string | null } | null = null;
  let isWishlisted = false;
  if (user) {
    const [{ data: review }, { data: wish }] = await Promise.all([
      supabase
        .from("reviews")
        .select("id, rating, title, body")
        .eq("product_id", id)
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("wishlist_items")
        .select("id")
        .eq("product_id", id)
        .eq("user_id", user.id)
        .maybeSingle(),
    ]);
    userReview = review;
    isWishlisted = Boolean(wish);
  }

  const typedReviews = (reviews ?? []) as unknown as ReviewWithProfile[];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          // Escape "<" so catalogue text can never close the script tag.
          __html: JSON.stringify(productJsonLd(product)).replace(/</g, "\\u003c"),
        }}
      />
      <ProductDetailClient
        product={product}
        reviews={typedReviews}
        isSignedIn={!!user}
        userReview={userReview}
        initialWishlisted={isWishlisted}
      />
    </>
  );
}
