# Worked example: Next.js + Express + BullMQ

A small team task tracker: a Next.js app, an Express API that also serves Socket.IO, a BullMQ worker, Postgres (Prisma), Redis and SendGrid. Every block below is a complete tool call, in order, and is checked by flow-diag's own test suite. A real project has more of everything; the shapes are the same.

## Phases 1–4: architecture

Found in `docker-compose.yml`, `api/src/index.ts` (Express + Socket.IO), `worker/src/index.ts` (BullMQ `Worker('email')`), `.env.example` (`DATABASE_URL`, `REDIS_URL`, `SENDGRID_API_KEY`).

Ids are unique across actors, containers, domains and modules, so the "Work tracking" domain is `work` and its module is `tasks`.

```json save_architecture
{
  "project": { "name": "Taskboard", "description": "Shared task boards for small teams." },
  "actors": [
    { "id": "admin", "name": "Workspace admin", "kind": "person", "summary": "Invites people and manages the workspace." },
    { "id": "member", "name": "Member", "kind": "person", "summary": "Creates and updates tasks." }
  ],
  "containers": [
    { "id": "web", "name": "Next.js app", "kind": "frontend", "tech": "Next.js 15 · React 19", "runtime": "Vercel", "summary": "The whole user interface.", "paths": ["web"] },
    { "id": "api", "name": "Express API", "kind": "service", "tech": "Express 5 · Socket.IO · Prisma", "runtime": "Fly.io", "summary": "REST API and the realtime socket.", "paths": ["api/src"] },
    { "id": "worker", "name": "E-mail worker", "kind": "worker", "tech": "BullMQ", "runtime": "Fly.io", "summary": "Consumes the 'email' queue.", "paths": ["worker/src"] },
    { "id": "postgres", "name": "Postgres", "kind": "database", "runtime": "Fly.io", "summary": "All application data, through Prisma." },
    { "id": "redis", "name": "Redis", "kind": "queue", "runtime": "Upstash", "summary": "BullMQ queues and the Socket.IO adapter." },
    { "id": "sendgrid", "name": "SendGrid", "kind": "external", "runtime": "SaaS", "summary": "Sends e-mail." }
  ],
  "domains": [
    { "id": "teams", "name": "Teams & Access", "summary": "Accounts, workspaces and invitations. Merges the accounts and invites modules: an invite only exists to create a membership.", "containers": ["api"] },
    { "id": "work", "name": "Work tracking", "summary": "Tasks and the live task board.", "containers": ["api", "web"] },
    { "id": "messaging", "name": "Messaging", "summary": "E-mail sent to users.", "containers": ["worker"] }
  ],
  "modules": [
    { "id": "accounts", "name": "Accounts", "domain": "teams", "container": "api", "kind": "package", "summary": "Users, workspaces and memberships.", "paths": ["api/src/modules/accounts"] },
    { "id": "invites", "name": "Invites", "domain": "teams", "container": "api", "kind": "package", "summary": "Invitation tokens and acceptance.", "paths": ["api/src/modules/invites"] },
    { "id": "tasks", "name": "Tasks", "domain": "work", "container": "api", "kind": "package", "summary": "Task CRUD and realtime updates.", "paths": ["api/src/modules/tasks"] },
    { "id": "mailer", "name": "Mailer", "domain": "messaging", "container": "worker", "kind": "package", "summary": "E-mail jobs and templates.", "paths": ["worker/src/jobs"] }
  ]
}
```

## Phase 5: inventory

From the Express router stack (`app._router.stack`, or each `Router()` file), the `web/app/` tree and the BullMQ job names.

```json save_inventory
{
  "entries": [
    { "kind": "endpoint", "name": "POST /api/invites", "area": "teams", "code": "api/src/modules/invites/routes.ts:12", "container": "api", "module": "invites" },
    { "kind": "endpoint", "name": "POST /api/invites/:token/accept", "area": "teams", "code": "api/src/modules/invites/routes.ts:32", "container": "api", "module": "invites" },
    { "kind": "page", "name": "/invite/[token]", "area": "teams", "code": "web/app/invite/[token]/page.tsx", "container": "web" }
  ],
  "replace_area": "teams"
}
```

