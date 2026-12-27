import { getStorefrontProducts } from "@/lib/catalog";
import SearchClient from "./SearchClient";

export const metadata = {
  title: "Search — Viale",
  alternates: { canonical: "/search" },
};

export default async function SearchPage() {
  const products = await getStorefrontProducts();
  return <SearchClient products={products} />;
}
