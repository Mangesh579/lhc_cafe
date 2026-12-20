// Build 12: routes that change something but write no activity_log line, each with the reason. Every other route whose
// ROUTE_ACCESS action is not `view` (and every write route, fixed ones included) calls logActivity (activityCoverage.test.ts).
const AUDITED = "already in audit_log (sign-ins and changes to users, roles and bundles); the Activity screen shows it from there";
export const NO_LOG: Record<string, string> = {
  "POST /auth/login": AUDITED,
  "POST /auth/logout": "nothing is stored: the token is dropped by the browser",
  "POST /auth/change-password": AUDITED,
  "POST /auth/users": AUDITED,
  "PATCH /auth/users/:id": AUDITED,
  "DELETE /auth/users/:id": AUDITED,
  "POST /auth/users/:id/reset-password": AUDITED,
  "POST /auth/bundles": AUDITED,
  "PATCH /auth/bundles/:id": AUDITED,
  "DELETE /auth/bundles/:id": AUDITED,
  "POST /auth/bundles/:id/restore": AUDITED,
  "PUT /auth/roles/:role/bundles": AUDITED,
  "POST /auth/roles/:role/add-area": AUDITED,
};
