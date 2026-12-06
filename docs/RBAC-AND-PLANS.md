# Corkfolk: workspaces, roles (RBAC) and plans

**Status:** proposal for launch, written 6 December 2026. Nothing here is built yet. The numbers
and prices are placeholders for the owner to decide (see "Decisions needed" at the end).

The current `backend-v1` design (see `ARCHITECTURE.md`, `DATABASE.md` and
`architecture-map.html`) covers one person owning boards, editors helping them, invite links for
contributors, and one platform super admin. That is enough for a demo, not for a product people
pay for. This document adds the missing layer: **workspaces**, a **role hierarchy** and **plans
with enforced policies**.

---

## 1. The model in one picture

```
Platform (Corkfolk)
 ├─ Super admin          staff, full access, every action audited
 └─ Support              staff, read-only, time-limited, audited
      │
Workspace  ← the paying customer: a family, a company, a club, a research team
 ├─ Owner                one per workspace; billing, delete, transfer ownership
 ├─ Admin                manage members, boards, settings, invites (no billing)
 ├─ Editor               create, edit, publish and remove stories on boards they can access
 ├─ Contributor          submit stories for review; cannot publish
 └─ Viewer               see private boards; cannot add anything
      │
   Board (many per workspace, limited by plan)
    ├─ visibility: public / unlisted / private
    ├─ optional per-board role grants (see 3.2)
    └─ invite links → guest contributors without an account (always held for review)
```

Today's `accounts` row becomes the person. Today's "board owner" becomes the owner of a
**personal workspace** created automatically at sign-up, so nothing existing breaks.

---

## 2. Roles and permissions

| Action | Owner | Admin | Editor | Contributor | Viewer | Guest (invite link) |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| View public / unlisted board | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (link only) |
| View private board | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Submit a story (held for review) | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Publish, edit or remove any story | ✓ | ✓ | ✓ | | | |
| See consent records | ✓ | ✓ | ✓ | | | |
| Create / delete boards | ✓ | ✓ | | | | |
| Change board visibility and roles list | ✓ | ✓ | | | | |
| Create / revoke invite links | ✓ | ✓ | ✓ | | | |
| Invite / remove members, change roles | ✓ | ✓ (not owners or other admins) | | | | |
| Billing, plan, invoices | ✓ | | | | | |
| Delete workspace, transfer ownership | ✓ | | | | | |
| Export all data | ✓ | ✓ | | | | |

Rules:
- Exactly one **owner** per workspace (enforced by a DB constraint and trigger). Ownership is
  transferred, never left empty.
- Admins cannot promote anyone to admin or owner, or remove another admin. Only the owner can.
- Nobody can raise their own role.
- Platform **super admin** and **support** are separate from workspace roles and come from a
  staff table keyed by user id (`sub`), never by email (see the 5 Dec review, item 1).

## 3. Per-board grants

A workspace role is the default for every board. An admin can give someone a **higher role on
one board only**, for example a contributor who edits just the "Reunion 2027" board. A grant can
never go above admin, and a private board can be limited to named members only.

---

## 4. Plans and policies

Placeholders. The owner decides names, limits and prices.

| | Free | Plus (families, small groups) | Team (companies, clubs) | Organisation |
|---|---|---|---|---|
| Boards | 1 | 5 | Unlimited | Unlimited |
| Members (seats) | 3 | 15 | 50 included, then per seat | Custom |
| Stories | 100 | 2,000 | 20,000 | Custom |
| Media storage | 500 MB | 5 GB | 50 GB | Custom |
| Private boards | | ✓ | ✓ | ✓ |
| Roles available | Owner, Editor, Guest | + Contributor, Viewer | + Admin, per-board grants | + custom roles |
| Invite links | 1 active | 10, with expiry | Unlimited, with limits | Unlimited |
| Remove Corkfolk badge | | ✓ | ✓ | ✓ |
| Audit log | 7 days | 30 days | 1 year + export | Custom |
| Custom domain, SSO | | | | ✓ |
| Price (placeholder) | Free | ~$5 / month | ~$29 / month | Contact us |

### Policy rules
- **Server decides, browser only hides buttons.** Every Netlify Function calls one policy check
  before acting. Hiding a button in the UI is a convenience, not security.
- **Two checks, always:** `can(user, action, resource)` for the role, then
  `withinLimit(workspace, metric)` for the plan. Both read from the database, never from the client.
- **Limits are data, not code:** a `plan_entitlements` table holds every limit, so changing a
  plan never needs a deploy.
- **Downgrades never delete anything.** If a workspace goes over its new limits, extra boards and
  seats become read-only. Owners get a 14-day grace period and email reminders.
