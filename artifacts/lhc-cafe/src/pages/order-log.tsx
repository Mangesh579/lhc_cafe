import { askConfirm } from "@/components/ui/ask";
import { useState, useEffect, Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { paymentSummary, orderHasMode, rs } from "@/lib/payments";
import { useListOrders, useListMenuCategories, useListMenuItems, type Order } from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PaidBillCancel } from "@/components/PaidBillCancel";
import { PaymentMethodLines } from "@/components/PaymentMethodChange";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bsDay, nepalDay, nepalToday, nepalWall, addDays } from "@/lib/bsDate";
import { format } from "date-fns";
import { ChevronDown, ChevronUp, User, Download } from "lucide-react";
import { loadXlsx, loadPdf } from "@/lib/exportLibs";
import { InvoiceFixButtons } from "@/components/InvoiceFix";
import { useAuth } from "@/contexts/auth";
import { useToast } from "@/hooks/use-toast";
import { printCafeReprint } from "@/lib/cafeReprint";
import { ReprintButton } from "@/components/ReprintButton";
import { useRequestId } from "@/lib/requestId";
import { useAccess } from "@/lib/access";
import { LoadError } from "@/components/ui/load-error";
import { discountSplit } from "@/lib/billDiscounts";

// A moment as its Nepal day in BS, and with the Nepal time (the shared helper: Nepal day first, then BS)
function toNepaliDate(dateStr: string): string { return bsDay(dateStr); }
function toNepaliDateTime(dateStr: string): string {
  try { return `${bsDay(dateStr)}, ${format(nepalWall(dateStr), "h:mm a")}`; } catch { return dateStr; }
}

// Credit notes (2026-11-27): what reduces this sale (item-wise and cancel notes, not a Wrong-customer move), and whether
// this invoice is the re-issue of a moved sale (then it is not counted: the sale counts once, on the original invoice)
const creditNotesOf = (o: any): number => Number(o?.salesCreditNotes ?? 0);
const creditNotesNetOf = (o: any): number => Number(o?.salesCreditNotesNet ?? 0);
const isReissue = (o: any): boolean => !!o?.reissueOf;
// Hotel stay bills (2026-11-27): the printed bill names the guest, the room and, for an included breakfast, the breakfasts
const netAfterNotes = (o: any): number => Math.round((parseFloat(String(o.totalAmount)) - creditNotesOf(o)) * 100) / 100;
const moveNote = (o: any): string => o?.reissueOf ? `Re-issue of ${o.reissueOf} (not counted again)`
  : [o?.movedTo ? `Moved to ${o.movedTo}` : null, ...((o?.creditNoteList ?? []) as any[]).filter(n => n.kind !== "reissue").map(n => `${n.noteNo} ${n.noteDate}`)].filter(Boolean).join(", ");

// Profit for one order: net sales (after discount, without VAT or card charge) minus ingredient cost
function orderProfitLegacy(order: any) {
  const items: any[] = order.items ?? [];
  const cost = items.reduce((s, i) => s + parseFloat(String(i.unitCost ?? 0)) * i.quantity, 0);
  const complete = items.length > 0 && items.every(i => i.costComplete);
  const total = parseFloat(String(order.totalAmount ?? 0));
  const vat = parseFloat(String(order.vatAmount ?? 0));
  const revenue = order.isNc ? 0 : Math.max(0, total - vat) - creditNotesNetOf(order);
  return { cost, complete, revenue, profit: revenue - cost };
}