```json save_inventory
{
  "entries": [
    { "kind": "page", "name": "/tasks", "area": "work", "code": "web/app/tasks/page.tsx", "container": "web" },
    { "kind": "endpoint", "name": "GET /api/tasks", "area": "work", "code": "api/src/modules/tasks/routes.ts:9", "container": "api", "module": "tasks" },
    { "kind": "endpoint", "name": "POST /api/tasks", "area": "work", "code": "api/src/modules/tasks/routes.ts:15", "container": "api", "module": "tasks" },
    { "kind": "endpoint", "name": "PATCH /api/tasks/:id", "area": "work", "code": "api/src/modules/tasks/routes.ts:28", "container": "api", "module": "tasks" },
    { "kind": "consumer", "name": "task:updated", "area": "work", "code": "web/hooks/useTasks.ts:20", "container": "web" },
    { "kind": "task", "name": "invite-email", "area": "messaging", "code": "worker/src/jobs/inviteEmail.ts:5", "container": "worker", "module": "mailer" }
  ]
}
```

## Phase 6: traces

The enqueue is its own async step; the worker picking the job up is the next one.

```json save_trace
{
  "trace": {
    "id": "send-invite",
    "name": "Admin sends an invite",
    "area": "teams",
    "entry": "POST /api/invites",
    "covers": ["invite-email"],
    "steps": [
      { "from": "admin", "to": "web", "kind": "http", "async": false, "label": "Submits the invite form", "action": "InviteForm onSubmit calls api.invites.create(email)", "code": ["web/components/InviteForm.tsx:27"], "confidence": "verified" },
      { "from": "web", "to": "invites", "kind": "http", "async": false, "label": "POST /api/invites", "action": "invitesRouter.post runs requireRole('admin'), then InviteService.create", "code": ["api/src/modules/invites/routes.ts:12-30"], "confidence": "verified", "returns": "201 + invite" },
      { "from": "invites", "to": "postgres", "kind": "db", "async": false, "label": "INSERT Invite", "action": "prisma.invite.create with a random token and a 7-day expiry", "code": ["api/src/modules/invites/service.ts:18"], "confidence": "verified" },
      { "from": "invites", "to": "redis", "kind": "queue", "async": true, "label": "invite-email job", "action": "emailQueue.add('invite-email', { inviteId })", "code": ["api/src/modules/invites/service.ts:25"], "confidence": "verified" },
      { "from": "redis", "to": "mailer", "kind": "queue", "async": false, "label": "invite-email", "action": "inviteEmail job renders InviteEmail and calls sgMail.send", "code": ["worker/src/jobs/inviteEmail.ts:5-30"], "confidence": "verified" },
      { "from": "mailer", "to": "sendgrid", "kind": "email", "async": false, "label": "Invite e-mail", "action": "SendGrid delivers the message", "confidence": "likely" }
    ]
  }
}
```

```json save_trace
{
  "trace": {
    "id": "accept-invite",
    "name": "Invitee accepts an invite",
    "area": "teams",
    "entry": "POST /api/invites/:token/accept",
    "covers": ["/invite/[token]"],
    "steps": [
      { "from": "member", "to": "web", "kind": "http", "async": false, "label": "Opens the invite link", "action": "app/invite/[token]/page.tsx renders AcceptInvite", "code": ["web/app/invite/[token]/page.tsx:10"], "confidence": "verified" },
      { "from": "web", "to": "invites", "kind": "http", "async": false, "label": "POST /api/invites/:token/accept", "action": "InviteService.accept checks the token is unused and not expired", "code": ["api/src/modules/invites/service.ts:40-70"], "confidence": "verified", "returns": "200 + session cookie, or 410 if expired" },
      { "from": "invites", "to": "accounts", "kind": "call", "async": false, "label": "createMember(invite)", "action": "AccountService.createMember adds the user to the workspace", "code": ["api/src/modules/accounts/service.ts:22-40"], "confidence": "verified" },
      { "from": "accounts", "to": "postgres", "kind": "db", "async": false, "label": "INSERT User, Membership", "action": "prisma.$transaction creates both rows and marks the invite used", "code": ["api/src/modules/accounts/service.ts:30"], "confidence": "verified" }
    ]
  }
}
```

Related CRUD endpoints of one resource share a "Manage" trace.

