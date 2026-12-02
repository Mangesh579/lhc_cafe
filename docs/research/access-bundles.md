# Access bundles and recommended pages: research and design

Date: 2026-12-02. Question: how should the admin build named bundles of page permissions (like AWS IAM managed
policies), assign them to roles, and get suggestions for related pages? Sources are first-party docs and specs only.
The app facts come from `artifacts/api-server/src/lib/access.ts` and `db/migrations/035_page_access.sql`.

## 1. What AWS IAM does

### Three kinds of policy
- AWS managed policies are "created and administered by AWS". You "cannot change the permissions" in them. When AWS
  updates one, "the update affects all principal entities ... that the policy is attached to."
  https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_managed-vs-inline.html
- Customer managed policies are ones you create and "can change and update ... as often as you like". Changes apply
  to every attached principal. AWS suggests: "A great way to create a customer managed policy is to start by copying
  an existing AWS managed policy." (same page)
- Inline policies keep "a strict one-to-one relationship between a policy and an identity" and are deleted with the
  identity. "If a policy could apply to more than one entity, it's better to use a managed policy." (same page)

### AWS's recommendation: managed over inline
- "In most cases, we recommend that you use managed policies instead of inline policies."
  https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies-choosing-managed-or-inline.html
- Reasons given (same page): reusability (one policy, many principals; "a library of policies"); central change
  management (edit once, applies everywhere, versus editing each inline copy); versioning and rollback; delegating
  attach/detach to limited admins. Inline is for when you want permissions never "inadvertently assigned to an
  identity other than the one they're intended for."
- You can combine both: "use both managed and inline policies together to define common and unique permissions".

### Several policies on one role, and how they combine
- Default quota: 20 managed policies per role, max 25.
  https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_iam-quotas.html
- Evaluation: "By default, all requests are implicitly denied". "Requests must be explicitly allowed". "An explicit
  deny overrides an explicit allow." If any statement in any identity policy allows the action, evaluation continues;
  if none does, the request is implicitly denied.
  https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic_policy-eval-denyallow.html
- So the effective grant from several identity policies is the union of their allows, minus any explicit deny.
  Limits such as permissions boundaries and SCPs work as an intersection: an action must be allowed by both.
  https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html

### Versioning
- Editing a customer managed policy does not overwrite it: "IAM creates a new version". IAM stores up to five. The
  "default version" is "the operative version" for every attached principal. Rollback = set an older version as the
  default. Inline policies have no versions.
  https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_managed-versioning.html

### Job function policies
- AWS ships policies that "align closely with commonly used job functions" (AdministratorAccess, Billing,
  DatabaseAdministrator, ViewOnlyAccess, SecurityAudit...). AWS maintains them. You may copy one, but "that copy is
  not automatically updated".
  https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_job-functions.html
- AWS is clear that these are a starting point: "AWS managed policies don't grant least privilege permissions."
  "The most secure way to grant least privilege is to write a custom policy with only the permissions needed by your
  team." You "must create a process to allow your team to request more permissions". (same page)

### Least-privilege tools
- Last accessed information (Access Advisor) helps "identify unused permissions so that you can remove them". It
  shows when each allowed service or action was last used; tracking is at least 400 days for services.
  https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_last-accessed.html
- Access Analyzer policy generation reads up to 90 days of CloudTrail and builds "a policy template that contains
  the permissions that the entity used". You then review, add or remove permissions, and save it as a managed
  policy. AWS warns: "Do not use policy generation for auditing purposes; use CloudTrail instead."
  https://docs.aws.amazon.com/IAM/latest/UserGuide/access-analyzer-policy-generation.html
- Note: both tools remove what is unused. Neither suggests what to add.

## 2. NIST RBAC (Ferraiolo, Sandhu, Gavrila, Kuhn, Chandramouli)

Source: "A Proposed Standard for Role-Based Access Control", NIST, Dec 2000, the basis of ANSI/INCITS 359-2004
(revised 2012). https://csrc.nist.gov/csrc/media/projects/role-based-access-control/documents/rbac-std-draft.pdf
and https://csrc.nist.gov/projects/role-based-access-control

- Four parts: Core RBAC, Hierarchical RBAC, Static Separation of Duty (SSD), Dynamic Separation of Duty (DSD).
  "Core RBAC is required in any RBAC system, but the other components are independent of each other".