function ProfitBreakdownLegacy({ order }: { order: any }) {
  if (order.orderStatus === "cancelled" || order.paymentStatus === "cancelled") return null;
  const items: any[] = order.items ?? [];
  if (items.length === 0) return null;
  const p = orderProfit(order);
  const money = (n: number) => `Rs. ${n.toFixed(2)}`;
  return (
    <div className="mt-2 border rounded-md bg-background overflow-hidden">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-3 py-1.5 bg-muted/40">Cost &amp; profit (admin only)</p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="px-3 py-1 text-left font-medium">Item</th>
              <th className="px-2 py-1 text-right font-medium">Qty</th>
              <th className="px-2 py-1 text-right font-medium">Selling price</th>
              <th className="px-2 py-1 text-right font-medium">Ingredient cost</th>
              <th className="px-2 py-1 text-right font-medium">Profit / item</th>
              <th className="px-3 py-1 text-right font-medium">Total profit</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i: any) => {
              const price = parseFloat(String(i.unitPrice ?? 0));
              const hasCost = i.unitCost != null;
              const cost = hasCost ? parseFloat(String(i.unitCost)) : 0;
              const ok = hasCost && i.costComplete;
              const per = price - cost;
              return (
                <tr key={i.id} className="border-t">
                  <td className="px-3 py-1">{i.menuItemName}</td>
                  <td className="px-2 py-1 text-right">{i.quantity}</td>
                  <td className="px-2 py-1 text-right whitespace-nowrap">{money(price)}</td>
                  <td className="px-2 py-1 text-right whitespace-nowrap">
                    {hasCost ? <>{money(cost)}{!i.costComplete && <span className="text-amber-700 dark:text-amber-600"> incomplete</span>}{i.costEstimated && <span className="text-muted-foreground"> est.</span>}</> : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className={`px-2 py-1 text-right whitespace-nowrap ${ok ? (per >= 0 ? "text-green-700" : "text-red-600") : ""}`}>{ok ? money(per) : "—"}</td>
                  <td className={`px-3 py-1 text-right whitespace-nowrap font-medium ${ok ? (per >= 0 ? "text-green-700" : "text-red-600") : ""}`}>{ok ? money(per * i.quantity) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="px-3 py-2 border-t bg-muted/20 text-xs space-y-0.5">
        <div className="flex justify-between"><span>{order.isNc ? "Sales (Not Chargeable, nothing collected)" : "Net sales (after discount, without VAT and card charge)"}</span><span>{money(p.revenue)}</span></div>
        <div className="flex justify-between"><span>Ingredient cost</span><span>{money(p.cost)}</span></div>
        <div className="flex justify-between font-semibold">
          <span>Profit</span>
          {p.complete
            ? <span className={p.profit >= 0 ? "text-green-700" : "text-red-600"}>{money(p.profit)}{p.revenue > 0 && ` (${((p.profit / p.revenue) * 100).toFixed(0)}%)`}</span>
            : <span className="text-amber-700">Not final: some items have no complete costing</span>}
        </div>
      </div>
    </div>
  );
}

// Net profit for one order: net sales (after discount, without VAT) minus ingredients, operating costs and overhead share
function orderProfit(order: any) {
  const items: any[] = order.items ?? [];
  let ingredient = 0, variable = 0, fixed = 0;
  let ingredientOk = items.length > 0, opOk = items.length > 0;
  for (const i of items) {
    const q = i.quantity;
    ingredient += parseFloat(String(i.unitCost ?? 0)) * q;
    if (!(i.unitCost != null && i.costComplete)) ingredientOk = false;
    const op = i.opCost;
    if (op) {
      variable += op.variable * q; fixed += op.fixed * q;
      if (!(op.variableComplete && op.fixedComplete)) opOk = false;
    } else opOk = false;
  }
  const total = parseFloat(String(order.totalAmount ?? 0));
  const vat = parseFloat(String(order.vatAmount ?? 0));
  const revenue = order.isNc ? 0 : Math.max(0, total - vat) - creditNotesNetOf(order); // credit notes come off, pre-VAT
  const cost = ingredient + variable + fixed;
  return { revenue, ingredient, variable, fixed, cost, ingredientOk, opOk, complete: ingredientOk && opOk, profit: revenue - cost, grossProfit: revenue - ingredient };
}

function ProfitBreakdown({ order }: { order: any }) {
  if (order.orderStatus === "cancelled" || order.paymentStatus === "cancelled") return null;
  const items: any[] = order.items ?? [];
  if (items.length === 0) return null;
  const p = orderProfit(order);
  const resNames: string[] = [];
  for (const i of items) for (const r of i.opCost?.resources ?? []) if (!resNames.includes(r.resource)) resNames.push(r.resource);
  const m = (n: number) => n.toFixed(2);
  const resCost = (i: any, name: string) => (i.opCost?.resources ?? []).find((r: any) => r.resource === name)?.cost ?? 0;
  const noProfile = items.some(i => i.opCost && !i.opCost.profileAssigned);
  const noPrice = items.some(i => i.opCost?.profileAssigned && !i.opCost.variableComplete);
  const noRate = items.some(i => i.opCost && !i.opCost.fixedComplete);
  const cell = "px-2 py-1 text-right whitespace-nowrap";
  return (
    <div className="mt-2 border rounded-md bg-background overflow-hidden">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-3 py-1.5 bg-muted/40">Cost &amp; net profit (admin and accountant only). Figures per dish unless stated.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead className="text-muted-foreground">
            <tr>
              <th className="px-3 py-1 text-left font-medium">Item</th>
              <th className={cell}>Qty</th>
              <th className={cell}>Selling price</th>
              <th className={cell}>Ingredients</th>
              {resNames.map(n => <th key={n} className={cell}>{n}</th>)}
              <th className={cell}>Salary share</th>
              <th className={cell}>Electricity share</th>
              <th className={cell}>Other overhead</th>
              <th className={cell}>Total cost</th>
              <th className={cell}>Net profit</th>
              <th className="px-3 py-1 text-right font-medium whitespace-nowrap">Total net profit</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i: any) => {
              const price = parseFloat(String(i.unitPrice ?? 0));
              const ing = i.unitCost != null ? parseFloat(String(i.unitCost)) : 0;
              const op = i.opCost;
              const total = ing + (op ? op.variable + op.fixed : 0);
              const ok = i.unitCost != null && i.costComplete && op && op.variableComplete && op.fixedComplete;
              const per = price - total;
              const tone = ok ? (per >= 0 ? "text-green-700" : "text-red-600") : "text-muted-foreground";
              return (
                <tr key={i.id} className="border-t">
                  <td className="px-3 py-1">{i.menuItemName}</td>
                  <td className={cell}>{i.quantity}</td>
                  <td className={cell}>{m(price)}</td>
                  <td className={cell}>{i.unitCost != null ? m(ing) : "—"}{i.costEstimated && <span className="text-muted-foreground"> est.</span>}</td>
                  {resNames.map(n => <td key={n} className={cell}>{m(resCost(i, n))}</td>)}
                  <td className={cell}>{m(op?.salary ?? 0)}</td>
                  <td className={cell}>{m(op?.electricity ?? 0)}</td>
                  <td className={cell}>{m(op?.other ?? 0)}</td>
                  <td className={`${cell} font-medium`}>{m(total)}</td>
                  <td className={`${cell} ${tone}`}>{m(per)}</td>
                  <td className={`px-3 py-1 text-right whitespace-nowrap font-medium ${tone}`}>{m(per * i.quantity)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="px-3 py-2 border-t bg-muted/20 text-xs space-y-0.5">
        <div className="flex justify-between"><span>{order.isNc ? "Sales (Not Chargeable, nothing collected)" : "Net sales (after discount, without VAT)"}</span><span>Rs. {m(p.revenue)}</span></div>
        <div className="flex justify-between"><span>Ingredient cost</span><span>Rs. {m(p.ingredient)}</span></div>
        <div className="flex justify-between"><span>Operating costs ({resNames.join(", ") || "none"})</span><span>Rs. {m(p.variable)}</span></div>
        <div className="flex justify-between"><span>Allocated overhead (salary, electricity, other)</span><span>Rs. {m(p.fixed)}</span></div>
        <div className="flex justify-between border-t pt-0.5"><span>Total actual cost</span><span>Rs. {m(p.cost)}</span></div>
        <div className="flex justify-between font-semibold">
          <span>Total net profit of this order</span>
          {p.complete
            ? <span className={p.profit >= 0 ? "text-green-700" : "text-red-600"}>Rs. {m(p.profit)}{p.revenue > 0 && ` (${((p.profit / p.revenue) * 100).toFixed(0)}%)`}</span>
            : <span className="text-amber-700">Not final</span>}
        </div>
        {!p.ingredientOk && <p className="text-amber-700">Some ingredient costs are missing.</p>}
        {noProfile && <p className="text-amber-700">Some dishes have no operating profile (Expenses → Operating costs).</p>}
        {noPrice && <p className="text-amber-700">Some resource prices are not set.</p>}
        {noRate && <p className="text-amber-700">No overhead rate for this month yet.</p>}
      </div>
    </div>
  );
}

// item-discounts: every discount on the bill with who gave it, when and why (a taken-back one is struck through)
function DiscountLines({ order }: { order: any }) {
  const rows: any[] = order.discounts ?? [];
  const d = discountSplit(order);
  if (!rows.length) return d.bill > 0 ? <p className="text-xs text-blue-700 dark:text-blue-400">Discount: −Rs. {d.bill.toFixed(0)}</p> : null;
  const reversed = new Set(rows.filter(r => r.reversesId != null).map(r => r.reversesId));
  const itemName = (id: number | null) => order.items?.find((i: any) => i.id === id)?.menuItemName ?? "an item";
  return (
    <div className="space-y-0.5 mt-1">
      {(d.item > 0 || d.bill > 0) && <p className="text-xs font-medium text-blue-700 dark:text-blue-400">{[d.item > 0 ? `Item discounts −Rs. ${d.item.toFixed(2)}` : "", d.bill > 0 ? `Bill discount −Rs. ${d.bill.toFixed(2)}` : ""].filter(Boolean).join(" · ")}</p>}
      {rows.filter(r => r.reversesId == null).map(r => (
        <p key={r.id} className={`text-xs ${reversed.has(r.id) ? "line-through text-muted-foreground" : "text-blue-700 dark:text-blue-400"}`}>
          {r.scope === "item" ? itemName(r.orderItemId) : "Whole bill"}: {r.method === "percent" ? `${Number(r.value)}%` : `Rs. ${Number(r.value).toFixed(2)}`} (−Rs. {Number(r.amount).toFixed(2)}) · {r.reason} · {r.createdBy}, {format(nepalWall(r.createdAt), "MMM d, h:mm a")}
          {reversed.has(r.id) ? ` · taken back: ${rows.find(x => x.reversesId === r.id)?.reason ?? ""}` : ""}
        </p>
      ))}
    </div>
  );
}

// small-hardening-2: bills per page of All history
const ORDER_LOG_PAGE = 100;
const API_BASE = import.meta.env.VITE_API_BASE ?? "";

export default function OrderLog() {
  const [useNepaliDate, setUseNepaliDate] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [paymentStatusFilter, setPaymentStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  // speed 2026-11-30: with no date chosen, the last 30 days (was the café's whole history on every visit); one click loads it all
  const [allHistory, setAllHistory] = useState(false);
  const since30 = addDays(nepalToday(), -30); // Nepal day, 30 days ago
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [tableFilterText, setTableFilterText] = useState("");
  const [staffFilterValue, setStaffFilterValue] = useState("");
  const [staffOptions, setStaffOptions] = useState<string[]>([]);
  const [customerSearchText, setCustomerSearchText] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [expandedOrders, setExpandedOrders] = useState<Set<number>>(new Set());
  const [allCustomers, setAllCustomers] = useState<any[]>([]);
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const acc = useAccess(); // Build 11: Recalculate costs (Order Log), the admin's by default
  // owner, 2026-12-13: "Cancel bill" on a paid bill: the admin any day, a supervisor today's bills only; never on a posted or
  // locked day (the server answers dayClosed and billToday, and refuses anyway)
  const canCancel = (o: any) => o.paymentStatus === "paid" && o.orderStatus !== "cancelled" && !o.dayClosed && (isAdmin || ((user?.role as string | undefined) === "supervisor" && o.billToday));
  const [cancelPaid, setCancelPaid] = useState<any>(null);
  const dupBadge = (o: any) => o.possibleDuplicateOf ? <Badge variant="secondary" className="text-xs bg-orange-100 text-orange-900 w-fit" title={`Same table or customer and the same items within 10 minutes of order #${o.possibleDuplicateOf}`}>Possible duplicate of #{o.possibleDuplicateOf}</Badge> : null;
  const canSeeProfit = (user?.role as string | undefined) === "admin" || (user?.role as string | undefined) === "accountant";
  const { toast } = useToast();
  const [printOrder, setPrintOrder] = useState<any>(null);
  // A VAT bill can be reprinted only if it was one, or once VAT is on (VAT bills are stopped until registration)
  const [vatOn, setVatOn] = useState(false);
  useEffect(() => { fetch(`${import.meta.env.VITE_API_BASE ?? ""}/api/gl/vat-status`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } }).then(r => r.ok ? r.json() : null).then(d => setVatOn(!!d?.vatEnabled)).catch(() => {}); }, []);
  const [printBillType, setPrintBillType] = useState<"pan" | "vat">("pan");
  const [printReason, setPrintReason] = useState("");
  const [printSaving, setPrintSaving] = useState(false);
  const printRequestId = useRequestId(printOrder);
  const [showPrintLogTab, setShowPrintLogTab] = useState(false);
  const [showCorrectionsTab, setShowCorrectionsTab] = useState(false);
  const [correctionLogs, setCorrectionLogs] = useState<any[]>([]);

  const [recalcBusy, setRecalcBusy] = useState(false);
  const recalcCosts = async () => {
    if (!(await askConfirm({ title: "Recalculate missing costs?", body: "Orders that have no complete cost get a cost from TODAY'S ingredient prices, marked as estimates. Orders that already have a cost recorded at the time of sale are not touched.", confirm: "Recalculate costs" }))) return;
    setRecalcBusy(true);
    try {
      const API_BASE = import.meta.env.VITE_API_BASE ?? "";
      const r = await fetch(`${API_BASE}/api/profit/recalculate`, { method: "POST", headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { toast({ title: "Couldn't recalculate", description: d?.error, variant: "destructive" }); return; }
      toast({ title: `Updated ${d.updated} item${d.updated === 1 ? "" : "s"}`, description: d.stillIncomplete ? `${d.stillIncomplete} still have ingredients with no cost.` : undefined });
      refetchOrders();
    } catch { toast({ title: "Failed to recalculate", variant: "destructive" }); }
    finally { setRecalcBusy(false); }
  };

  const loadCorrectionLogs = async () => {
    try {
      const API_BASE = import.meta.env.VITE_API_BASE ?? "";
      const r = await fetch(`${API_BASE}/api/order-corrections`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      setCorrectionLogs(r.ok ? await r.json() : []);
    } catch { setCorrectionLogs([]); }
  };
  const [printLogs, setPrintLogs] = useState<any[]>([]);

  const [customersFailed, setCustomersFailed] = useState(false), [customersAgain, setCustomersAgain] = useState(0);
  useEffect(() => {
    const API_BASE = import.meta.env.VITE_API_BASE ?? "";
    setCustomersFailed(false);
    fetch(`${API_BASE}/api/loyalty/customers`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
    })
      .then(r => { if (r.status >= 500) throw r; return r.ok ? r.json() : []; })
      .then(setAllCustomers)
      .catch(() => setCustomersFailed(true)); // a network or server failure; a refusal stays an empty list
  }, [customersAgain]);

  const customerMatches = customerSearchText.length >= 2
    ? allCustomers.filter(c =>
        c.name.toLowerCase().includes(customerSearchText.toLowerCase()) ||
        (c.phone ?? "").includes(customerSearchText) ||
        c.email?.toLowerCase().includes(customerSearchText.toLowerCase())
      ).slice(0, 6)
    : [];

  // small-hardening-2: All history comes from the server in pages of 100 (Load more); the day view and the last 30 days load whole.
  // Fix round: in All history every filter and search runs on the server over the whole history (GET /orders with the same
  // filters, X-Total-Count for the number that match), and the exports fetch every matching bill. The page's own check below
  // still runs on the rows, so an older API that ignores the filters shows the right bills too
  const paged = allHistory && !dateFilter;
  const [billSearch, setBillSearch] = useState("");
  const [dayFrom, setDayFrom] = useState("");
  const [dayTo, setDayTo] = useState("");
  // the text boxes reach the server after a pause in typing, never on every key
  const [typed, setTyped] = useState({ table: "", bill: "" });
  useEffect(() => { const t = setTimeout(() => setTyped({ table: tableFilterText.trim(), bill: billSearch.trim() }), 250); return () => clearTimeout(t); }, [tableFilterText, billSearch]);
  const serverFilters = new URLSearchParams(Object.entries({
    status: statusFilter === "all" ? "" : statusFilter, payment: paymentFilter === "all" ? "" : paymentFilter,
    paymentStatus: paymentStatusFilter === "all" ? "" : paymentStatusFilter, categoryId: categoryFilter === "all" ? "" : categoryFilter,
    table: typed.table, staff: staffFilterValue, customerId: selectedCustomerId == null ? "" : String(selectedCustomerId), bill: typed.bill, dayFrom, dayTo,
  }).filter(([, v]) => v !== "")).toString();
  const fetchOrders = async (qs: string): Promise<{ rows: Order[]; total: number | null }> => {
    const r = await fetch(`${API_BASE}/api/orders?${qs}`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
    if (!r.ok) throw new Error("orders");
    const t = r.headers.get("X-Total-Count");
    return { rows: await r.json(), total: t == null ? null : Number(t) };
  };
  const pageQs = (offset: number) => [serverFilters, `limit=${ORDER_LOG_PAGE}&offset=${offset}`].filter(Boolean).join("&");
  const listQuery = useListOrders<Order[]>(dateFilter ? { date: dateFilter } : { from: since30 }, { query: { enabled: !paged } as any });
  const pageQuery = useQuery({ queryKey: ["order-log-all", serverFilters], queryFn: () => fetchOrders(pageQs(0)), enabled: paged });
  const firstPage = paged ? pageQuery.data?.rows : listQuery.data;
  const isLoading = paged ? pageQuery.isLoading : listQuery.isLoading;
  const refetchOrders = () => (paged ? pageQuery.refetch() : listQuery.refetch());
  const matchingTotal = paged ? pageQuery.data?.total ?? null : null;
  const [morePages, setMorePages] = useState<NonNullable<typeof firstPage>>([]);
  const [lastPageFull, setLastPageFull] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => { setMorePages([]); setLastPageFull(paged && (firstPage?.length ?? 0) === ORDER_LOG_PAGE); }, [firstPage, paged]);
  // a refresh brings page 1 again; newer bills can push an older one into a later page, so each bill is kept once
  const orders = !paged ? firstPage : firstPage && [...firstPage, ...morePages.filter(o => !firstPage.some(f => f.id === o.id))];
  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const next = (await fetchOrders(pageQs((firstPage?.length ?? 0) + morePages.length))).rows;
      setMorePages(m => [...m, ...next]);
      setLastPageFull(next.length === ORDER_LOG_PAGE);
    } catch { toast({ title: "Could not load more bills. Try again.", variant: "destructive" }); }
    finally { setLoadingMore(false); }
  };
  // what an export works on: the bills loaded, or in All history every bill matching the filters
  const ordersForExport = async () => {
    if (!paged) return orders ?? [];
    try { return applyFilters((await fetchOrders(serverFilters)).rows); }
    catch (e) { toast({ title: "Could not load the bills for the export. Try again.", variant: "destructive" }); throw e; }
  };
  // every name that entered a bill (All history); the day view and the last 30 days list the names in their own bills
  const { data: allStaff } = useQuery<string[]>({ queryKey: ["orders-staff"], enabled: paged, queryFn: async () => {
    const r = await fetch(`${API_BASE}/api/orders-staff`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
    return r.ok ? r.json() : [];
  } });

  

  useEffect(() => {
    if (paged && allStaff) { setStaffOptions(allStaff); return; }
    if (!orders) return;
    const names = Array.from(new Set(orders.map((o: any) => o.createdBy).filter(Boolean))) as string[];
    setStaffOptions(names.sort());
  }, [orders, paged, allStaff]);
  const { data: categories } = useListMenuCategories();
  const { data: menuItems } = useListMenuItems({});

  const itemCategoryMap = new Map<number, number>();
  menuItems?.forEach(item => { if (item.categoryId) itemCategoryMap.set(item.id, item.categoryId); });

  const applyFilters = (list: NonNullable<typeof orders>) => list.filter(order => {
    if (statusFilter !== "all" && order.orderStatus !== statusFilter) return false;
    if (paymentFilter === "credit_open") { if (!((order as any).creditOutstanding > 0)) return false; }
    else if (paymentFilter !== "all" && !orderHasMode(order as any, paymentFilter)) return false;
    if (paymentStatusFilter !== "all" && order.paymentStatus !== paymentStatusFilter) return false;
    if (categoryFilter !== "all") {
      const catId = parseInt(categoryFilter);
      if (!order.items?.some((item: any) => itemCategoryMap.get(item.menuItemId) === catId)) return false;
    }
    if (tableFilterText.trim()) {
      const q = tableFilterText.trim().toLowerCase();
      const matchesNumber = order.tableNumber ? String(order.tableNumber) === q : false;
      const matchesName = (order as any).tableName ? (order as any).tableName.toLowerCase() === q : false;
      const matchesPartial = order.tableNumber ? `table ${order.tableNumber}`.toLowerCase().includes(q) : false;
      if (!matchesNumber && !matchesName && !matchesPartial) return false;
    }
    if (staffFilterValue) {
      if ((order as any).createdBy !== staffFilterValue) return false;
    }
    if (selectedCustomerId !== null && (order as any).loyaltyCustomerId !== selectedCustomerId) return false;
    // the All history boxes (the server does the same; this keeps them right on an older API)
    if (paged && billSearch.trim()) {
      const q = billSearch.trim().toLowerCase(), n = /^#?\d{1,9}$/.test(q) ? Number(q.replace("#", "")) : null;
      const o = order as any;
      if (!(n === order.id || String(o.invoiceNumber ?? "").toLowerCase().includes(q) || String(o.taxInvoiceNo ?? "").toLowerCase().includes(q))) return false;
    }
    if (paged && (dayFrom || dayTo)) {
      const d = nepalDay((order as any).backdatedAt ?? order.createdAt);
      if ((dayFrom && d < dayFrom) || (dayTo && d > dayTo)) return false;
    }
    return true;
  });
  const filteredOrders = orders ? applyFilters(orders) : [];

  const exportCSV = async () => {
    const from = exportFrom ? new Date(exportFrom) : null;
    const to = exportTo ? new Date(exportTo) : null;
    if (to) to.setHours(23, 59, 59, 999);

    const ordersToExport = (await ordersForExport()).filter(o => {
      const orderDate = new Date((o as any).backdatedAt ?? o.createdAt);
      if (from && orderDate < from) return false;
      if (to && orderDate > to) return false;
      return true;
    });

    const headers = ["Order ID", "Date", "Table", "Staff", "Customer", "Status", "Payment", "Payment mode", "Credit outstanding", "Total", "Discount", "Item discounts", "Bill discount", "Credit notes", "Net after credit notes", "Note", ...(canSeeProfit ? ["Net Sales", "Ingredient Cost", "Operating Cost", "Overhead Share", "Total Cost", "Net Profit", "Costing"] : [])];
    const rows = ordersToExport.map(o => [
      o.id,
      new Date((o as any).backdatedAt ?? o.createdAt).toLocaleString("en-US", { timeZone: "Asia/Kathmandu" }),
      (o as any).accountBill ? `Account: ${(o as any).loyaltyCustomerName ?? ""}` : o.tableNumber ? ((o as any).tableName || `Table ${o.tableNumber}`) : "Takeaway",
      (o as any).createdBy ?? "",
      (o as any).loyaltyCustomerName ?? "",
      o.orderStatus,
      o.paymentStatus,
      (o as any).isNc ? "NC" : paymentSummary(o as any),
      (o as any).creditOutstanding ? Number((o as any).creditOutstanding).toFixed(2) : "",
      parseFloat(String(o.totalAmount)).toFixed(0),
      parseFloat(String((o as any).discountAmount ?? 0)).toFixed(0),
      discountSplit(o).item.toFixed(2),
      discountSplit(o).bill.toFixed(2),
      creditNotesOf(o).toFixed(2),
      isReissue(o) ? "0.00" : netAfterNotes(o).toFixed(2),
      moveNote(o),
    ]);
    const profitCols = (o: any) => { const p = orderProfit(o); return [p.revenue.toFixed(2), p.ingredient.toFixed(2), p.variable.toFixed(2), p.fixed.toFixed(2), p.cost.toFixed(2), p.complete ? p.profit.toFixed(2) : "", p.complete ? "Complete" : "Incomplete"]; };
    const csv = [headers, ...rows.map((r, idx) => canSeeProfit ? [...r, ...profitCols(ordersToExport[idx])] : r)].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const rangeLabel = exportFrom || exportTo ? `${exportFrom || "start"}_to_${exportTo || "now"}` : nepalToday();
    a.href = url; a.download = `order-log-${rangeLabel}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setExportDialogOpen(false);
  };

    const exportExcel = async () => {
    const XLSX = await loadXlsx();
    const from = exportFrom ? new Date(exportFrom) : null;
    const to = exportTo ? new Date(exportTo) : null;
    if (to) to.setHours(23, 59, 59, 999);
    const ordersToExport = (await ordersForExport()).filter(o => {
      const orderDate = new Date((o as any).backdatedAt ?? o.createdAt);
      if (from && orderDate < from) return false;
      if (to && orderDate > to) return false;
      return true;
    });
    const rows = ordersToExport.map(o => ({
      "Order ID": o.id,
      "Date": new Date((o as any).backdatedAt ?? o.createdAt).toLocaleString("en-US", { timeZone: "Asia/Kathmandu" }),
      "Table": (o as any).accountBill ? `Account: ${(o as any).loyaltyCustomerName ?? ""}` : o.tableNumber ? ((o as any).tableName || `Table ${o.tableNumber}`) : "Takeaway",
      "Staff": (o as any).createdBy ?? "",
      "Customer": (o as any).loyaltyCustomerName ?? "",
      "Status": o.orderStatus,
      "Payment": o.paymentStatus,
      "Payment mode": (o as any).isNc ? "NC" : paymentSummary(o as any),
      "Credit outstanding": (o as any).creditOutstanding ? Number((o as any).creditOutstanding) : "",
      "Total": parseFloat(String(o.totalAmount)).toFixed(0),
      "Discount": parseFloat(String((o as any).discountAmount ?? 0)).toFixed(0),
      "Item discounts": discountSplit(o).item,
      "Bill discount": discountSplit(o).bill,
      "Credit notes": creditNotesOf(o),
      "Net after credit notes": isReissue(o) ? 0 : netAfterNotes(o),
      "Note": moveNote(o),
    }));
    const rowsOut = canSeeProfit ? rows.map((r, idx) => {
      const p = orderProfit(ordersToExport[idx] as any);
      return { ...r, "Net Sales": Number(p.revenue.toFixed(2)), "Ingredient Cost": Number(p.ingredient.toFixed(2)), "Operating Cost": Number(p.variable.toFixed(2)), "Overhead Share": Number(p.fixed.toFixed(2)), "Total Cost": Number(p.cost.toFixed(2)), "Net Profit": p.complete ? Number(p.profit.toFixed(2)) : "", "Costing": p.complete ? "Complete" : "Incomplete" };
    }) : rows;
    const ws = XLSX.utils.json_to_sheet(rowsOut);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Orders");
    if (canSeeProfit) {
      const itemRows: any[] = [];
      for (const o of ordersToExport as any[]) {
        if (o.orderStatus === "cancelled") continue;
        for (const i of o.items ?? []) {
          const price = parseFloat(String(i.unitPrice ?? 0));
          const costed = i.unitCost != null && i.costComplete;
          const cost = costed ? parseFloat(String(i.unitCost)) : null;
          const opCost = i.opCost ? i.opCost.variable + i.opCost.fixed : null;
          itemRows.push({
            "Order ID": o.id,
            "Date": new Date(o.backdatedAt ?? o.createdAt).toLocaleString("en-US", { timeZone: "Asia/Kathmandu" }),
            "Item": i.menuItemName,
            "Qty": i.quantity,
            "Selling Price": price,
            "Ingredient Cost": cost ?? "",
            "Operating + Overhead / Item": opCost != null ? Number(opCost.toFixed(2)) : "",
            "Net Profit / Item": cost != null && opCost != null ? Number((price - cost - opCost).toFixed(2)) : "",
            "Total Net Profit": cost != null && opCost != null ? Number(((price - cost - opCost) * i.quantity).toFixed(2)) : "",
            "Cost Source": costed ? (i.costEstimated ? "Estimated" : "At time of sale") : "Incomplete",
          });
        }
      }
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itemRows), "Items & Profit");
    }
    const rangeLabel = exportFrom || exportTo ? `${exportFrom || "start"}_to_${exportTo || "now"}` : nepalToday();
    XLSX.writeFile(wb, `order-log-${rangeLabel}.xlsx`);
    setExportDialogOpen(false);
  };

  const exportPDF = async () => {
    const { jsPDF, autoTable } = await loadPdf();
    const from = exportFrom ? new Date(exportFrom) : null;
    const to = exportTo ? new Date(exportTo) : null;
    if (to) to.setHours(23, 59, 59, 999);
    const ordersToExport = (await ordersForExport()).filter(o => {
      const orderDate = new Date((o as any).backdatedAt ?? o.createdAt);
      if (from && orderDate < from) return false;
      if (to && orderDate > to) return false;
      return true;
    });
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text("LHC Cafe — Order Log", 14, 15);
    autoTable(doc, {
      startY: 22,
      head: [["ID", "Date", "Table", "Staff", "Customer", "Status", "Payment", "Total", "Discount", "Credit notes"]],
      body: ordersToExport.map(o => [
        o.id,
        nepalDay((o as any).backdatedAt ?? o.createdAt),
        (o as any).accountBill ? `Account: ${(o as any).loyaltyCustomerName ?? ""}` : o.tableNumber ? ((o as any).tableName || `Table ${o.tableNumber}`) : "Takeaway",
        (o as any).createdBy ?? "",
        (o as any).loyaltyCustomerName ?? "",
        o.orderStatus,
        o.paymentStatus,
        `Rs.${parseFloat(String(o.totalAmount)).toFixed(0)}`,
        `Rs.${parseFloat(String((o as any).discountAmount ?? 0)).toFixed(0)}`,
        isReissue(o) ? `re-issue of ${(o as any).reissueOf}` : creditNotesOf(o) > 0 ? `-Rs.${creditNotesOf(o).toFixed(0)}` : "",
      ]),
      styles: { fontSize: 8 },
    });
    const rangeLabel = exportFrom || exportTo ? `${exportFrom || "start"}_to_${exportTo || "now"}` : nepalToday();
    if (canSeeProfit) {
      const y = ((doc as any).lastAutoTable?.finalY ?? 22) + 10;
      doc.setFontSize(12);
      doc.text("Profit summary (admin)", 14, y);
      autoTable(doc, {
        startY: y + 4,
        head: [["Order", "Net sales", "Ingredients", "Operating + overhead", "Net profit", "Costing"]],
        body: ordersToExport.filter(o => o.orderStatus !== "cancelled").map(o => {
          const p = orderProfit(o as any);
          return [o.id, p.revenue.toFixed(2), p.ingredient.toFixed(2), (p.variable + p.fixed).toFixed(2), p.complete ? p.profit.toFixed(2) : "-", p.complete ? "Complete" : "Incomplete"];
        }),
        styles: { fontSize: 8 },
      });
    }
    doc.save(`order-log-${rangeLabel}.pdf`);
    setExportDialogOpen(false);
  };

    const handleConfirmPrint = async () => {
    if (!printOrder || !printReason.trim()) return;
    setPrintSaving(true);
    try {
      const API_BASE = import.meta.env.VITE_API_BASE ?? "";
      const r = await fetch(`${API_BASE}/api/orders/${printOrder.id}/print-log`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({ billType: printBillType, reason: printReason, requestId: printRequestId }),
      });
      const logged = await r.json().catch(() => ({}));
      if (!r.ok) { toast({ title: "Could not reprint", description: logged?.error, variant: "destructive" }); return; }
      printCafeReprint(printOrder, logged.copyNo, printBillType);

      toast({ title: "Bill printed and logged" });
      setPrintOrder(null); setPrintReason("");
    } catch { toast({ title: "Failed to print/log", variant: "destructive" }); }
    finally { setPrintSaving(false); }
  };

  const loadPrintLogs = async () => {
    try {
      const API_BASE = import.meta.env.VITE_API_BASE ?? "";
      const r = await fetch(`${API_BASE}/api/bill-print-logs`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      setPrintLogs(r.ok ? await r.json() : []);
    } catch { setPrintLogs([]); }
  };

  // Paid sales less credit notes; a re-issued invoice (Wrong customer) is not a second sale
  const countedOrders = filteredOrders.filter(o => o.paymentStatus === 'paid' && !(o as any).isNc && !isReissue(o));
  const grossSales = countedOrders.reduce((sum, o) => sum + parseFloat(String(o.totalAmount)), 0);
  const totalCreditNotes = countedOrders.reduce((sum, o) => sum + creditNotesOf(o), 0);
  const totalSales = grossSales - totalCreditNotes;
  const paidCount = filteredOrders.filter(o => o.paymentStatus === 'paid' && !isReissue(o)).length;

  const categorySales = new Map<number, { name: string; qty: number; revenue: number }>();
  if (categoryFilter === "all") {
    filteredOrders.forEach(order => {
      if (order.paymentStatus !== 'paid' || (order as any).isNc || isReissue(order)) return;
      order.items?.forEach((item: any) => {
        const catId = itemCategoryMap.get(item.menuItemId);
        if (!catId) return;
        const cat = categories?.find(c => c.id === catId);
        if (!cat) return;
        const existing = categorySales.get(catId) ?? { name: cat.name, qty: 0, revenue: 0 };
        existing.qty += item.quantity;
        existing.revenue += parseFloat(String(item.subtotal));
        categorySales.set(catId, existing);
      });
    });
  }

  const toggleExpand = (id: number) => {
    setExpandedOrders(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const statusColors: Record<string, string> = {
    pending: "bg-yellow-100 text-yellow-800",
    preparing: "bg-blue-100 text-blue-800",
    ready: "bg-green-100 text-green-800",
    completed: "bg-gray-100 text-gray-700",
    cancelled: "bg-red-100 text-red-700",
  };

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl md:text-3xl font-serif font-bold">Order Log</h1>
        <div className="flex items-center gap-3 flex-wrap">
          {acc.can("order_log", "profit_recalc") && <Button variant="outline" size="sm" onClick={recalcCosts} disabled={recalcBusy}>{recalcBusy ? "Working…" : "Recalculate costs"}</Button>}
          <Button variant="outline" size="sm" onClick={() => setExportDialogOpen(true)} className="gap-2"><Download className="w-4 h-4" /> Export CSV</Button>
          {isAdmin && (
            <Button variant="outline" size="sm" onClick={() => { setShowPrintLogTab(v => !v); if (!showPrintLogTab) loadPrintLogs(); }}>
              {showPrintLogTab ? "Hide" : "View"} Print Log
            </Button>
          )}
          {isAdmin && (
            <Button variant="outline" size="sm" onClick={() => { setShowCorrectionsTab(v => !v); if (!showCorrectionsTab) loadCorrectionLogs(); }}>
              {showCorrectionsTab ? "Hide" : "View"} Corrections Log
            </Button>
          )}
          <div className="flex items-center gap-2 text-sm">
          <span className={`text-xs ${!useNepaliDate ? "text-foreground font-medium" : "text-muted-foreground"}`}>AD</span>
          <button
            type="button" role="switch" aria-checked={useNepaliDate} aria-label="Show dates in BS (Nepali calendar)" title="Show dates in AD or BS"
            onClick={() => setUseNepaliDate(n => !n)}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${useNepaliDate ? "bg-primary" : "bg-muted"}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${useNepaliDate ? "translate-x-4" : "translate-x-1"}`} />
          </button>
          <span className={`text-xs ${useNepaliDate ? "text-foreground font-medium" : "text-muted-foreground"}`}>BS</span>
          </div>
        </div>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="bg-primary text-primary-foreground border-none">
          <CardContent className="p-4">
            <p className="text-xs opacity-80">Paid Sales{totalCreditNotes > 0 ? " (after credit notes)" : ""}</p>
            <p className="text-xl font-bold mt-1">Rs. {totalSales.toFixed(0)}</p>
            {totalCreditNotes > 0 && <p className="text-[11px] opacity-80">Rs. {grossSales.toFixed(0)} less Rs. {totalCreditNotes.toFixed(0)} credit notes</p>}
          </CardContent>
        </Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Filtered Orders</p><p className="text-xl font-bold mt-1">{paged && matchingTotal != null ? matchingTotal : filteredOrders.length}</p>{paged && matchingTotal != null && <p className="text-xs text-muted-foreground">{filteredOrders.length} loaded; the sales figures are for the loaded bills</p>}</CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Paid Orders</p><p className="text-xl font-bold mt-1">{paidCount}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Avg. Order</p><p className="text-xl font-bold mt-1">Rs. {paidCount > 0 ? (totalSales / paidCount).toFixed(0) : 0}</p></CardContent></Card>
      </div>

      {canSeeProfit && (() => {
        let revenue = 0, cost = 0, nUncosted = 0;
        for (const o of filteredOrders as any[]) {
          if (o.paymentStatus !== "paid" || isReissue(o)) continue;
          const p = orderProfit(o);
          if (p.complete) { revenue += p.revenue; cost += p.cost; } else nUncosted++;
        }
        const profit = revenue - cost;
        return (
          <Card className="border-dashed">
            <CardContent className="p-3 flex flex-wrap items-center gap-x-8 gap-y-1 text-sm">
              <span className="text-sm font-semibold text-muted-foreground uppercase">Net profit (paid, fully costed)</span>
              <span>Sales <strong>Rs. {revenue.toFixed(0)}</strong></span>
              <span>Total cost <strong>Rs. {cost.toFixed(0)}</strong></span>
              <span>Profit <strong className={profit >= 0 ? "text-green-700" : "text-red-600"}>Rs. {profit.toFixed(0)}</strong>{revenue > 0 && <span className="text-xs text-muted-foreground"> ({((profit / revenue) * 100).toFixed(0)}%)</span>}</span>
              {nUncosted > 0 && <span className="text-xs text-amber-700">{nUncosted} paid order{nUncosted === 1 ? "" : "s"} not fully costed, left out</span>}
            </CardContent>
          </Card>
        );
      })()}

      {/* Category breakdown */}
      {categoryFilter === "all" && categorySales.size > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {Array.from(categorySales.values()).sort((a, b) => b.revenue - a.revenue).map(cat => (
            <Card key={cat.name} className="border-dashed">
              <CardContent className="p-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase truncate">{cat.name}</p>
                <p className="text-base font-bold mt-1">Rs. {cat.revenue.toFixed(0)}</p>
                <p className="text-xs text-muted-foreground">{cat.qty} items sold</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="grid grid-cols-2 md:grid-cols-8 gap-3 p-3 bg-muted/20 rounded-lg border">
        <div className="space-y-1">
          <Label className="text-xs font-semibold text-muted-foreground uppercase">Table (# or name)</Label>
          <div className="flex gap-1">
            <Input
              placeholder="e.g. 3 or ABC"
              value={tableFilterText}
              onChange={e => setTableFilterText(e.target.value)}
              className="text-sm h-9"
            />
            {tableFilterText && <Button variant="ghost" size="sm" onClick={() => setTableFilterText("")} className="h-9 px-2">✕</Button>}
          </div>
        </div>
        <div className="space-y-1">
          <Label className="text-xs font-semibold text-muted-foreground uppercase">Staff</Label>
          <Select value={staffFilterValue || "all"} onValueChange={v => setStaffFilterValue(v === "all" ? "" : v)}>
            <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Staff</SelectItem>
              {staffOptions.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1 col-span-2 md:col-span-1 relative">
          <Label className="text-xs font-semibold text-muted-foreground uppercase">Loyalty Customer</Label>
          <div className="flex gap-1">
            <Input
              placeholder="Search name, phone, or email…"
              value={customerSearchText}
              onChange={e => { setCustomerSearchText(e.target.value); setSelectedCustomerId(null); setCustomerDropdownOpen(true); }}
              onFocus={() => setCustomerDropdownOpen(true)}
              onBlur={() => setTimeout(() => setCustomerDropdownOpen(false), 150)}
              className="text-sm h-9"
            />
            {(customerSearchText || selectedCustomerId) && (
              <Button variant="ghost" size="sm" onClick={() => { setCustomerSearchText(""); setSelectedCustomerId(null); }} className="h-9 px-2">✕</Button>
            )}
          </div>
          {customersFailed && <LoadError className="mt-1 p-2" text="Could not load the customers. Try again." onRetry={() => setCustomersAgain(n => n + 1)} />}
          {selectedCustomerId && (
            <p className="text-xs text-primary-text mt-1">Filtering: {allCustomers.find(c => c.id === selectedCustomerId)?.name}</p>
          )}
          {customerDropdownOpen && customerMatches.length > 0 && !selectedCustomerId && (
            <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-popover border rounded-md shadow-md max-h-48 overflow-y-auto">
              {customerMatches.map(c => (
                <button
                  key={c.id}
                  type="button"
                  className="w-full text-left px-3 py-2 text-sm hover:bg-muted flex flex-col"
                  onMouseDown={() => { setCustomerSearchText(c.name); setSelectedCustomerId(c.id); setCustomerDropdownOpen(false); }}
                >
                  <span className="font-medium">{c.name}</span>
                  <span className="text-xs text-muted-foreground">{c.phone}{c.email ? ` · ${c.email}` : ""}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-1">
          <Label className="text-xs font-semibold text-muted-foreground uppercase">Date</Label>
          <div className="flex gap-1 flex-col">
              <div className="flex gap-1">
                <Input type="date" value={dateFilter} onChange={e => setDateFilter(e.target.value)} className="text-sm h-9" />
                {dateFilter && <Button variant="ghost" size="sm" onClick={() => setDateFilter("")} className="h-9 px-2">✕</Button>}
              </div>
              {dateFilter && useNepaliDate && (
                <p className="text-xs text-muted-foreground">BS: {toNepaliDate(dateFilter)}</p>
              )}
              {!dateFilter && (
                <p className="text-sm text-muted-foreground">
                  {allHistory ? (isLoading ? "Showing all history: counting the matching bills..." : `Showing all history: ${matchingTotal ?? orders?.length ?? 0} matching bills, ${orders?.length ?? 0} loaded${lastPageFull ? " (Load more at the end of the list)" : ""}.`) : "Showing the last 30 days."}{" "}
                  <button type="button" className="underline" onClick={() => setAllHistory(v => !v)}>{allHistory ? "Last 30 days only" : "Show all history"}</button>
                </p>
              )}
            </div>
        </div>
        <div className="space-y-1">
          <Label className="text-xs font-semibold text-muted-foreground uppercase">Category</Label>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Categories</SelectItem>
              {categories?.map(cat => <SelectItem key={cat.id} value={cat.id.toString()}>{cat.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs font-semibold text-muted-foreground uppercase">Status</Label>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              {["completed","cancelled","pending","preparing","ready"].map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs font-semibold text-muted-foreground uppercase">Payment</Label>
          <Select value={paymentFilter} onValueChange={setPaymentFilter}>
            <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Methods</SelectItem>
              <SelectItem value="cash">Cash</SelectItem>
              <SelectItem value="nabil_qr">QR Payment</SelectItem>
              <SelectItem value="card">Card (any)</SelectItem>
              <SelectItem value="card_nabil">Card - LHC Nabil POS</SelectItem>
              <SelectItem value="card_hbl">Card - LHC HBL POS</SelectItem>
              <SelectItem value="card_sulimha_nabil">Card - Sulimha Nabil POS</SelectItem>
              <SelectItem value="card_sulimha_hbl">Card - Sulimha HBL POS</SelectItem>
              <SelectItem value="card_legacy">Card (older, machine not recorded)</SelectItem>
              <SelectItem value="credit">Credit</SelectItem>
              <SelectItem value="credit_open">Credit, still owed</SelectItem>
              <SelectItem value="split">Split payments</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs font-semibold text-muted-foreground uppercase">Paid?</Label>
          <Select value={paymentStatusFilter} onValueChange={setPaymentStatusFilter}>
            <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="paid">Paid</SelectItem>
              <SelectItem value="pending">Unpaid</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {paged && (
        // small-hardening-2 (fix round): searched on the server over the whole history, with the filters above
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-3 bg-muted/20 rounded-lg border">
          <div className="space-y-1 col-span-2 md:col-span-2">
            <Label htmlFor="ol-bill" className="text-xs font-semibold text-muted-foreground uppercase">Bill number</Label>
            <Input id="ol-bill" placeholder="Order # or invoice number, e.g. 1234 or 2082/83-00012" value={billSearch} onChange={e => setBillSearch(e.target.value)} className="text-sm h-9" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ol-from" className="text-xs font-semibold text-muted-foreground uppercase">From day</Label>
            <Input id="ol-from" type="date" value={dayFrom} onChange={e => setDayFrom(e.target.value)} className="text-sm h-9" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ol-to" className="text-xs font-semibold text-muted-foreground uppercase">To day</Label>
            <Input id="ol-to" type="date" value={dayTo} onChange={e => setDayTo(e.target.value)} className="text-sm h-9" />
          </div>
        </div>
      )}

      {showPrintLogTab && isAdmin && (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm text-left">
              <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Bill Type</th>
                  <th className="px-4 py-3">Copy</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3">Printed By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {printLogs.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No bills reprinted yet.</td></tr>
                ) : printLogs.map((log: any) => (
                  <tr key={log.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 text-xs text-muted-foreground">{format(nepalWall(log.createdAt), 'MMM d, h:mm a')}</td>
                    <td className="px-4 py-3">#{log.orderId} · Rs. {parseFloat(log.orderTotal ?? "0").toFixed(0)}</td>
                    <td className="px-4 py-3 uppercase text-xs">{log.billType}</td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">{log.copyNo ? `Copy of Original (${log.copyNo})` : "—"}</td>
                    <td className="px-4 py-3 text-muted-foreground">{log.reason}</td>
                    <td className="px-4 py-3 text-muted-foreground">{log.printedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

            {showCorrectionsTab && isAdmin && (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm text-left">
              <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Order / Invoice</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {correctionLogs.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No corrections recorded yet.</td></tr>
                ) : correctionLogs.map((c: any) => (
                  <tr key={c.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 text-xs text-muted-foreground">{format(nepalWall(c.createdAt), 'MMM d, h:mm a')}</td>
                    <td className="px-4 py-3">#{c.originalOrderId}{c.invoiceNumber ? ` · ${c.invoiceNumber}` : ""}</td>
                    <td className="px-4 py-3 uppercase text-xs">{c.correctionType}</td>
                    <td className={`px-4 py-3 font-medium ${c.correctionType === "credit" ? "text-red-600" : "text-green-600"}`}>
                      {c.correctionType === "credit" ? "− " : "+ "}Rs. {parseFloat(c.amount).toFixed(0)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{c.reason}</td>
                    <td className="px-4 py-3 text-muted-foreground">{c.createdBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Mobile: cards. Desktop: table */}
      <div className="md:hidden space-y-3">
        {isLoading ? (
          <p className="text-center text-muted-foreground py-8">Loading...</p>
        ) : filteredOrders.length === 0 ? (
          <p className="text-center text-muted-foreground py-8">No orders found.</p>
        ) : filteredOrders.map(order => (
          <Card key={order.id} className="overflow-hidden">
            <div className="p-4 cursor-pointer" onClick={() => toggleExpand(order.id)}>
              <div className="flex justify-between items-start">
                <div>
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className="font-bold text-sm">#{order.id}</span>
                    <Badge variant="secondary" className={`text-xs ${statusColors[order.orderStatus]}`}>{order.orderStatus}</Badge>
                    {(order as any).isNc ? (
                      <Badge variant="secondary" className="text-xs bg-purple-100 text-purple-800">NC</Badge>
                    ) : (
                      <Badge variant="secondary" className={`text-xs ${order.paymentStatus === 'paid' ? 'bg-green-100 text-green-800' : order.paymentStatus === 'cancelled' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>
                        {order.paymentStatus}
                      </Badge>
                    )}
                    {(order as any).stayText && <Badge variant="secondary" className="text-xs bg-sky-50 text-sky-800">{(order as any).stayText}</Badge>}
                    {creditNotesOf(order) > 0 && <Badge variant="secondary" className="text-xs bg-red-50 text-red-700">Credit notes −{rs(creditNotesOf(order))}</Badge>}
                    {(order as any).movedTo && <Badge variant="secondary" className="text-xs">Moved to invoice {(order as any).movedTo}</Badge>}
                    {isReissue(order) && <Badge variant="secondary" className="text-xs">Re-issue of {(order as any).reissueOf}: not counted again</Badge>}
                    {dupBadge(order)}
                    {(order as any).creditOutstanding > 0 && order.paymentStatus === "paid" && (
                      <Badge variant="secondary" className="text-xs bg-amber-100 text-amber-900">Owes {rs((order as any).creditOutstanding)}</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {useNepaliDate
                      ? toNepaliDateTime((order as any).backdatedAt ?? order.createdAt)
                      : format(nepalWall((order as any).backdatedAt ?? order.createdAt), 'MMM d, h:mm a')}
                    {(order as any).backdatedAt && <span className="ml-1.5 text-amber-700 dark:text-amber-600 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded text-xs">backdated</span>}
                  </p>
                  <p className="text-sm mt-1">
                    {(order as any).accountBill ? `Account: ${(order as any).loyaltyCustomerName ?? "customer"}` : order.tableNumber ? ((order as any).tableName || `Table ${order.tableNumber}`) : 'Takeaway'}
                    {order.loyaltyCustomerName && <span className="text-muted-foreground ml-2 text-xs">{order.loyaltyCustomerName}</span>}
                  </p>
                  {(order as any).createdBy && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                      <User className="w-3 h-3" /> {(order as any).createdBy}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-primary-text">Rs. {parseFloat(String(order.totalAmount)).toFixed(0)}</span>
                  {expandedOrders.has(order.id) ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </div>
              </div>
            </div>
            {expandedOrders.has(order.id) && (
              <div className="px-4 pb-4 border-t bg-muted/10 space-y-1 pt-3">
                {canCancel(order) && <div className="pb-2"><Button size="sm" variant="outline" className="h-8 text-xs text-destructive" onClick={() => setCancelPaid(order)}>Cancel bill</Button></div>}
                {order.paymentStatus === "paid" && (order as any).creditAmount > 0 && !(order as any).movedTo && (order as any).creditOutstanding > 0 && (
                  <div className="pb-2"><InvoiceFixButtons compact invoice={{ orderId: order.id, invoiceNumber: (order as any).invoiceNumber, day: nepalDay((order as any).paidAt ?? order.createdAt), outstanding: (order as any).creditOutstanding, roomStayId: (order as any).stay?.stayId ?? null }} onDone={() => refetchOrders()} /></div>
                )}
                {order.items?.map((item: any) => (
                    <div key={item.id} className="text-sm text-muted-foreground">
                      <div className="flex justify-between">
                        <span>{item.quantity}× {item.menuItemName}</span>
                        <span>Rs. {parseFloat(String(item.subtotal)).toFixed(0)}</span>
                      </div>
                      {item.notes && <p className="text-xs text-amber-700 dark:text-amber-600 italic ml-4 mt-0.5">↳ {item.notes}</p>}
                    </div>
                  ))}
                {(order as any).accountBill && <p className="text-sm text-green-700 mt-1">Monthly account bill{(order as any).loyaltyCustomerName ? ` for ${(order as any).loyaltyCustomerName}` : ""}: all their orders were added as KOTs.</p>}
                {canSeeProfit && <ProfitBreakdown order={order} />}
                {(order as any).kotCancellations?.length > 0 && (
                  <div className="space-y-0.5 mt-1">
                    {(order as any).kotCancellations.map((c: any) => (
                      <p key={c.id} className="text-xs text-red-600">{c.kind === "item" ? `Removed from KOT #${c.kotNumber}` : `KOT #${c.kotNumber} cancelled`} by {c.cancelledBy} ({format(nepalWall(c.cancelledAt), 'MMM d, h:mm a')}): {c.itemsText} — Rs. {parseFloat(c.amount).toFixed(0)}{c.kind === "item" ? (c.wasMade ? " (made: waste)" : " (not made: stock back)") : ""}{c.reason ? ` — ${c.reason}` : ""}</p>
                    ))}
                  </div>
                )}
                {order.notes && <p className="text-xs mt-2 text-amber-700 italic">Note: {order.notes}</p>}
                {(order as any).loyaltyCustomerName && (
                  <div className="text-xs text-muted-foreground mt-1 space-y-0.5">
                    <p className="font-medium">{(order as any).loyaltyCustomerName}</p>
                    {(order as any).loyaltyCustomerPhone && <p>{(order as any).loyaltyCustomerPhone}</p>}
                    {(order as any).loyaltyCustomerEmail && <p>{(order as any).loyaltyCustomerEmail}</p>}
                  </div>
                )}
                <DiscountLines order={order} />
                {(order as any).corrections?.length > 0 && (
                  <div className="space-y-1 mt-1">
                    {(order as any).corrections.map((c: any) => (
                      <p key={c.id} className={`text-xs ${c.correctionType === "credit" ? "text-red-600" : "text-green-600"}`}>
                        {c.correctionType === "credit" ? "− " : "+ "}Rs. {parseFloat(c.amount).toFixed(0)} — {c.reason} ({c.createdBy})
                      </p>
                    ))}
                  </div>
                )}
                <PaymentMethodLines order={order} onDone={() => refetchOrders()} />
                {(order as any).creditAmount > 0 && order.paymentStatus === "paid" && (
                  <p className={`text-xs font-medium ${(order as any).creditOutstanding > 0 ? "text-amber-700" : "text-green-700"}`}>
                    Credit invoice{(order as any).invoiceNumber ? ` ${(order as any).invoiceNumber}` : ""}: {rs((order as any).creditAmount)} on credit
                    {(order as any).creditOutstanding > 0 ? `, ${rs((order as any).creditOutstanding)} still owed` : ", fully received"}
                  </p>
                )}
              </div>
            )}
          </Card>
        ))}
      </div>

      {/* Desktop table */}
      <Card className="hidden md:block">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
                <tr>
                  <th className="px-4 py-3 w-8"></th>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Date/Time</th>
                  <th className="px-4 py-3">Table / Staff</th>
                  <th className="px-4 py-3">Loyalty Customer</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Payment</th>
                  <th className="px-4 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {isLoading ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">Loading...</td></tr>
                ) : filteredOrders.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">No orders found.</td></tr>
                ) : filteredOrders.map(order => (
                  <Fragment key={order.id}>
                    <tr className="hover:bg-muted/20 cursor-pointer" onClick={() => toggleExpand(order.id)}>
                      <td className="px-4 py-3">
                        {expandedOrders.has(order.id) ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                      </td>
                      <td className="px-4 py-3 font-medium">#{order.id}</td>
                      <td className="px-4 py-3 text-xs">
                        <span className="text-muted-foreground">
                          {useNepaliDate
                            ? toNepaliDateTime((order as any).backdatedAt ?? order.createdAt)
                            : format(nepalWall((order as any).backdatedAt ?? order.createdAt), 'MMM d, h:mm a')}
                        </span>
                        {(order as any).backdatedAt && <span className="ml-1.5 text-amber-700 dark:text-amber-600 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded text-xs">backdated</span>}
                      </td>
                      <td className="px-4 py-3">
                        <span className="block font-medium">
                          {(order as any).accountBill ? `Account: ${(order as any).loyaltyCustomerName ?? "customer"}` : order.tableNumber ? ((order as any).tableName || `Table ${order.tableNumber}`) : 'Takeaway'}
                        </span>
                        {(order as any).createdBy && (
                          <span className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
                            <User className="w-3 h-3" /> {(order as any).createdBy}
                          </span>
                        )}
                        {!(order as any).createdBy && !order.tableNumber && (
                          <span className="text-xs text-muted-foreground">QR / Walk-in</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {(order as any).loyaltyCustomerName ? (
                          <div className="space-y-0.5">
                            <span className="block text-sm font-medium">{(order as any).loyaltyCustomerName}</span>
                            {(order as any).loyaltyCustomerPhone && <span className="block text-xs text-muted-foreground">{(order as any).loyaltyCustomerPhone}</span>}
                            {(order as any).loyaltyCustomerEmail && <span className="block text-xs text-muted-foreground">{(order as any).loyaltyCustomerEmail}</span>}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="secondary" className={statusColors[order.orderStatus]}>{order.orderStatus}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        {(order as any).isNc ? (
                          <div className="flex flex-col gap-0.5">
                            <Badge variant="secondary" className="text-xs bg-purple-100 text-purple-800 w-fit">NC</Badge>
                            <span className="text-xs text-muted-foreground">{(order as any).ncPersonName}</span>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-0.5">
                            <span className="text-xs">{paymentSummary(order as any)}</span>
                            <Badge variant="secondary" className={`text-xs w-fit ${order.paymentStatus === 'paid' ? 'bg-green-100 text-green-800' : order.paymentStatus === 'cancelled' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>
                              {order.paymentStatus}
                            </Badge>
                            {dupBadge(order)}
                            {(order as any).creditAmount > 0 && order.paymentStatus === "paid" && (
                              <span className={`text-xs font-medium ${(order as any).creditOutstanding > 0 ? "text-amber-700" : "text-green-700"}`}>
                                {(order as any).creditOutstanding > 0 ? `Owes ${rs((order as any).creditOutstanding)}` : "Credit received"}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-bold text-right text-primary-text">
                        <div className="flex items-center justify-end gap-2">
                          Rs. {parseFloat(String(order.totalAmount)).toFixed(0)}
                          {canCancel(order) && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={(e) => { e.stopPropagation(); setCancelPaid(order); }}>Cancel bill</Button>}
                          {/* an unpaid bill has nothing to reprint; before reprint-approval the admin saw the button and was refused */}
                          {order.paymentStatus === "paid" && <ReprintButton type="cafe_bill" id={order.id} what={`bill ${(order as any).invoiceNumber ?? `#${order.id}`}`} printed={1} className="inline-flex min-h-10 items-center rounded-md px-2 text-xs font-medium text-foreground hover:bg-muted"
                            onDirect={() => { setPrintOrder(order); setPrintBillType((order as any).isNc ? "nc" as any : "pan"); setPrintReason(""); }} />}
                        </div>
                      </td>
                    </tr>
                    {expandedOrders.has(order.id) && (
                      <tr key={`${order.id}-items`} className="bg-muted/10">
                        <td colSpan={7} className="px-8 py-3">
                          <div className="space-y-1">
                            {order.items?.map((item: any) => (
                              <div key={item.id} className="text-sm text-muted-foreground">
                                <div className="flex justify-between">
                                  <span>{item.quantity}× {item.menuItemName}</span>
                                  <span>Rs. {parseFloat(String(item.subtotal)).toFixed(0)}</span>
                                </div>
                                {item.netAmount != null && Number(item.netAmount) < Number(item.subtotal) && <p className="text-xs ml-4">Discount −Rs. {(Number(item.subtotal) - Number(item.netAmount)).toFixed(2)} (item −Rs. {Number(item.itemDiscount ?? 0).toFixed(2)}, bill share −Rs. {Number(item.billDiscountShare ?? 0).toFixed(2)}) · net Rs. {Number(item.netAmount).toFixed(2)}</p>}
                                {item.notes && <p className="text-xs text-amber-700 dark:text-amber-600 italic ml-4 mt-0.5">↳ {item.notes}</p>}
                              </div>
                            ))}
                            {(order as any).accountBill && <p className="text-sm text-green-700 mt-1">Monthly account bill{(order as any).loyaltyCustomerName ? ` for ${(order as any).loyaltyCustomerName}` : ""}: all their orders were added as KOTs.</p>}
                            {canSeeProfit && <ProfitBreakdown order={order} />}
                            {(order as any).kotCancellations?.length > 0 && (
                              <div className="space-y-0.5 mt-1">
                                {(order as any).kotCancellations.map((c: any) => (
                                  <p key={c.id} className="text-xs text-red-600">{c.kind === "item" ? `Removed from KOT #${c.kotNumber}` : `KOT #${c.kotNumber} cancelled`} by {c.cancelledBy} ({format(nepalWall(c.cancelledAt), 'MMM d, h:mm a')}): {c.itemsText} — Rs. {parseFloat(c.amount).toFixed(0)}{c.kind === "item" ? (c.wasMade ? " (made: waste)" : " (not made: stock back)") : ""}{c.reason ? ` — ${c.reason}` : ""}</p>
                                ))}
                              </div>
                            )}
                            {order.notes && <p className="text-xs mt-1 text-amber-700 italic">Note: {order.notes}</p>}
                            <DiscountLines order={order} />
                            {(order as any).corrections?.length > 0 && (
                              <div className="space-y-1 mt-1">
                                {(order as any).corrections.map((c: any) => (
                                  <p key={c.id} className={`text-xs ${c.correctionType === "credit" ? "text-red-600" : "text-green-600"}`}>
                                    {c.correctionType === "credit" ? "− " : "+ "}Rs. {parseFloat(c.amount).toFixed(0)} — {c.reason} ({c.createdBy}, {format(nepalWall(c.createdAt), 'MMM d, h:mm a')})
                                  </p>
                                ))}
                              </div>
                            )}
                            <PaymentMethodLines order={order} onDone={() => refetchOrders()} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      {paged && lastPageFull && (
        <div className="flex justify-center">
          <Button variant="outline" className="min-h-10" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading..." : `Load more (next ${ORDER_LOG_PAGE} bills)`}</Button>
        </div>
      )}

      <Dialog open={exportDialogOpen} onOpenChange={setExportDialogOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Export Order Log</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-1">
              <Label className="text-xs font-semibold text-muted-foreground uppercase">From Date</Label>
              <Input type="date" value={exportFrom} onChange={e => setExportFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold text-muted-foreground uppercase">To Date</Label>
              <Input type="date" value={exportTo} onChange={e => setExportTo(e.target.value)} />
            </div>
            <p className="text-sm text-muted-foreground">Leave both blank to export everything.</p>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setExportDialogOpen(false)}>Cancel</Button>
            <Button variant="outline" onClick={exportCSV}>CSV</Button>
            <Button variant="outline" onClick={exportExcel}>Excel</Button>
            <Button onClick={exportPDF}>PDF</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
            <Dialog open={!!printOrder} onOpenChange={o => !o && setPrintOrder(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Print Bill — Order #{printOrder?.id}</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            {(printOrder as any)?.isNc ? (
              <div className="text-xs bg-purple-50 text-purple-800 border border-purple-200 rounded-md p-2">
                This is a Not Chargeable bill, issued to <strong>{(printOrder as any)?.ncPersonName}</strong>.
              </div>
            ) : (
              <div className="flex gap-2">
                <Button variant={printBillType === "pan" ? "default" : "outline"} size="sm" onClick={() => setPrintBillType("pan")} className="flex-1">PAN Bill</Button>
                <Button variant={printBillType === "vat" ? "default" : "outline"} size="sm" disabled={!vatOn && !(parseFloat(String((printOrder as any)?.vatAmount ?? 0)) > 0)} onClick={() => setPrintBillType("vat")} className="flex-1">VAT Bill</Button>
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs">Reason for reprint *</Label>
              <Input value={printReason} onChange={e => setPrintReason(e.target.value)} placeholder="e.g. Customer lost original, needed for accounting..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPrintOrder(null)}>Cancel</Button>
            <Button onClick={handleConfirmPrint} disabled={printSaving || !printReason.trim()}>Print & Log</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {cancelPaid && <PaidBillCancel orderId={cancelPaid.id} label={cancelPaid.invoiceNumber ?? `#${cancelPaid.id}`} onClose={() => setCancelPaid(null)} onDone={() => { setCancelPaid(null); refetchOrders(); }} />}
    </div>
  );
}