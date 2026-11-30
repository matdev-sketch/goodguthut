import { cache } from "react";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSEOTags } from "@/libs/seo";
import { storefrontClosed, STOREFRONT_CLOSED_MESSAGE } from "@/libs/storefront-status";
import { getSubscriptionSetupContext } from "@/libs/subscription-request";

export const dynamic = "force-dynamic";

const loadProduct = cache(async (sku) => {
  const { skuCatalog, currency } = await getSubscriptionSetupContext();
  const product = skuCatalog.find((item) => item.status === "active" && item.sku === sku.toUpperCase());
  return product ? { product, currency } : null;
});

export async function generateMetadata({ params }) {
  const result = await loadProduct(params.sku);
  if (!result) return {};
  return getSEOTags({
    title: `${result.product.name} | Good Gut Hut`,
    description: result.product.shortDescription || undefined,
    canonicalUrlRelative: `/products/${encodeURIComponent(result.product.sku)}`,
  });
}

export default async function ProductPage({ params }) {
  const result = await loadProduct(params.sku);
  if (!result) notFound();
  const { product, currency } = result;
  const price = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(product.unitPrice);
  const image = product.imageUrl || "/images/logo.jpg";

  return (
    <main className="shop-page">
      <div className="shop-page-inner py-8 sm:py-12">
        <Link href={storefrontClosed ? "/" : "/#products"} className="mb-6 inline-block text-sm font-semibold underline underline-offset-4">
          {storefrontClosed ? "← Good Gut Hut" : "← All ferments"}
        </Link>
        <article className="grid items-start gap-8 sm:grid-cols-2 sm:gap-12" aria-labelledby="product-title">
          <div className="relative aspect-square overflow-hidden rounded-3xl border border-[#ded9ca] bg-[#f0eadc]">
            <Image
              src={image}
              alt={product.imageUrl ? product.name : "Good Gut Hut"}
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 1240px) 50vw, 590px"
              className={product.imageUrl ? "object-cover" : "object-contain p-12"}
              unoptimized={!image.startsWith("/") && !image.startsWith("https://lyibwsv49t2szell.public.blob.vercel-storage.com/")}
              priority
            />
          </div>
          <div className="space-y-5 sm:py-4">
            <p className="shop-eyebrow">{product.categoryLabel}</p>
            <h1 id="product-title" className="text-3xl font-bold tracking-tight sm:text-5xl">{product.name}</h1>
            <p className="text-lg font-semibold">{price} <span className="text-sm font-normal">/ {product.packLabel || (product.category === "pickles" ? "jar" : "bottle")}</span></p>
            {product.shortDescription && <p className="max-w-prose leading-7">{product.shortDescription}</p>}
            {product.ingredientsLabel && (
              <div>
                <h2 className="font-bold">Ingredients</h2>
                <p className="mt-1 whitespace-pre-line leading-7">{product.ingredientsLabel}</p>
              </div>
            )}
            {product.benefits && (
              <div>
                <h2 className="font-bold">About this ferment</h2>
                <p className="mt-1 whitespace-pre-line leading-7">{product.benefits}</p>
              </div>
            )}
            {storefrontClosed ? (
              <p className="font-semibold">{STOREFRONT_CLOSED_MESSAGE}</p>
            ) : (
              <>
                {product.inventoryOnly && product.inventoryAvailable <= 0 && <p className="font-semibold">Out of stock</p>}
                <Link href={`/?sku=${encodeURIComponent(product.sku)}#products`} className="btn btn-primary">
                  Find in shop
                </Link>
              </>
            )}
          </div>
        </article>
      </div>
    </main>
  );
}