- Core: "users are assigned to roles, permissions are assigned to roles and users acquire permissions by being
  members of roles." Both assignments are many-to-many. "Permission is an approval to perform an operation on one or
  more RBAC protected objects." A role is "a job function within the context of an organization".
- Core requires review: who has which role, and (advanced) which permissions a role has.
- Hierarchy: "senior roles acquire the permissions of their juniors". General hierarchies allow multiple
  inheritance, which gives "the ability to compose a role from multiple subordinate role[s]". In the worked example a
  user's permissions are "the union of the permission sets" of all roles above them in the graph.
- SSD: "enforce constraints on the assignment of users to roles", for "conflict of interest policies". Example:
  Billing Clerk and Accounts Receivable Clerk are "mutually exclusive". Formally a pair (role set, n): no user gets n
  or more roles from the set. SSD must also hold through inherited roles.
- DSD: constraints "on the roles that can be activated within or across a user's sessions". Example: Cashier and
  Cashier Supervisor may both be held, but not at once.
- Purpose of SoD: "fraud and major errors cannot occur without deliberate collusion of multiple users."

Mapping to this app: our "area + level" is an RBAC permission. A bundle is a named permission set, which behaves
like a junior role in a general hierarchy: a role "inherits" every bundle attached to it. Our roles are the RBAC
roles; users hold one role each, so SSD reduces to "one role must not hold two conflicting permissions".

## 3. Comparable admin patterns

- AWS IAM Identity Center: "A permission set is a template that you create and maintain that defines a collection
  of one or more IAM policies." "As you modify the permission set, IAM Identity Center ensures that the corresponding
  IAM policies and roles are updated accordingly." Several permission sets can go to one user.
  https://docs.aws.amazon.com/singlesignon/latest/userguide/permissionsetsconcept.html
- Azure: "If the Azure built-in roles don't meet the specific needs of your organization, you can create your own
  custom roles." "Typically, you start with an existing built-in role and then modify it". A custom role in use
  cannot be deleted until its assignments are removed. Microsoft advises listing actions explicitly instead of
  wildcards, because wildcards silently grant future actions.
  https://learn.microsoft.com/en-us/azure/role-based-access-control/custom-roles
- Google Cloud: predefined roles are maintained by Google, which "automatically updates their permissions". For
  custom roles, "You are responsible for maintaining custom roles", and if based on predefined roles you should
  "routinely check those predefined roles for permission changes".
  https://docs.cloud.google.com/iam/docs/roles-overview

Common pattern across all three: built-in sets maintained by the vendor, editable copies owned by the customer,
many sets per principal, union of grants, change once and it applies everywhere.

## 4. Design recommendation for this app

### 4.1 Data model
```
access_bundle        (id, key unique, name, description, built_in bool, version int,
                      created_by, updated_by, updated_at)
access_bundle_area   (bundle_id, area, level 'view'|'edit', PRIMARY KEY (bundle_id, area))
role_bundle          (role, bundle_id, assigned_by, assigned_at, PRIMARY KEY (role, bundle_id))
access_bundle_version(bundle_id, version, areas jsonb, saved_by, saved_at, PRIMARY KEY (bundle_id, version))
```
- Keep the existing checks: `role <> 'admin'` on `role_bundle`; `level` is valid only if the area's `levels` allow
  it (checked in code against `AREAS`, since areas live in code).
- Store one level per area per bundle ("edit" implies "view", as today). This keeps the existing
  `edit_needs_view` rule true by construction.
- Cap bundles per role (for example 10). AWS caps at 20 per role for the same reason: keep it reviewable.

### 4.2 Effective access: union, no deny
- Effective(role, area) = the highest level across all bundles attached to the role. Nothing attached = no access
  (implicit deny, as in AWS).
- The admin keeps everything, outside the bundle system, as today.
- Fixed rules (salaries, voids, VAT switches, month close, users page...) stay in code, outside bundles. They act
  like an AWS permissions boundary: no bundle can grant them.
- Do not add explicit deny. AWS needs it for many overlapping policy sources. Here one admin edits a handful of
  bundles, and deny makes "why can't she see this?" hard to answer. To take access away, remove the bundle or edit
  it. This is the simplest safe option.