- **Payment failure:** 7 days of normal access with warnings, then read-only. Public boards stay
  viewable so families and teams don't lose their stories overnight.
- **Usage alerts** at 80% and 100% of each limit, reusing the existing `platform_alerts` work.
- **Consent rules apply on every plan.** No plan unlocks publishing without the consent checklist.

---

## 5. Billing

- **Provider:** Stripe Billing (cards worldwide, INR supported) or Razorpay if most early
  customers are in India. Pick one. Keep it behind a small `billing` module so it can change.
- **Source of truth:** provider webhooks write to a `subscriptions` table. The app never trusts a
  plan value sent by the browser. Webhooks are verified by signature and stored idempotently.
- **Checkout and invoices:** use the provider's hosted checkout and customer portal, so Corkfolk
  never handles card details.
- **Only the workspace owner** sees billing pages.

---

## 6. Database changes (on top of `db/migrations/0001_init.sql`)

```
workspaces           id, name, slug, owner_user_id, plan_key, status, created_at
workspace_members    workspace_id, user_id, role (owner|admin|editor|contributor|viewer),
                     invited_by, created_at        UNIQUE(workspace_id, user_id)
board_grants         board_id, user_id, role       (per-board raise, never above admin)
plans                key (free|plus|team|org), name, active
plan_entitlements    plan_key, metric (boards|seats|stories|storage_bytes|...), limit_value
subscriptions        workspace_id, provider, provider_customer_id, provider_sub_id,
                     plan_key, status, current_period_end, cancel_at
usage_counters       workspace_id, metric, value, updated_at   (kept in step by triggers)
staff_users          user_id (sub), role (super_admin|support), expires_at
billing_events       provider_event_id (unique), type, payload, processed_at
```

- `boards.account_id` becomes `boards.workspace_id`. A one-time migration creates a personal
  workspace per account and moves its boards.
- `board_members` is replaced by `workspace_members` + `board_grants`.
- `accounts.plan_tier` moves to `workspaces.plan_key`.
- RLS: every workspace-scoped table checks membership through one helper,
  `has_workspace_role(workspace_id, min_role)`, with `FORCE ROW LEVEL SECURITY` and a
  non-owner app role (5 Dec review, item 3).

---

## 7. New API endpoints (sketch)

```
POST   /api/workspaces                       create (owner = caller)
GET    /api/workspaces/:id                   details, plan, usage
POST   /api/workspaces/:id/members           invite by email (admin+; seat limit checked)
PATCH  /api/workspaces/:id/members/:userId   change role (rules in section 2)
DELETE /api/workspaces/:id/members/:userId
POST   /api/workspaces/:id/transfer          owner only
POST   /api/boards/:slug/grants              per-board role (admin+)
POST   /api/billing/checkout                 owner only → provider checkout URL
POST   /api/billing/portal                   owner only → provider portal URL
POST   /api/billing/webhook                  provider → subscriptions (signature verified)
```

Every existing board and story endpoint gains the two policy checks from section 4.

---

## 8. How the architecture map should change

`docs/architecture-map.html` currently shows four lanes. For launch it needs two more:

1. **Workspaces & roles:** sign-up → personal workspace → invite members → role check
   (`can()`) → per-board grants → private board access.
2. **Plans & billing:** choose plan → hosted checkout → webhook → `subscriptions` →
   `plan_entitlements` → limit check (`withinLimit()`) → 80% / 100% alerts → downgrade to
   read-only.

The existing lanes also change: "Board creation" checks the workspace's board limit, "Invite
generator" checks role and invite limit, and "CEO Super Admin" reads from `staff_users` instead
of an email allowlist.

---

## 9. Build order

1. Finish the 5 Dec "Must fix" items on `backend-v1` (they're prerequisites, especially RLS).
2. Workspaces, `workspace_members`, the role table and `can()`, with tests for every row of the
   permission table in section 2.
3. `plans`, `plan_entitlements`, `usage_counters` and `withinLimit()`, all on the free plan only.
4. Billing provider, webhooks and `subscriptions`. Test in the provider's test mode on the Neon
   **dev** branch.
5. UI: workspace switcher, members page, plan and usage page, upgrade prompts.
6. Update Privacy and Terms (billing data, sub-processors, refunds), with a person reviewing them.

---

## Decisions needed from the owner

1. Plan names, limits and prices (section 4 is a placeholder).
2. Billing provider: Stripe or Razorpay.
3. Is "Organisation" (SSO, custom domain) needed at launch, or later?
4. Should guests (invite links) be allowed on the Free plan?
5. Grace periods: are 14 days for downgrades and 7 days for failed payments right?
6. Per-workspace pricing with seat caps (proposed), or pure per-seat pricing?
