# Worked example: Django + Celery + Next.js

A small learning platform: a Next.js site, a Django REST API, one Celery worker with beat, Postgres, Redis, Stripe for payments and SES for e-mail. Every block below is a complete tool call, in order, and is checked by flow-diag's own test suite. A real project has more of everything (7–15 domains, 30–80 processes); the shapes are the same.

## Phases 1–4: architecture

Found in `docker-compose.yml` (services `web`, `api`, `worker`, `beat`, `postgres`, `redis`), `config/settings.py` (`CELERY_BROKER_URL`, `STRIPE_SECRET_KEY`, `AWS_SES_REGION`) and `INSTALLED_APPS`.

```json save_architecture
{
  "project": { "name": "Learnly", "description": "Online courses with paid subscriptions." },
  "actors": [
    { "id": "learner", "name": "Learner", "kind": "person", "summary": "Signs up, subscribes and takes courses." },
    { "id": "scheduler", "name": "Nightly schedule", "kind": "system", "summary": "Celery beat jobs that run on a timer." },
    { "id": "stripe-events", "name": "Stripe events", "kind": "external", "summary": "Stripe calling our webhook when a payment changes." }
  ],
  "containers": [
    { "id": "web", "name": "Next.js site", "kind": "frontend", "tech": "Next.js 15", "runtime": "Vercel", "summary": "Public site and learner dashboard.", "paths": ["web"] },
    { "id": "api", "name": "Django API", "kind": "service", "tech": "Django 5 · DRF", "runtime": "Railway", "summary": "REST API for the site and the Stripe webhook.", "paths": ["apps", "config"] },
    { "id": "worker", "name": "Celery worker", "kind": "worker", "tech": "Celery 5", "runtime": "Railway", "summary": "Runs e-mail and housekeeping tasks from the default queue.", "paths": ["config/celery.py"] },
    { "id": "beat", "name": "Celery beat", "kind": "scheduler", "tech": "Celery beat", "runtime": "Railway", "summary": "Publishes periodic tasks from CELERY_BEAT_SCHEDULE.", "paths": ["config/celery.py"] },
    { "id": "postgres", "name": "Postgres", "kind": "database", "runtime": "Railway", "summary": "All application data." },
    { "id": "redis", "name": "Redis", "kind": "queue", "runtime": "Railway", "summary": "Celery broker." },
    { "id": "stripe", "name": "Stripe", "kind": "external", "runtime": "SaaS", "summary": "Hosted checkout and subscription billing." },
    { "id": "ses", "name": "Amazon SES", "kind": "external", "runtime": "SaaS", "summary": "Sends transactional e-mail." }
  ],
  "domains": [
    { "id": "billing", "name": "Billing", "summary": "Plans, checkout and subscriptions. Merges the payments and subscriptions apps: one is never used without the other.", "containers": ["api", "worker"] },
    { "id": "learning", "name": "Learning", "summary": "Courses and lessons.", "containers": ["api"] },
    { "id": "communication", "name": "Communication", "summary": "E-mail sent to users.", "containers": ["worker"] }
  ],
  "modules": [
    { "id": "payments", "name": "Payments", "domain": "billing", "container": "api", "kind": "app", "summary": "Stripe checkout and the Stripe webhook.", "paths": ["apps/payments"] },
    { "id": "subscriptions", "name": "Subscriptions", "domain": "billing", "container": "api", "kind": "app", "summary": "Subscription records and their lifecycle.", "paths": ["apps/subscriptions"] },
    { "id": "courses", "name": "Courses", "domain": "learning", "container": "api", "kind": "app", "summary": "Course catalogue and access checks.", "paths": ["apps/courses"] },
    { "id": "notifications", "name": "Notifications", "domain": "communication", "container": "worker", "kind": "app", "summary": "E-mail tasks and templates.", "paths": ["apps/notifications"] }
  ]
}
```

## Phase 5: inventory

From `python manage.py show_urls`, `app.tasks`, `CELERY_BEAT_SCHEDULE` and the `web/app/` tree. One call per area.

