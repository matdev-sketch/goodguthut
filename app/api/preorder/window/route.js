import { NextResponse } from "next/server";
import connectMongo from "@/libs/mongoose";
import PreorderWindow from "@/models/PreorderWindow";
import { getActiveWindowFilter } from "@/libs/preorder-windows";
import { jsonError } from "@/libs/request-protection";
import { getSkuMap, hydrateWindowWithCatalog, listSkuCatalog } from "@/libs/sku-catalog";
import { storefrontClosed, STOREFRONT_CLOSED_MESSAGE } from "@/libs/storefront-status";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  if (storefrontClosed) {
    return jsonError(STOREFRONT_CLOSED_MESSAGE, 503);
  }

  try {
    await connectMongo();
    const skuCatalog = await listSkuCatalog();
    const skuMap = getSkuMap(skuCatalog);

    const preorderWindow = await PreorderWindow.findOne(getActiveWindowFilter()).sort({
      opensAt: -1,
      updatedAt: -1,
      createdAt: -1,
    });

    return NextResponse.json(
      {
        preorderWindow: hydrateWindowWithCatalog(preorderWindow, skuMap),
        skuCatalog,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      }
    );
  } catch (e) {
    console.error(e);

    return NextResponse.json(
      {
        preorderWindow: null,
        skuCatalog: [],
        error: e.message,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      }
    );
  }
}
