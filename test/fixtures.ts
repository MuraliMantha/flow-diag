import type { FlowMap } from "../src/shared/schema.js";

export function sampleMap(): FlowMap {
  return {
    schemaVersion: 1,
    project: { name: "Shop", description: "Sample store" },
    modules: [
      { id: "web", name: "Web app", layer: "frontend", tech: "Next.js", summary: "Storefront.", paths: ["web/src"] },
      { id: "api", name: "API layer", layer: "core", summary: "Routing.", paths: ["server/routes"] },
      { id: "auth", name: "Auth", layer: "core", summary: "Sessions." },
      { id: "orders", name: "Orders", layer: "feature", summary: "Order lifecycle." },
      { id: "db", name: "PostgreSQL", layer: "core", summary: "Storage." },
      { id: "stripe", name: "Stripe", layer: "external", summary: "Payments." },
    ],
    flows: [
      {
        id: "checkout",
        name: "Customer checks out",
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
  };
}
