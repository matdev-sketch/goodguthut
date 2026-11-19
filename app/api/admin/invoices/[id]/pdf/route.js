import { NextResponse } from "next/server";
import { getAdminSessionState } from "@/libs/admin-auth";
import { invoicePdfResponse } from "@/libs/invoice-pdf";
import connectMongo from "@/libs/mongoose";
import Invoice from "@/models/Invoice";

export async function GET(_req, { params }) {
  const { session, isAdmin } = await getAdminSessionState();
  if (!session?.user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (!isAdmin) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  if (!/^[a-f\d]{24}$/i.test(params.id)) {
    return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
  }

  await connectMongo();
  const invoice = await Invoice.findById(params.id).lean();
  if (!invoice) return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
  return invoicePdfResponse(invoice);
}
