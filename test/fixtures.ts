import type { FlowMap } from "../src/shared/schema.js";
import type { FlowMap as FlowMapV1 } from "../src/shared/schema-v1.js";

/** A v1 (0.2.x) map: flat modules by layer, journeys as module steps. */
export function sampleMapV1(): FlowMapV1 {
  return {
    schemaVersion: 1,
    project: { name: "Shop", description: "Sample store" },
    modules: [
      { id: "web", name: "Web app", layer: "frontend", tech: "Next.js", summary: "Storefront.", paths: ["web/src"] },
      { id: "api", name: "API layer", layer: "core", tech: "Express", summary: "Routing.", paths: ["server/routes"] },
      { id: "auth", name: "Auth", layer: "core", tech: "Express module", summary: "Sessions." },
      { id: "orders", name: "Orders", layer: "feature", summary: "Order lifecycle." },
      { id: "db", name: "PostgreSQL", layer: "core", summary: "Storage." },
      { id: "stripe", name: "Stripe", layer: "external", summary: "Payments." },
    ],
    flows: [
      {
        id: "checkout",
        name: "Customer checks out",
        area: "Orders",
        steps: [
          { module: "web", action: "Customer presses Pay.", payload: "POST /api/orders" },
          { module: "api", action: "Route to OrdersController.create." },
          { module: "auth", action: "Session checked." },
          { module: "orders", action: "Order created.", code: ["server/orders/service.ts:42"] },
          { module: "stripe", action: "Card charged." },
          { module: "db", action: "Order saved." },
        ],
      },
    ],
    inventory: [
      { kind: "endpoint", name: "POST /api/orders", area: "Orders", code: "server/routes.ts:10", flows: ["checkout"] },
      { kind: "endpoint", name: "GET /health", area: "Platform" },
    ],
  };
}

/**
 * A v2 map that uses every part of the format: actors, containers, domains,
 * modules, inventory, a sync trace, an async webhook trace and a business
 * process that links to both.
 */
