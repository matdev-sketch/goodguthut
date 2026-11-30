import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../app/api/preorder/route.js", import.meta.url), "utf8")
  .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
  .replace("export async function POST", "async function POST");

const fixture = ({ razorpayConfigured = false, bypass = false, storefrontClosed = false } = {}) => {
  const state = { created: [], adminAlerts: [], customerAlerts: [], checkoutCalls: 0 };
  const dependencies = {
    storefrontClosed,
    STOREFRONT_CLOSED_MESSAGE: "Closed till further notice",
    process: { env: { NODE_ENV: "development" } },
    NextResponse: { json: Response.json },
    Preorder: {
      create: async (order) => {
        const preorder = { ...order, id: "preorder-id" };
        state.created.push(preorder);
        return preorder;
      },
    },
    enforceBrowserOrigin: () => null,
    jsonError: (error, status) => Response.json({ error }, { status }),
    readJsonBody: async () => ({ testBypassPayment: bypass }),
    buildPreorderRequest: async () => ({
      customerName: "Test customer", fulfillmentMethod: "pickup", total: 300, currency: "INR",
    }),
    reserveNextOrderNumber: async () => "GGH-PREORDER",
    isRazorpayConfigured: () => razorpayConfigured,
    getRazorpayPublicConfig: () => ({ isConfigured: razorpayConfigured }),
    createRazorpayOrder: async () => {
      state.checkoutCalls++;
      return { id: "razorpay-order", amount: 30000, currency: "INR" };
    },
    createSignedCheckoutToken: () => "checkout-token",
    notifyAdminsOfPlacedPreorder: async ({ preorder }) => {
      assert.equal(preorder, state.created[0]);
      state.adminAlerts.push(preorder.id);
    },
    sendPreorderConfirmationNotifications: async ({ preorder }) => {
      state.customerAlerts.push(preorder.id);
      return { email: { status: "sent" }, whatsapp: { status: "skipped" } };
    },
    syncCollatoKnowledgeDocument: async () => {},
  };
  const post = new Function(...Object.keys(dependencies), `${source}\nreturn POST;`)(...Object.values(dependencies));
  return { state, post: () => post({}) };
};

test("a saved preorder without checkout triggers the admin placement email", async () => {
  const { post, state } = fixture();
  const response = await post();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "pending");
  assert.deepEqual(state.adminAlerts, ["preorder-id"]);
  assert.deepEqual(state.customerAlerts, []);
});

test("storefront closure prevents new preorders and checkout sessions", async () => {
  for (const razorpayConfigured of [false, true]) {
    const { post, state } = fixture({ storefrontClosed: true, razorpayConfigured });
    const response = await post();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Closed till further notice" });
    assert.deepEqual(state.created, []);
    assert.equal(state.checkoutCalls, 0);
  }
});

test("starting checkout or bypassing payment in a test does not send an admin email", async () => {
  const checkout = fixture({ razorpayConfigured: true });
  const checkoutResponse = await checkout.post();
  assert.equal((await checkoutResponse.json()).checkoutToken, "checkout-token");
  assert.deepEqual(checkout.state.created, []);
  assert.deepEqual(checkout.state.adminAlerts, []);

  const bypass = fixture({ razorpayConfigured: true, bypass: true });
  const bypassResponse = await bypass.post();
  assert.equal((await bypassResponse.json()).paymentStatus, "paid");
  assert.deepEqual(bypass.state.adminAlerts, []);
  assert.deepEqual(bypass.state.customerAlerts, ["preorder-id"]);
});