```json save_inventory
{
  "entries": [
    { "kind": "page", "name": "/pricing", "area": "billing", "code": "web/app/pricing/page.tsx", "container": "web" },
    { "kind": "endpoint", "name": "POST /api/v1/billing/checkout/", "area": "billing", "code": "apps/payments/urls.py:8", "container": "api", "module": "payments" },
    { "kind": "webhook", "name": "POST /api/v1/billing/stripe/webhook/", "area": "billing", "code": "apps/payments/urls.py:9", "container": "api", "module": "payments" },
    { "kind": "schedule", "name": "expire_lapsed_subscriptions", "area": "billing", "code": "config/celery.py:20", "container": "beat", "module": "subscriptions" }
  ],
  "replace_area": "billing"
}
```

```json save_inventory
{
  "entries": [
    { "kind": "task", "name": "send_welcome_email", "area": "communication", "code": "apps/notifications/tasks.py:8", "container": "worker", "module": "notifications" },
    { "kind": "endpoint", "name": "GET /api/v1/health/", "area": "communication", "code": "config/urls.py:14", "container": "api" }
  ]
}
```

```json ignore_entries
{ "entries": ["GET /api/v1/health/"], "reason": "load balancer health check" }
```

## Phase 6: traces

Checkout: the page and the endpoint it calls are one journey, so the trace covers both.

```json save_trace
{
  "trace": {
    "id": "checkout",
    "name": "Learner starts a Stripe checkout",
    "area": "billing",
    "entry": "POST /api/v1/billing/checkout/",
    "covers": ["/pricing"],
    "steps": [
      { "from": "learner", "to": "web", "kind": "http", "async": false, "label": "Clicks Subscribe on /pricing", "action": "PricingPage calls startCheckout(planId)", "code": ["web/app/pricing/page.tsx:41"], "confidence": "verified" },
      { "from": "web", "to": "payments", "kind": "http", "async": false, "label": "POST /api/v1/billing/checkout/", "action": "CheckoutView.post validates the plan with CheckoutSerializer and calls create_checkout_session", "code": ["apps/payments/views.py:22-48"], "confidence": "verified", "returns": "{ url } of the Stripe page" },
      { "from": "payments", "to": "stripe", "kind": "http", "async": false, "label": "stripe.checkout.Session.create", "action": "create_checkout_session asks Stripe for a hosted page with the price id and user id in metadata", "code": ["apps/payments/services.py:15-40"], "confidence": "verified", "returns": "session id and url" },
      { "from": "payments", "to": "postgres", "kind": "db", "async": false, "label": "INSERT payments_checkoutattempt", "action": "CheckoutAttempt.objects.create stores the session id as pending", "code": ["apps/payments/services.py:42"], "confidence": "verified" }
    ]
  }
}
```

The webhook arrives later (async), and its `on_commit` hand-off to Celery is its own async step.

```json save_trace
{
  "trace": {
    "id": "stripe-webhook",
    "name": "Stripe confirms a payment",
    "area": "billing",
    "entry": "POST /api/v1/billing/stripe/webhook/",
    "covers": ["send_welcome_email"],
    "steps": [
      { "from": "stripe-events", "to": "payments", "kind": "webhook", "async": true, "label": "checkout.session.completed", "action": "StripeWebhookView.post checks the signature with stripe.Webhook.construct_event", "code": ["apps/payments/webhooks.py:30-44"], "confidence": "verified", "returns": "200" },
      { "from": "payments", "to": "subscriptions", "kind": "call", "async": false, "label": "activate_subscription(user, plan)", "action": "activate_subscription creates the Subscription with status active", "code": ["apps/subscriptions/services.py:12-35"], "confidence": "verified" },
      { "from": "subscriptions", "to": "postgres", "kind": "db", "async": false, "label": "INSERT subscriptions_subscription", "action": "Subscription.objects.create inside transaction.atomic", "code": ["apps/subscriptions/services.py:20"], "confidence": "verified" },
      { "from": "subscriptions", "to": "redis", "kind": "queue", "async": true, "label": "send_welcome_email task", "action": "transaction.on_commit enqueues send_welcome_email.delay(user.id)", "code": ["apps/subscriptions/services.py:33"], "confidence": "verified" },
      { "from": "redis", "to": "notifications", "kind": "queue", "async": false, "label": "send_welcome_email", "action": "send_welcome_email renders emails/welcome.html and calls send_mail", "code": ["apps/notifications/tasks.py:8-20"], "confidence": "verified" },
      { "from": "notifications", "to": "ses", "kind": "email", "async": false, "label": "Welcome e-mail", "action": "The SES e-mail backend delivers the message", "confidence": "likely" }
    ]
  }
}
```

