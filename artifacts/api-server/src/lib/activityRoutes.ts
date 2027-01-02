// Build 12: routes that change something but write no activity_log line, each with the reason. Every other route whose
// ROUTE_ACCESS action is not `view` (and every write route, fixed ones included) calls logActivity (activityCoverage.test.ts).
const AUDITED = "already in audit_log (sign-ins and changes to users, roles and bundles); the Activity screen shows it from there";
export const NO_LOG: Record<string, string> = {
  "POST /auth/login": AUDITED,
  "POST /auth/logout": "nothing is stored: the token is dropped by the browser",
  "POST /help-tickets/seen": "only marks that the asker opened their own answers (help-tickets); no work is changed",
  "GET /orders/:id/payment-method": "only reads what the Change payment method popup shows; the change itself (POST) writes its line",
  "POST /auth/change-password": AUDITED,
  "POST /auth/users": AUDITED,
  "PATCH /auth/users/:id": AUDITED,
  "DELETE /auth/users/:id": AUDITED,
  "POST /auth/users/:id/reset-password": AUDITED,
  "POST /auth/users/:id/disable": AUDITED, "POST /auth/users/:id/enable": AUDITED,
  "POST /auth/bundles": AUDITED,
  "PATCH /auth/bundles/:id": AUDITED,
  "DELETE /auth/bundles/:id": AUDITED,
  "POST /auth/bundles/:id/restore": AUDITED,
  "POST /auth/roles": AUDITED,
  "PATCH /auth/roles/:id": AUDITED,
  "DELETE /auth/roles/:id": AUDITED,
  "PUT /auth/roles/:role/bundles": AUDITED,
  "POST /auth/roles/:role/add-area": AUDITED,
  "POST /inventory/:id/purchase": "closed since step 2: answers 410 and changes nothing",
  "GET /reprint-requests": "a view: the approver's list of reprint requests (085); asking, deciding and printing write their own lines",
  "POST /events/claims/check": "only checks a claim before it is verified (a view on Events); it changes nothing",
};

// Routes whose handler hands the work to a shared function that calls logActivity: the route's handler must call it
// (activityCoverage.test.ts checks both)
export const VIA: Record<string, string> = {
  "POST /purchase-bills/requests": "sendForApproval", // Build 19: shared with the bill and cash voucher routes
  "POST /help-tickets/:id/answer": "change", // help-tickets: answer and close share one handler
  "POST /help-tickets/:id/close": "change",
  "PATCH /accountant-questions/:id": "change", // accountant-board: edit, answer, retire and bring back share one handler
  "POST /accountant-questions/:id/answer": "change",
  "POST /accountant-questions/:id/retire": "change",
  "POST /accountant-questions/:id/restore": "change",
  "POST /reprint-requests": "saveStep", // 085: ask, cancel, approve and reject share one function
  "POST /reprint-requests/:id/cancel": "saveStep",
  "POST /reprint-requests/:id/approve": "saveStep",
  "POST /reprint-requests/:id/reject": "saveStep",
  "POST /inventory/:id/hide": "setHidden", // Build 20: Hide and Show again share one handler
  "POST /inventory/:id/show": "setHidden",
  "POST /hotel/reservations/:id/refund": "outflow",
  "DELETE /hotel/rates/:id": "deactivateOrRemove",
  "DELETE /hotel/channel-room-map/:id": "deactivateOrRemove",
  "POST /hotel/reservations/:id/forfeit": "outflow",
  "POST /inventory/counts/:id/approve": "decide",
  "POST /inventory/counts/:id/reject": "decide",
  "POST /inventory/counts/:id/review": "decide",
  "POST /purchase-bills/requests/:id/reject": "close",
  "POST /purchase-bills/requests/:id/cancel": "close",
  "DELETE /loyalty/customers/:id": "archiveCustomer",
  "POST /loyalty/customers/:id/archive": "archiveCustomer",
};
