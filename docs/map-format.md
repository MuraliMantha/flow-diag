# Map format

A map lives at `<project>/.flow-diag/map.json`. Agents write it through the MCP tools, which validate it first. You can also edit it by hand and check it with `flow-diag validate`.

```json
{
  "schemaVersion": 1,
  "project": { "name": "Example Shop", "description": "Optional one-liner." },
  "modules": [
    {
      "id": "orders",
      "name": "Orders",
      "layer": "feature",
      "tech": "orders module",
      "summary": "Creates orders and moves them through their states.",
      "paths": ["services/api/src/modules/orders"]
    }
  ],
  "flows": [
    {
      "id": "checkout",
      "name": "Customer checks out",
      "summary": "Optional one-liner.",
      "steps": [
        {
          "module": "storefront",
          "action": "CheckoutForm submits the cart.",
          "payload": "POST /api/orders",
          "code": ["apps/storefront/src/app/checkout/CheckoutForm.tsx:58"]
        }
      ]
    }
  ],
  "generatedAt": "2026-12-01T10:00:00.000Z",
  "generator": "flow-diag 0.1.0 via claude-code"
}
```

## Modules

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | 1-64 characters: lowercase letters, digits, `-`, `_`. Unique. Keep it stable across updates. |
| `name` | yes | What developers call it. Up to 60 characters. |
| `layer` | yes | `frontend`, `core`, `feature` or `external`. Decides the column on the map. |
| `tech` | no | Short label shown under the name. |
| `summary` | yes | What the module is responsible for. |
| `paths` | no | Up to 20 code locations relative to the project root. |

Up to 200 modules. The viewer lays them out automatically, so maps never contain coordinates and stay easy to diff.

## Flows

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | Same rules as module ids. Unique. |
| `name` | yes | A journey in user terms. |
| `summary` | no | One line. |
| `steps` | yes | 2-60 steps, in order. |

Each step:

| Field | Required | Notes |
| --- | --- | --- |
| `module` | yes | Id of an existing module. |
| `action` | yes | What happens, naming the real function, class or component. |
| `payload` | no | What is handed to the next step: an endpoint, event, task, model or message. Shown on the map marker. |
| `code` | no | Up to 10 references, `path`, `path:line` or `path:start-end`, relative to the project root. |

Up to 100 flows. `generatedAt` and `generator` are filled in by flow-diag when it saves.