```json save_trace
{
  "trace": {
    "id": "manage-tasks",
    "name": "Member manages tasks on the board",
    "area": "work",
    "entry": "/tasks",
    "covers": ["GET /api/tasks", "POST /api/tasks", "PATCH /api/tasks/:id", "task:updated"],
    "steps": [
      { "from": "member", "to": "web", "kind": "http", "async": false, "label": "Opens /tasks", "action": "TasksPage loads the board with useTasks()", "code": ["web/app/tasks/page.tsx:8"], "confidence": "verified" },
      { "from": "web", "to": "tasks", "kind": "http", "async": false, "label": "GET /api/tasks", "action": "tasksRouter.get returns TaskService.list(workspaceId)", "code": ["api/src/modules/tasks/routes.ts:9"], "confidence": "verified", "returns": "the workspace's tasks" },
      { "from": "web", "to": "tasks", "kind": "http", "async": false, "label": "POST /api/tasks or PATCH /api/tasks/:id", "action": "TaskService.create / TaskService.update validate the body with taskInput", "code": ["api/src/modules/tasks/routes.ts:15-40"], "confidence": "verified", "returns": "the saved task" },
      { "from": "tasks", "to": "postgres", "kind": "db", "async": false, "label": "INSERT / UPDATE Task", "action": "prisma.task.create / prisma.task.update", "code": ["api/src/modules/tasks/service.ts:12-45"], "confidence": "verified" },
      { "from": "tasks", "to": "web", "kind": "ws", "async": true, "label": "task:updated", "action": "io.to(workspaceId).emit('task:updated'); the useTasks socket handler refetches the board", "code": ["api/src/modules/tasks/service.ts:47", "web/hooks/useTasks.ts:20"], "confidence": "verified" }
    ]
  }
}
```

## Phase 7: processes

One business process spans the invite and accept traces, with the expired-invite failure path.

```json save_process
{
  "process": {
    "id": "invite-teammate",
    "name": "Admin invites a teammate",
    "area": "teams",
    "actor": "admin",
    "trigger": { "kind": "user-action", "description": "Admin enters a colleague's e-mail address." },
    "outcome": "The colleague is a member of the workspace.",
    "nodes": [
      { "id": "invite", "type": "start", "label": "Admin invites a colleague by e-mail", "actor": "admin", "next": ["email"], "implementedBy": [{ "trace": "send-invite", "steps": [1, 2, 3] }] },
      { "id": "email", "type": "step", "label": "Colleague receives the invitation", "actor": "system", "next": ["open"], "implementedBy": [{ "trace": "send-invite", "steps": [4, 5, 6] }] },
      { "id": "open", "type": "wait", "label": "Colleague opens the link", "actor": "member", "next": ["valid"], "implementedBy": [{ "trace": "accept-invite", "steps": [1] }] },
      { "id": "valid", "type": "decision", "label": "Invitation still valid?", "actor": "system", "next": [{ "when": "Yes", "to": "join" }, { "when": "Expired or used", "to": "expired" }], "implementedBy": [{ "trace": "accept-invite", "steps": [2] }] },
      { "id": "join", "type": "step", "label": "Colleague joins the workspace", "actor": "system", "next": ["done"], "implementedBy": [{ "trace": "accept-invite", "steps": [3, 4] }] },
      { "id": "done", "type": "end", "label": "Colleague sees the team's boards", "actor": "member" },
      { "id": "expired", "type": "failure", "label": "Colleague is asked for a new invitation", "actor": "member" }
    ],
    "rules": ["An invitation expires after 7 days and works once."]
  }
}
```

```json save_process
{
  "process": {
    "id": "track-work",
    "name": "Team tracks its work",
    "area": "work",
    "actor": "member",
    "trigger": { "kind": "user-action", "description": "Member opens the task board." },
    "outcome": "Everyone in the workspace sees the same, current tasks.",
    "nodes": [
      { "id": "open", "type": "start", "label": "Member opens the task board", "actor": "member", "next": ["change"], "implementedBy": [{ "trace": "manage-tasks", "steps": [1, 2] }] },
      { "id": "change", "type": "step", "label": "Member adds or updates a task", "actor": "member", "next": ["share"], "implementedBy": [{ "trace": "manage-tasks", "steps": [3, 4] }] },
      { "id": "share", "type": "step", "label": "Teammates see the change at once", "actor": "system", "next": ["done"], "implementedBy": [{ "trace": "manage-tasks", "steps": [5] }] },
      { "id": "done", "type": "end", "label": "The board is up to date for everyone", "actor": "system" }
    ]
  }
}
```

## Phase 8

`check_refs`, then `open_map` with `{ "view": "process", "id": "invite-teammate" }`. Report: teams 3/3, work 5/5, messaging 1/1; 2 processes, 3 traces; 1 likely step (SendGrid delivery).