```json save_trace
{
  "trace": {
    "id": "expire-subscriptions",
    "name": "Nightly expiry of lapsed subscriptions",
    "area": "billing",
    "entry": "expire_lapsed_subscriptions",
    "steps": [
      { "from": "beat", "to": "redis", "kind": "queue", "async": true, "label": "expire_lapsed_subscriptions, daily 02:00", "action": "Celery beat publishes the task from CELERY_BEAT_SCHEDULE", "code": ["config/celery.py:20-26"], "confidence": "verified" },
      { "from": "redis", "to": "worker", "kind": "queue", "async": false, "label": "expire_lapsed_subscriptions", "action": "expire_lapsed_subscriptions selects subscriptions whose current_period_end has passed", "code": ["apps/subscriptions/tasks.py:10-28"], "confidence": "verified" },
      { "from": "worker", "to": "postgres", "kind": "db", "async": false, "label": "UPDATE subscriptions_subscription", "action": "queryset.update(status='expired')", "code": ["apps/subscriptions/tasks.py:25"], "confidence": "verified" }
    ]
  }
}
```

## Phase 7: processes

Business words only: no class, function or file names in labels. One process spans the checkout and webhook traces.

```json save_process
{
  "process": {
    "id": "learner-subscribes",
    "name": "Learner subscribes to a plan",
    "area": "billing",
    "actor": "learner",
    "trigger": { "kind": "user-action", "description": "Learner chooses a plan on the pricing page." },
    "outcome": "Learner has an active subscription and a welcome e-mail.",
    "nodes": [
      { "id": "choose", "type": "start", "label": "Learner chooses a plan", "actor": "learner", "next": ["pay"], "implementedBy": [{ "trace": "checkout", "steps": [1, 2] }] },
      { "id": "pay", "type": "step", "label": "Learner pays on the Stripe page", "actor": "learner", "next": ["paid"], "implementedBy": [{ "trace": "checkout", "steps": [3, 4] }] },
      { "id": "paid", "type": "decision", "label": "Payment succeeds?", "actor": "system", "next": [{ "when": "Yes", "to": "activate" }, { "when": "No", "to": "not-paid" }], "implementedBy": [{ "trace": "stripe-webhook", "steps": [1] }] },
      { "id": "activate", "type": "step", "label": "Subscription becomes active", "actor": "system", "next": ["welcome"], "implementedBy": [{ "trace": "stripe-webhook", "steps": [1, 2, 3] }] },
      { "id": "welcome", "type": "step", "label": "Learner receives a welcome e-mail", "actor": "system", "next": ["done"], "implementedBy": [{ "trace": "stripe-webhook", "steps": [4, 5, 6] }] },
      { "id": "done", "type": "end", "label": "Learner can open paid courses", "actor": "learner" },
      { "id": "not-paid", "type": "failure", "label": "No subscription; learner stays on the free plan", "actor": "learner" }
    ],
    "rules": ["A learner has at most one active subscription."]
  }
}
```

```json save_process
{
  "process": {
    "id": "subscriptions-lapse",
    "name": "Unpaid subscriptions lapse",
    "area": "billing",
    "actor": "scheduler",
    "trigger": { "kind": "schedule", "description": "Every night at 02:00." },
    "outcome": "Subscriptions past their paid period no longer give access.",
    "nodes": [
      { "id": "start", "type": "start", "label": "Nightly check starts", "actor": "scheduler", "next": ["expire"], "implementedBy": [{ "trace": "expire-subscriptions", "steps": [1] }] },
      { "id": "expire", "type": "step", "label": "Subscriptions past their paid period are marked expired", "actor": "system", "next": ["done"], "implementedBy": [{ "trace": "expire-subscriptions", "steps": [2, 3] }] },
      { "id": "done", "type": "end", "label": "Those learners lose access to paid courses", "actor": "system" }
    ]
  }
}
```

## Phase 8

`check_refs`, then `open_map` with `{ "view": "architecture", "level": 1 }`. Report: billing 4/4, communication 2/2 (1 ignored); 2 processes, 3 traces; 1 likely step (the SES delivery).