- Show the result as today's grid, read-only, with each cell saying which bundle grants it (the RBAC "review"
  requirement).

### 4.3 Built-in bundles and today's data
- Turn today's code defaults into built-in bundles, one per role ("Default: Reception", ...), generated from
  `AREAS[].view/edit`. Like AWS managed policies: read-only in the UI, updated when the code ships, and the change
  reaches every role using them.
- Optionally add a few task bundles in code (for example "Hotel front desk", "Cash handling", "Bookkeeping") built
  from the same areas. These are the "job function" bundles.
- "Make a copy" turns any built-in bundle into an editable bundle (customer managed). As AWS and Google warn, the
  copy does not get later code updates; show "based on Default: X, which has changed since" when that happens.
- Migration of `role_area_access`: overrides can remove access, which a union cannot express. So for each role with
  rows, create one editable bundle "Reception (custom)" = defaults with the overrides applied, attach it, and do not
  attach that role's built-in default. Roles with no rows get their built-in default. Re-run the existing access
  matrix test to prove nobody's access changed. Keep `role_area_access` read-only for one release, then drop it.
- No inline per-role bundles. AWS itself recommends managed over inline; a one-off need is a one-role bundle.

### 4.4 Editing a bundle, versions, audit
- Saving a bundle changes access for every role using it (central change management). Before saving, show:
  "This changes access for: supervisor, reception" with a per-role diff of gained and lost areas.
- Each save writes a new row to `access_bundle_version` with the full area list. Keep all versions (they are tiny).
  "Restore" saves an old version as a new version; never rewrite history.
- Write every bundle create, edit, delete, attach and detach to the existing `audit_log`, with before and after.
- A bundle attached to any role cannot be deleted until detached (Azure's rule). Built-in bundles cannot be deleted.
- Clear the access cache (`clearAccessCache`) on every bundle or assignment change.

### 4.5 Recommended related pages
AWS tools only remove unused access, so this needs its own rule. Use a fixed, hand-checked list, not usage data.

1. Primary source: a `related` list on each area in `AREAS`, with a short reason. Examples from today's areas:
   `hotel_money` -> `hotel_desk`, `hotel_rooms`, `usd_rate`; `hotel_desk` -> `hotel_rooms`, `housekeeping`;
   `purchases` -> `suppliers`, `inventory`; `receivables` -> `order_log`, `credit_control`;
   `school_reports` -> `school`; `settlements` -> `ledgers`; `accounts` -> `ledgers`, `reports`.
2. Keep it honest with a test: for each page, list the API routes its screens call, look up each route in
   `ROUTE_ACCESS`, and fail if a route needs an area that is neither the page's own area nor in its `related` list.
   This catches "page A reads data guarded by area B" automatically. (`ROUTE_ACCESS` already lists every route
   and its areas.)
3. Second signal, shown lower: areas that appear together with the chosen area in the built-in bundles.
4. UI: when the admin ticks an area for a bundle, show "Usually needed with this: ..." with one-click add. Never
   add silently. Do not use usage logs: they are slower, need history, and AWS itself says activity data is not for
   auditing.

### 4.6 Separation of duty (warnings)
Users hold one role, so these are SSD checks on a role's effective access. Warn on save; the admin may confirm,
because a small business sometimes has one person do both. Record the confirmation in `audit_log`.
- `purchases` edit + `suppliers` edit: create a supplier and pay its bills.
- `hotel_money` edit + `hotel_refunds` edit: take a payment and refund it.
- `receivables` edit + `credit_control` edit: record receipts and change credit terms.
- `expenses` edit + `accounts` edit: record a spend and post or adjust its journal.
- `cash_drawer` edit + `settlements` edit: count the cash and settle it.
- Voids, reversals, credit notes and month close are already fixed in code to the admin, so "create and void the
  same money document" cannot be granted by any bundle. Keep it that way; list it on the screen as now.
Define the pairs as data next to `AREAS` (role set and n = 2, as in the NIST SSD definition), with a test.

## 5. Open questions for the owner
- Should built-in bundles be per role (simplest migration) or per task (nicer to mix)? Recommendation: per role
  first, task bundles later.
- Should SoD pairs block or only warn? Recommendation: warn and log.
- Limit on bundles per role: 10?