export function sampleMap(): FlowMap {
  return {
    schemaVersion: 2,
    project: { name: "Shop", description: "Sample store" },
    actors: [
      { id: "customer", name: "Customer", kind: "person", summary: "Buys products." },
      { id: "stripe-events", name: "Stripe (webhooks)", kind: "external", summary: "Stripe calling back with payment events." },
    ],
    containers: [
      { id: "web", name: "Storefront", kind: "frontend", tech: "Next.js", runtime: "Vercel", summary: "The shop UI.", paths: ["web/src"] },
      { id: "api", name: "API server", kind: "service", tech: "Express", summary: "REST API.", paths: ["server"] },
      { id: "worker", name: "Job worker", kind: "worker", tech: "BullMQ", summary: "Runs queued jobs." },
      { id: "postgres", name: "Postgres", kind: "database", summary: "Orders and customers." },
      { id: "redis", name: "Redis", kind: "queue", summary: "Job queue." },
      { id: "stripe", name: "Stripe", kind: "external", summary: "Card payments." },
      { id: "ses", name: "AWS SES", kind: "external", summary: "Sends email." },
    ],
    domains: [
      { id: "orders", name: "Orders & Payments", summary: "Checkout, payment confirmation and receipts.", containers: ["api", "worker"] },
      { id: "catalogue", name: "Catalogue", summary: "Products and prices.", containers: ["api"] },
    ],
    modules: [
      { id: "order-service", name: "Orders", summary: "Order lifecycle.", domain: "orders", container: "api", kind: "app", paths: ["server/orders"] },
      { id: "payments", name: "Payments", summary: "Stripe integration.", domain: "orders", container: "api", paths: ["server/payments"] },
      { id: "receipts", name: "Receipts", summary: "Receipt emails.", domain: "orders", container: "worker", paths: ["server/jobs/receipts.ts"] },
      { id: "products", name: "Products", summary: "Product catalogue.", domain: "catalogue", container: "api", paths: ["server/products"] },
    ],
    edges: [],
    inventory: [
      { kind: "endpoint", name: "POST /api/orders", area: "orders", code: "server/routes.ts:10", container: "api", module: "order-service" },
      { kind: "webhook", name: "POST /webhooks/stripe", area: "orders", code: "server/routes.ts:22", container: "api", module: "payments" },
      { kind: "task", name: "send_receipt", area: "orders", code: "server/jobs/receipts.ts:5", container: "worker", module: "receipts" },
      { kind: "endpoint", name: "GET /api/products", area: "catalogue", code: "server/routes.ts:30", container: "api", module: "products" },
      { kind: "endpoint", name: "GET /health", area: "platform", ignored: { reason: "health check" } },
    ],
    traces: [
      {
        id: "checkout",
        name: "Checkout creates an order and a Stripe session",
        area: "orders",
        entry: { kind: "endpoint", name: "POST /api/orders" },
        covers: [{ kind: "endpoint", name: "POST /api/orders" }],
        steps: [
          { from: "customer", to: "web", kind: "http", async: false, label: "click Pay", action: "CheckoutButton calls startCheckout()", code: ["web/src/checkout.tsx:40"], confidence: "verified" },
          { from: "web", to: "order-service", kind: "http", async: false, label: "POST /api/orders", action: "OrdersController.create validates the cart", code: ["server/orders/controller.ts:12"], confidence: "verified", returns: "201 with the Stripe URL" },
          { from: "order-service", to: "postgres", kind: "db", async: false, label: "Order row", action: "OrderRepo.insert stores a pending order", code: ["server/orders/repo.ts:8"], confidence: "verified" },
          { from: "order-service", to: "stripe", kind: "http", async: false, label: "checkout.sessions.create", action: "Payments.createSession asks Stripe for a hosted page", code: ["server/payments/stripe.ts:20"], confidence: "verified", returns: "session URL" },
        ],
      },
      {
        id: "stripe-webhook",
        name: "Stripe confirms a payment",
        area: "orders",
        entry: { kind: "webhook", name: "POST /webhooks/stripe" },
        covers: [
          { kind: "webhook", name: "POST /webhooks/stripe" },
          { kind: "task", name: "send_receipt" },
        ],
        steps: [
          { from: "stripe-events", to: "payments", kind: "webhook", async: true, label: "checkout.session.completed", action: "StripeWebhook.handle verifies the signature", code: ["server/payments/webhook.ts:15"], confidence: "verified" },
          { from: "payments", to: "postgres", kind: "db", async: false, label: "Order status = paid", action: "OrderRepo.markPaid", code: ["server/orders/repo.ts:30"], confidence: "verified" },
          { from: "payments", to: "redis", kind: "queue", async: true, label: "send_receipt job", action: "receiptsQueue.add enqueues the receipt", code: ["server/payments/webhook.ts:40"], confidence: "verified" },
          { from: "redis", to: "receipts", kind: "queue", async: true, label: "send_receipt", action: "sendReceipt job runs on the worker", code: ["server/jobs/receipts.ts:5"], confidence: "verified" },
          { from: "receipts", to: "ses", kind: "email", async: false, label: "receipt email", action: "likely sends through the SES client", confidence: "likely" },
        ],
      },
    ],
    processes: [
      {
        id: "pay-for-order",
        name: "Customer pays for an order",
        area: "orders",
        actor: "customer",
        trigger: { kind: "user-action", description: "Customer clicks Pay in the cart" },
        outcome: "The order is paid and the customer has a receipt",
        nodes: [
          { id: "start", type: "start", label: "Customer opens checkout", actor: "customer", next: ["pay"] },
          { id: "pay", type: "step", label: "Customer pays on Stripe's page", actor: "customer", next: ["ok"], implementedBy: [{ trace: "checkout", steps: [1, 2, 4] }] },
          { id: "ok", type: "decision", label: "Payment succeeds?", actor: "stripe-events", next: [{ when: "Yes", to: "paid" }, { when: "No", to: "unpaid" }] },
          { id: "paid", type: "step", label: "Order is marked paid", actor: "system", next: ["receipt"], implementedBy: [{ trace: "stripe-webhook", steps: [1, 2] }] },
          { id: "receipt", type: "step", label: "Customer gets a receipt by email", actor: "system", next: ["done"], implementedBy: [{ trace: "stripe-webhook", steps: [3, 4, 5] }] },
          { id: "done", type: "end", label: "Order paid" },
          { id: "unpaid", type: "failure", label: "Order stays unpaid and the customer can retry", actor: "customer" },
        ],
        traces: ["checkout", "stripe-webhook"],
        rules: ["A webhook replay must not mark an order paid twice"],
      },
    ],
  };
}

export const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
