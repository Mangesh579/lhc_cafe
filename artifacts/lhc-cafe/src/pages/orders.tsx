import { askConfirm, askText } from "@/components/ui/ask";
import { printMark } from "@/lib/demoMode";
import { useAccess } from "@/lib/access";
import { nepalDay, nepalWall } from "@/lib/bsDate";
import { useState, useEffect, useRef } from "react";
import {
  useListOrders,
  useUpdateOrderStatus,
  useUpdateOrderPayment,
  getListOrdersQueryKey
} from "@workspace/api-client-react";
import type { OrderStatusUpdateStatus, OrderPaymentUpdatePaymentMethod } from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useRequestId } from "@/lib/requestId";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Clock, Printer, CreditCard, AlertCircle, RefreshCw, ChevronDown, ChevronUp, User, Bell, Receipt, Check } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useNotifications } from "@/contexts/notifications";
import { useAuth } from "@/contexts/auth";
import { buildKotHtml, printReceiptHtml, wrapReceipt } from "@/lib/kot";
import { buildTaxInvoiceHtml } from "@/lib/taxInvoice";
import { InvoiceFixButtons } from "@/components/InvoiceFix";
import { PAY_MODES, modeLabel, round2, rs, paymentSummary } from "@/lib/payments";
import { PaidBillCancel, refundBody } from "@/components/PaidBillCancel";
import { Why } from "@/components/ui/why";
import { applyDiscounts, activeRows, existingOf, billItemsHtml, billDiscountTotalsHtml, type Method } from "@/lib/billDiscounts";

// item-discounts: one discount being typed (Rs or %, a reason from the list or "Other" with words)
type DiscForm = { method: Method; value: string; reason: string; other: string };
const BLANK_DISC: DiscForm = { method: "percent", value: "", reason: "", other: "" };
const discReason = (f: DiscForm) => (f.reason === "Other" ? f.other.trim() : f.reason);
const discOn = (f: DiscForm | undefined) => !!f && (parseFloat(f.value) || 0) > 0;

const POLL_INTERVAL = 5_000; // an API without the live signal (older than fix-speed-2): the list every 5 s, as before
const SAFETY_REFRESH = 30_000; // with the signal: the list reloads when it changes, and every 30 s to be safe (owner, 2026-12-23)

export default function Orders() {
  const API_BASE = import.meta.env.VITE_API_BASE ?? "";
  const [expandedOrders, setExpandedOrders] = useState<Set<number>>(new Set());
  const [paymentModalOrder, setPaymentModalOrder] = useState<any>(null);
  const [paymentMethod, setPaymentMethod] = useState<string>("cash");
  // Split payment: several parts that must add up to the bill
  const [splitOn, setSplitOn] = useState(false);
  const [splitRows, setSplitRows] = useState<{ mode: string; amount: string; reference: string }[]>([]);
  const [payReference, setPayReference] = useState("");
  // Credit: needs a loyalty customer; shows their balance and limit
  const [creditCustomer, setCreditCustomer] = useState<{ id: number; name: string } | null>(null);
  const [creditInfo, setCreditInfo] = useState<any | null>(null);
  const [creditQuery, setCreditQuery] = useState("");
  const [creditResults, setCreditResults] = useState<any[]>([]);
  const [paying, setPaying] = useState(false);
  const [discount, setDiscount] = useState<string>("");
  const [discountComment, setDiscountComment] = useState<string>("");
  // Complimentary (NC) chosen at the payment step: booked at ingredient cost, no payment mode (owner, 2026-11-26)
  const [ncOn, setNcOn] = useState(false);
  const [ncName, setNcName] = useState("");
  const [ncWhy, setNcWhy] = useState("");
  // Reward item (loyalty reward): one unit of an item on the bill comes off before the staff % (owner, 2026-11-26)
  const [rewardItemId, setRewardItemId] = useState<number | null>(null);
  // item-discounts: the API says whether it takes item discounts (GET /order-discount-settings); an older API gets today's dialog
  const [discSet, setDiscSet] = useState<{ canItem: boolean; canBill: boolean; staffLimitPct: number | null; reasons: string[] } | null>(null);
  const [itemDisc, setItemDisc] = useState<Record<number, DiscForm>>({});
  const [billDisc, setBillDisc] = useState<DiscForm>(BLANK_DISC);
  // VAT bills are refused until LHC is VAT registered (owner and accountant, 2026-11-27)
  const [vatEnabled, setVatEnabled] = useState(false);
  // 5e: whether VAT is in force today (the server works out the figures; this only shows them)
  const [vatNow, setVatNow] = useState<{ active: boolean; rate?: number } | null>(null);
  const vatPct = vatNow?.active ? Number(vatNow.rate) : 13;
  useEffect(() => {
    fetch(`${API_BASE}/api/gl/vat-status`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } })
      .then(r => r.ok ? r.json() : null).then(d => setVatEnabled(!!d?.vatEnabled)).catch(() => {});
  }, []);
  // Hotel room stays (2026-11-26): charge the bill to an open stay, as the guest's extra or as the included breakfast (Sulimha)
  const [openStays, setOpenStays] = useState<any[]>([]);
  const [breakfastPrice, setBreakfastPrice] = useState(800);
  const [roomKind, setRoomKind] = useState<"" | "extra" | "breakfast">("");
  const [roomStayId, setRoomStayId] = useState<number | null>(null);
  const [breakfasts, setBreakfasts] = useState("1");
  const [billType, setBillType] = useState<"pan" | "vat">("pan");
  const [otherPartyName, setOtherPartyName] = useState("");
  const [otherPartyPan, setOtherPartyPan] = useState("");
  const [nonTaxableAmount, setNonTaxableAmount] = useState("0");
  const [correctionOrder, setCorrectionOrder] = useState<any>(null);
  const [correctionType, setCorrectionType] = useState<"credit" | "debit">("credit");
  const [correctionAmount, setCorrectionAmount] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionSaving, setCorrectionSaving] = useState(false);
  const correctionRequestId = useRequestId(correctionOrder);
  // D1: a refund of a bill paid in cash says where it came from (today's drawer, or the owner's pocket)
  // G1: or, for a card or QR part, how it went back: on the machine, or by bank transfer from Nabil or HBL
  const [correctionRefundFrom, setCorrectionRefundFrom] = useState<"" | "drawer" | "owner" | "machine" | "bank:nabil" | "bank:hbl">("");
  const [correctionCardParts, setCorrectionCardParts] = useState<{ mode: string; label: string; left: number }[]>([]);
  const [correctionMode, setCorrectionMode] = useState("");
  // Owner, 2026-12-10: cancelling a paid bill asks why (quick picks or "Other" with text); the reason rides along with the refund answers
  const [cancelPaid, setCancelPaid] = useState<number | null>(null); // components/PaidBillCancel.tsx asks why and how it was refunded

  const handleAddCorrection = async () => {
    if (!correctionOrder || !correctionAmount || !correctionReason) return;
    setCorrectionSaving(true);
    try {
      const r = await fetch(`${API_BASE}/api/orders/${correctionOrder.id}/corrections`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({ requestId: correctionRequestId, correctionType, amount: parseFloat(correctionAmount), reason: correctionReason, ...refundBody(correctionRefundFrom), ...(correctionMode ? { refundMode: correctionMode } : {}) }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) { if (Array.isArray(data?.cardParts)) setCorrectionCardParts(data.cardParts); toast({ title: "Correction not recorded", description: data?.error, variant: "destructive" }); return; }
      toast({ title: "Correction recorded", description: data?.refundMovementId ? "The refund is on today's cash drawer." : data?.cardRefundIds?.length ? "The card or QR refund is recorded." : undefined });
      setCorrectionOrder(null); setCorrectionAmount(""); setCorrectionReason(""); setCorrectionRefundFrom(""); setCorrectionCardParts([]); setCorrectionMode("");
    } catch { toast({ title: "Failed to record correction", variant: "destructive" }); }
    finally { setCorrectionSaving(false); }
  };
  const [secondsToRefresh, setSecondsToRefresh] = useState(POLL_INTERVAL / 1000);
  const [editingNotes, setEditingNotes] = useState<Record<number, string>>({});
  const [savingNotes, setSavingNotes] = useState<Set<number>>(new Set());
  const { tableRequests, refreshRequests, ordersSignal, watchOrders } = useNotifications();
  useEffect(() => watchOrders(), [watchOrders]);
  const live = ordersSignal !== null;
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const acc = useAccess();

  // speed 2026-11-30: only the open orders (was the whole history every 5 s); the cache key stays the same
  const { data: orders, isLoading, refetch, dataUpdatedAt } = useListOrders(
    { active: "1" },
    { query: { queryKey: getListOrdersQueryKey(), refetchInterval: live ? SAFETY_REFRESH : POLL_INTERVAL } }
  );
  // something on the list changed (this device, another one, a QR order, a payment...): reload it now. A change between
  // the list's own read and the first fingerprint is caught by the 30 s refresh.
  const lastSignal = useRef<string | null>(null);
  useEffect(() => {
    if (ordersSignal && lastSignal.current && ordersSignal !== lastSignal.current) refetch();
    lastSignal.current = ordersSignal;
  }, [ordersSignal, refetch]);
  const updateStatus = useUpdateOrderStatus();
  const updatePayment = useUpdateOrderPayment();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  useEffect(() => {
    setSecondsToRefresh(POLL_INTERVAL / 1000);
    const interval = setInterval(() => {
      setSecondsToRefresh(s => s <= 1 ? POLL_INTERVAL / 1000 : s - 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [dataUpdatedAt]);


    const resolveRequest = async (id: number) => {
    try {
      await fetch(`${API_BASE}/api/table-requests/${id}/resolve`, { method: "PATCH", headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      refreshRequests();
    } catch {
      toast({ title: "Failed to resolve request", variant: "destructive" });
    }
  };

  const toggleExpand = (id: number) => {
    setExpandedOrders(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const openPaymentModal = (order: any) => {
    setPaymentModalOrder(order);
    setPaymentMethod(PAY_MODES.some(m => m.value === order.paymentMethod && m.value !== "credit") ? order.paymentMethod : "cash");
    setSplitOn(false); setSplitRows([]); setPayReference("");
    setCreditCustomer(order.loyaltyCustomerId ? { id: order.loyaltyCustomerId, name: order.loyaltyCustomerName ?? `Customer #${order.loyaltyCustomerId}` } : null);
    setCreditInfo(null); setCreditQuery(""); setCreditResults([]);
    setDiscount("");
    setDiscountComment("");
    setNcOn(false); setNcName(""); setNcWhy(""); setRewardItemId(null);
    setItemDisc({}); setBillDisc(BLANK_DISC); setDiscSet(null);
    fetch(`${API_BASE}/api/order-discount-settings`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } })
      .then(r => r.ok ? r.json() : null).then(d => setDiscSet(d?.itemDiscounts ? d : null)).catch(() => setDiscSet(null));
    setRoomKind(""); setRoomStayId(null); setOpenStays([]);
    fetch(`${API_BASE}/api/stays/rooms`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } })
      .then(r => r.ok ? r.json() : null).then(d => {
        if (!d) return;
        const stays = d.rooms.filter((r: any) => r.stay).map((r: any) => r.stay);
        setOpenStays(stays); setBreakfastPrice(d.settings.breakfastPrice);
        const here = stays.find((st: any) => st.tableId === order.tableId);
        if (here) {
          setRoomStayId(here.id);
          setBreakfasts(String(Math.max(1, here.adults))); // owner, 2026-11-27: filled from the stay's adults
          const items: any[] = order.items ?? [];
          if (here.breakfastIncluded && items.length > 0 && items.every(i => i.isBreakfast)) setRoomKind("breakfast");
        }
      }).catch(() => {});
    setBillType("pan"); setVatNow(null);
    fetch(`${API_BASE}/api/orders/${order.id}/vat-preview`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } })
      .then(r => r.ok ? r.json() : null).then(d => { setVatNow(d); if (d?.active) setBillType("vat"); }).catch(() => {});
    setOtherPartyName("");
    setOtherPartyPan("");
    setNonTaxableAmount("0");
  };

  const handleStatusChange = async (id: number, status: OrderStatusUpdateStatus) => {
    if (status === "completed") {
      const order = orders?.find(o => o.id === id);
      if (order?.paymentStatus === "pending") {
        toast({ title: "Cannot complete order", description: "Please process payment first.", variant: "destructive" });
        return;
      }
    }
    try {
      await updateStatus.mutateAsync({ id, data: { status } });
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      toast({ title: "Status updated" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error ?? err?.message ?? "Failed", variant: "destructive" });
    }
  };

  const handleSaveNotes = async (id: number) => {
    const notes = editingNotes[id] ?? "";
    setSavingNotes(prev => new Set(prev).add(id));
    try {
      await fetch(`${API_BASE}/api/orders/${id}/notes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({ notes }),
      });
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      toast({ title: "Notes saved" });
      setEditingNotes(prev => { const n = { ...prev }; delete n[id]; return n; });
    } catch {
      toast({ title: "Failed to save notes", variant: "destructive" });
    } finally {
      setSavingNotes(prev => { const n = new Set(prev); n.delete(id); return n; });
    }
  };

  // The bill as it will be recorded: staff discount applied, VAT added for a VAT bill
  const rewardPriceOf = (o: any, itemId: number | null) => {
    const it = itemId ? o?.items?.find((i: any) => i.id === itemId) : null;
    return it ? round2(parseFloat(String(it.unitPrice))) : 0;
  };
  // item-discounts: the bill as the server will work it out (lib/billDiscounts.ts, the server's rule; itemDiscounts.test.ts)
  const discPreview = () => {
    const o = paymentModalOrder;
    if (!discSet || !o?.items?.length) return null;
    const ex = existingOf(o);
    const it = rewardItemId ? o.items.find((i: any) => i.id === rewardItemId) : null;
    if (it) ex.item.set(it.id, round2((ex.item.get(it.id) ?? 0) + round2(parseFloat(String(it.unitPrice)))));
    const newItems = Object.entries(itemDisc).filter(([, f]) => discOn(f)).map(([id, f]) => ({ orderItemId: Number(id), d: { method: f.method, value: parseFloat(f.value) } }));
    const newBill = discOn(billDisc) ? { method: billDisc.method, value: parseFloat(billDisc.value) } : null;
    return applyDiscounts({ lines: o.items.map((i: any) => ({ id: i.id, subtotal: round2(parseFloat(String(i.subtotal))) })), existingItem: ex.item, existingBill: ex.bill, newItems, newBill });
  };
  // what stops the payment in the new dialog: a discount without its reason, or one the rule refuses
  const discProblem = (): string | null => {
    if (!discSet) return null;
    const forms = [...Object.values(itemDisc), billDisc].filter(discOn);
    if (forms.some(f => !discReason(f))) return "Choose a reason for each discount (or type one under Other).";
    const p = discPreview();
    return p && "error" in p ? p.error : null;
  };
  const computeBill = () => {
    const o = paymentModalOrder;
    const discountValue = parseFloat(discount) || 0;
    const base = parseFloat(String(o?.totalAmount ?? 0));
    const reward = Math.min(rewardPriceOf(o, rewardItemId), base);
    const p = discPreview();
    const alreadyDiscounted = p && !("error" in p) ? p.total : p ? base : round2((base - reward) * (1 - discountValue / 100));
    if (billType !== "vat") return { discountValue, total: round2(alreadyDiscounted), vatAmount: undefined as number | undefined, finalTotal: undefined as number | undefined };
    const nonTaxable = Math.min(parseFloat(nonTaxableAmount) || 0, alreadyDiscounted);
    const vat = round2((alreadyDiscounted - nonTaxable) * vatPct / 100);
    const grand = round2(alreadyDiscounted + vat);
    return { discountValue, total: grand, vatAmount: vat, finalTotal: grand };
  };

  // The parts that will be sent: one part for the whole bill, or the split rows
  const paymentParts = (): { mode: string; amount: number; reference?: string }[] => {
    const { total } = computeBill();
    if (!splitOn) return [{ mode: paymentMethod, amount: total, reference: payReference.trim() || undefined }];
    return splitRows.map(r => ({ mode: r.mode, amount: round2(parseFloat(r.amount) || 0), reference: r.reference.trim() || undefined })).filter(r => r.amount > 0);
  };
  const usesCredit = computeBill().total < 0.005 ? false : splitOn ? splitRows.some(r => r.mode === "credit" && (parseFloat(r.amount) || 0) > 0) : paymentMethod === "credit";
  const creditPartAmount = paymentModalOrder ? round2(paymentParts().filter(p => p.mode === "credit").reduce((s, p) => s + p.amount, 0)) : 0;
  const creditLimitNote = (() => {
    if (!creditInfo || creditInfo.creditLimit == null) return null;
    const after = round2((creditInfo.cafeOutstanding ?? creditInfo.balance) + creditPartAmount); // course fees are not on the café limit
    return after > creditInfo.creditLimit ? `This takes ${creditInfo.name}'s café credit to ${rs(after)}, over their credit limit of ${rs(creditInfo.creditLimit)}.` : null;
  })();

  useEffect(() => {
    if (!creditCustomer || !usesCredit) { setCreditInfo(null); return; }
    let live = true;
    fetch(`${API_BASE}/api/receivables/customers/${creditCustomer.id}/summary`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } })
      .then(r => r.ok ? r.json() : null).then(d => { if (live) setCreditInfo(d); }).catch(() => {});
    return () => { live = false; };
  }, [creditCustomer?.id, usesCredit]);

  const searchCreditCustomers = async (q: string) => {
    try {
      const r = await fetch(`${API_BASE}/api/accounts/customers?search=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      setCreditResults(r.ok ? await r.json() : []);
    } catch { setCreditResults([]); }
  };

  const startSplit = () => {
    const { total } = computeBill();
    setSplitOn(true);
    setSplitRows([{ mode: paymentMethod, amount: String(total), reference: payReference }, { mode: paymentMethod === "cash" ? "nabil_qr" : "cash", amount: "", reference: "" }]);
  };

  const handlePayment = async () => {
    if (!paymentModalOrder || paying) return;
    const { discountValue, total, vatAmount, finalTotal } = computeBill();
    if (roomKind) {
      if (!roomStayId) { toast({ title: "Choose the room", variant: "destructive" }); return; }
      setPaying(true);
      try {
        const r = await fetch(`${API_BASE}/api/orders/${paymentModalOrder.id}/payment`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
          body: JSON.stringify({ paymentStatus: "paid", roomCharge: { stayId: roomStayId, kind: roomKind, breakfasts: parseInt(breakfasts) || 0 } }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d?.error ?? "The room charge was not recorded.");
        queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
        const st = openStays.find(x => x.id === roomStayId);
        toast({
          title: roomKind === "breakfast" ? `Breakfast billed to Sulimha Durbar (${d.invoiceNumber ?? ""})` : `Charged to room ${st?.room ?? ""} (${d.invoiceNumber ?? ""})`,
          description: [roomKind === "breakfast" ? `${breakfasts} x ${rs(breakfastPrice)}` : `${st?.guestName ?? "The guest"} pays at check-out.`,
            d.noRecipeCost?.length ? `No recipe cost yet for: ${d.noRecipeCost.join(", ")}.` : null, d.breakfastWarning].filter(Boolean).join(" "),
        });
        setPaymentModalOrder(null);
      } catch (err: any) {
        toast({ title: "Failed to record", description: err?.message, variant: "destructive" });
      } finally { setPaying(false); }
      return;
    }
    if (ncOn) {
      if (!ncName.trim()) { toast({ title: "Enter who it is for", description: "A complimentary bill needs the guest's name or room.", variant: "destructive" }); return; }
      setPaying(true);
      try {
        const r = await fetch(`${API_BASE}/api/orders/${paymentModalOrder.id}/payment`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
          body: JSON.stringify({ paymentStatus: "paid", isNc: true, ncPersonName: ncName.trim(), ncReason: ncWhy.trim() || undefined }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d?.error ?? "The complimentary bill was not recorded.");
        queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
        toast({ title: "Complimentary (NC) bill recorded", description: `For ${ncName.trim()}. Booked at ingredient cost; no money received.` });
        setPaymentModalOrder(null);
      } catch (err: any) {
        toast({ title: "Failed to record", description: err?.message, variant: "destructive" });
      } finally { setPaying(false); }
      return;
    }
    const free = total < 0.005; // Rs 0 bill (e.g. 100% discount for a loyalty reward): nothing to pay, no mode, no card fee
    const parts = free ? [] : paymentParts();
    const sum = round2(parts.reduce((s, p) => s + p.amount, 0));
    if (!free && (parts.length === 0 || Math.abs(sum - total) >= 0.005)) {
      toast({ title: "The payments don't match the bill", description: `They add up to ${rs(sum)}; the bill is ${rs(total)}.`, variant: "destructive" });
      return;
    }
    if (parts.some(p => p.mode === "credit")) {
      if (!creditCustomer) { toast({ title: "Choose the customer", description: "Credit needs a customer from the loyalty list.", variant: "destructive" }); return; }
      if (creditLimitNote && !(await askConfirm({ title: "Over the credit limit", body: creditLimitNote, confirm: "Record credit sale", cancel: "Go back" }))) return;
    }
    const problem = discProblem();
    if (problem) { toast({ title: "Check the discounts", description: problem, variant: "destructive" }); return; }
    const discounts = discSet ? {
      items: Object.entries(itemDisc).filter(([, f]) => discOn(f)).map(([id, f]) => ({ orderItemId: Number(id), method: f.method, value: parseFloat(f.value), reason: discReason(f) })),
      bill: discOn(billDisc) ? { method: billDisc.method, value: parseFloat(billDisc.value), reason: discReason(billDisc) } : undefined,
      rewardItemId: rewardItemId ?? undefined, rewardReason: rewardItemId ? discountComment.trim() || undefined : undefined,
    } : undefined;
    setPaying(true);
    try {
      if (!discSet && (discountValue > 0 || rewardItemId)) {
        const dr = await fetch(`${API_BASE}/api/orders/${paymentModalOrder.id}/discount`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
          body: JSON.stringify({ discountPercent: discountValue, comment: discountComment, rewardItemId: rewardItemId ?? undefined }),
        });
        if (!dr.ok) { const d = await dr.json().catch(() => ({})); throw new Error(d?.error ?? "The discount was not saved."); }
      }

      // For a VAT bill the recorded total includes VAT, so Order Log and reports show what was actually charged.
      const r = await fetch(`${API_BASE}/api/orders/${paymentModalOrder.id}/payment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({
          paymentStatus: "paid",
          payments: parts,
          loyaltyCustomerId: creditCustomer?.id ?? paymentModalOrder.loyaltyCustomerId,
          billType,
          vatAmount,
          // item-discounts: the total this screen showed; the server refuses the payment when its own differs
          finalTotal: billType === "vat" || !discSet ? finalTotal : total,
          ...(discounts && (discounts.items.length || discounts.bill || discounts.rewardItemId) ? { discounts } : {}),
          otherPartyName: otherPartyName || undefined,
          otherPartyPan: otherPartyPan || undefined,
          nonTaxableAmount: billType === "vat" ? (parseFloat(nonTaxableAmount) || 0) : undefined,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error ?? "The payment was not recorded.");
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      const credit = (d.creditAmount ?? 0) > 0;
      // 5e: a bill paid while VAT is in force is a tax invoice: print it with the frozen figures
      if (d.taxInvoiceNo && await askConfirm({ title: `Print tax invoice ${d.taxInvoiceNo}?`, confirm: "Print tax invoice", cancel: "Not now" })) printReceiptHtml(buildTaxInvoiceHtml(d, { payLabel: parts.map(p => `${modeLabel(p.mode)} Rs. ${p.amount.toFixed(2)}`).join(" + ") || "No payment (Rs 0)" }));
      toast({
        title: credit ? `Credit invoice ${d.taxInvoiceNo ?? d.invoiceNumber ?? ""} recorded` : d.taxInvoiceNo ? `Paid · tax invoice ${d.taxInvoiceNo}` : "Payment recorded",
        description: [credit ? `${rs(d.creditAmount)} added to ${creditCustomer?.name ?? "the customer"}'s balance.` : null, d.creditWarning].filter(Boolean).join(" ") || undefined,
      });
      setPaymentModalOrder(null);
    } catch (err: any) {
      toast({ title: "Failed to record payment", description: err?.message, variant: "destructive" });
    } finally { setPaying(false); }
  };

  // item-discounts: a discount given before payment (the older till's, a loyalty reward) comes off the open bill with a reason
  const takeBackDiscount = async (orderId: number, r: any) => {
    const reason = await askText({ title: `Take back this discount (−Rs. ${Number(r.amount).toFixed(0)})?`, body: "The amount goes back on the bill. The discount stays in the history as taken back.", label: "Reason", confirm: "Take back discount", cancel: "Keep discount" });
    if (reason === null) return;
    try {
      const res = await fetch(`${API_BASE}/api/orders/${orderId}/discounts/${r.id}/reverse`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: JSON.stringify({ reason }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { toast({ title: "The discount was not taken back", description: d?.error, variant: "destructive" }); return; }
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      toast({ title: "Discount taken back", description: `Rs. ${Number(r.amount).toFixed(0)} is back on the bill.` });
    } catch { toast({ title: "The discount was not taken back", variant: "destructive" }); }
  };

  const [tableDialog, setTableDialog] = useState<{ order: any } | null>(null);
  const [tableChoices, setTableChoices] = useState<any[]>([]);
  const [newTableId, setNewTableId] = useState("");
  const [tableSaving, setTableSaving] = useState(false);
  const tableRequestId = useRequestId(tableDialog);

  const openTableDialog = async (order: any) => {
    setTableDialog({ order }); setNewTableId("");
    try {
      const r = await fetch(`${API_BASE}/api/tables`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      const all = r.ok ? await r.json() : [];
      setTableChoices(all.filter((t: any) => t.isOccupied));
    } catch { setTableChoices([]); }
  };

  const saveTableChange = async () => {
    if (!tableDialog || !newTableId) return;
    setTableSaving(true);
    try {
      const r = await fetch(`${API_BASE}/api/orders/${tableDialog.order.id}/table`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({ requestId: tableRequestId, tableId: newTableId === "none" ? null : parseInt(newTableId) }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { toast({ title: "Couldn't change table", description: d?.error, variant: "destructive" }); return; }
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      toast(d.mergedInto ? { title: `Merged into bill #${d.mergedInto}`, description: "Added to that table's open bill as new KOTs." } : { title: "Table changed" });
      setTableDialog(null);
    } catch { toast({ title: "Failed to change table", variant: "destructive" }); }
    finally { setTableSaving(false); }
  };

  const cancelKot = async (orderId: number, kot: number) => {
    const reason = await askText({ title: `Cancel KOT #${kot}?`, body: "Its items leave the bill and the stock is restored.", label: "Reason", optional: true, confirm: "Cancel KOT", cancel: "Keep KOT", danger: true, undoable: false });
    if (reason === null) return;
    try {
      const r = await fetch(`${API_BASE}/api/orders/${orderId}/kots/${kot}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({ reason }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { toast({ title: "Couldn't cancel KOT", description: d?.error, variant: "destructive" }); return; }
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      toast({ title: `KOT #${kot} cancelled`, description: "Removed from the bill and stock restored." });
    } catch { toast({ title: "Failed to cancel KOT", variant: "destructive" }); }
  };

  // Owner, 2026-11-30 (migration 031); Build 11: the POS page's actions (remove: the supervisor and head barista by default)
  const canRemoveItems = acc.can("pos", "pos_remove_item");
  const REMOVE_REASONS = ["Customer changed their mind", "Wrong item entered", "Out of stock"];
  const [removeDialog, setRemoveDialog] = useState<{ order: any; item: any } | null>(null);
  const [removeQty, setRemoveQty] = useState(1);
  const [removeReason, setRemoveReason] = useState("");
  const [removeOther, setRemoveOther] = useState("");
  const [removeMade, setRemoveMade] = useState<boolean | null>(null);
  const [removeSaving, setRemoveSaving] = useState(false);
  const openRemove = (order: any, item: any) => { setRemoveDialog({ order, item }); setRemoveQty(1); setRemoveReason(""); setRemoveOther(""); setRemoveMade(null); };
  const removeWhy = removeReason === "Other" ? removeOther.trim() : removeReason;
  const saveRemove = async () => {
    if (!removeDialog || !removeWhy || removeMade === null) return;
    setRemoveSaving(true);
    try {
      const r = await fetch(`${API_BASE}/api/orders/${removeDialog.order.id}/items/${removeDialog.item.id}/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({ quantity: removeQty, reason: removeWhy, wasMade: removeMade }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { toast({ title: "Couldn't remove the item", description: d?.error, variant: "destructive" }); return; }
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      toast({ title: `Removed ${removeQty}× ${removeDialog.item.menuItemName}`, description: removeMade ? "Kept as waste (it was made)." : "Stock put back." });
      setRemoveDialog(null);
    } catch { toast({ title: "Failed to remove the item", variant: "destructive" }); }
    finally { setRemoveSaving(false); }
  };

  const [custDialog, setCustDialog] = useState<{ order: any } | null>(null);
  const [custQuery, setCustQuery] = useState("");
  const [custResults, setCustResults] = useState<any[]>([]);
  const [custPick, setCustPick] = useState<any | null>(null);
  const [custSaving, setCustSaving] = useState(false);
  const [custLoading, setCustLoading] = useState(false);

  const searchCustomers = async (q: string) => {
    const seq = ((window as any).__custSeq = ((window as any).__custSeq ?? 0) + 1);
    setCustLoading(true);
    try {
      const r = await fetch(`${API_BASE}/api/accounts/customers?search=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      const list = r.ok ? await r.json() : [];
      if (seq === (window as any).__custSeq) { setCustResults(list); setCustLoading(false); }
    } catch { if (seq === (window as any).__custSeq) { setCustResults([]); setCustLoading(false); } }
  };
  const openCustDialog = (order: any) => { setCustDialog({ order }); setCustQuery(""); setCustPick(null); searchCustomers(""); };
  const saveCustomer = async () => {
    if (!custDialog || !custPick) return;
    setCustSaving(true);
    try {
      const r = await fetch(`${API_BASE}/api/orders/${custDialog.order.id}/customer`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({ loyaltyCustomerId: custPick.id }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { toast({ title: "Couldn't set the customer", description: d?.error, variant: "destructive" }); return; }
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      toast({ title: "Customer added" });
      setCustDialog(null);
    } catch { toast({ title: "Failed to set the customer", variant: "destructive" }); }
    finally { setCustSaving(false); }
  };


  const printKot = (order: any, kotNumber?: number) => {
    printReceiptHtml(buildKotHtml(order, { kotNumber }));
  };

  const printNcBill = (order: any) => {
    // audit 2026-11-29: every typed value is escaped (the print frame shares the app's origin, so HTML in a name would run)
    const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const receiptHtml = `
      <div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;">
        <div style="text-align:center;margin-bottom:12px;border-bottom:2px solid #1a1a1a;padding-bottom:12px;">
          <h2 style="font-size:16px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
          <p style="font-size:11px;">Sulimha Durbar, Pimbahal, Nepal</p>
          <p style="font-size:11px;">PAN/VAT No: 194139113</p>
          <p style="font-size:11px;font-weight:bold;margin-top:4px;display:inline-block;border:2px solid #1a1a1a;padding:2px 8px;">NOT CHARGEABLE</p>
        </div>
        <p style="text-align:center;margin:6px 0;"><span style="display:inline-block;border:2px solid #000;padding:2px 12px;font-weight:bold;font-size:15px;">${order.tableNumber ? esc(order.tableName || `Table ${order.tableNumber}`) : "TAKEAWAY"}</span></p>
        <p>Order #${order.id}</p>
        ${order.invoiceNumber ? `<p style="font-weight:bold;">Invoice No: ${esc(order.invoiceNumber)}</p>` : ""}
        <p>${new Date().toLocaleString("en-US", { timeZone: "Asia/Kathmandu" })}</p>
        <p style="font-weight:bold;">Issued To: ${esc(order.ncPersonName)}</p>
        ${order.ncReason ? `<p>Reason: ${esc(order.ncReason)}</p>` : ""}
        <div style="border-top:1px dashed #999;border-bottom:1px dashed #999;padding:8px 0;margin:8px 0;">
          ${order.items?.map((i: any) => `<div style="display:flex;justify-content:space-between;"><span>${esc(i.quantity)}× ${esc(i.menuItemName)}</span><span>${i.ncCost != null ? "Rs. " + Number(i.ncCost).toFixed(2) : "-"}</span></div>`).join("")}
        </div>
        <div style="display:flex;justify-content:space-between;font-weight:bold;"><span>COST VALUE (NOT CHARGED)</span><span>Rs. ${parseFloat(order.totalAmount).toFixed(2)}</span></div>
        <div style="margin-top:28px;padding-top:16px;border-top:1px solid #999;display:flex;justify-content:space-between;font-size:11px;">
          <div style="width:45%;"><div style="border-bottom:1px solid #1a1a1a;height:28px;"></div><p style="margin-top:4px;">Authorized By (Staff)</p></div>
          <div style="width:45%;"><div style="border-bottom:1px solid #1a1a1a;height:28px;"></div><p style="margin-top:4px;">Received By (Signature)</p></div>
        </div>
      </div>
    `;
    const iframe = document.createElement("iframe");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(wrapReceipt(receiptHtml));
      doc.close();
      setTimeout(() => { iframe.contentWindow?.print(); setTimeout(() => document.body.removeChild(iframe), 1000); }, 300);
    }
  };

    const buildBillHtml = (): string => {
    const o = paymentModalOrder;
    if (!o) return "";
    const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    const alreadyDiscounted = parseFloat(String(o.totalAmount ?? 0));
    const existingDiscount = parseFloat(String(o.discountAmount ?? 0));
    const originalSubtotal = alreadyDiscounted + existingDiscount;
    const pct = parseFloat(discount) || 0;
    const rewardAmt = Math.min(rewardPriceOf(o, rewardItemId), alreadyDiscounted);
    const rewardName = rewardAmt > 0 ? o.items?.find((i: any) => i.id === rewardItemId)?.menuItemName ?? "item" : "";
    const additionalDiscAmt = round2((alreadyDiscounted - rewardAmt) * (pct / 100));
    const final = round2(alreadyDiscounted - rewardAmt - additionalDiscAmt);
    const isVat = billType === "vat";
    const parts = paymentParts();
    const payLabel = computeBill().total < 0.005 ? "No payment (Rs 0)" : parts.length > 1
      ? parts.map(p => `${modeLabel(p.mode)} Rs. ${p.amount.toFixed(2)}`).join(" + ")
      : modeLabel(parts[0]?.mode ?? paymentMethod);
    const creditDue = parts.filter(p => p.mode === "credit").reduce((s, p) => s + p.amount, 0);

    const row = (l: string, r: string, extra = "") =>
      `<div style="display:flex;justify-content:space-between;${extra}"><span>${l}</span><span>${r}</span></div>`;

    let totals = "";
    // item-discounts (owner, Q4): "Discount -Rs. X" under a discounted item; Subtotal, Item discounts, Bill discount above the total
    const dp = discPreview();
    const dOk = dp && !("error" in dp) ? dp : null;
    const finalNow = dOk ? dOk.total : final;
    if (dOk) totals += billDiscountTotalsHtml(round2(dOk.lines.reduce((s2, l) => s2 + l.gross, 0)), dOk.itemTotal, dOk.billTotal);
    else if (existingDiscount > 0) {
      totals += row("Subtotal", `Rs. ${originalSubtotal.toFixed(0)}`);
      totals += row("Loyalty discount", `−Rs. ${existingDiscount.toFixed(0)}`, "color:#555;");
    }
    if (!dOk && rewardAmt > 0) totals += row(`Loyalty reward (1 x ${esc(rewardName)})`, `−Rs. ${rewardAmt.toFixed(0)}`, "color:#555;");
    if (!dOk && additionalDiscAmt > 0) {
      totals += row(`Staff discount (${pct}%)`, `−Rs. ${additionalDiscAmt.toFixed(0)}`, "color:#555;");
      if (discountComment.trim()) {
        totals += `<p style="margin:2px 0 4px 8px;font-size:11px;font-style:italic;color:#555;">Reason: ${esc(discountComment.trim())}</p>`;
      }
    }

    if (isVat) {
      const nonTaxable = Math.min(parseFloat(nonTaxableAmount) || 0, finalNow);
      const taxable = finalNow - nonTaxable;
      const vat = round2(taxable * vatPct / 100);
      const grand = finalNow + vat;
      totals += `<div style="border-top:1px dashed #999;margin-top:6px;padding-top:6px;">`;
      if (nonTaxable > 0) totals += row("Non-Taxable Sales", `Rs. ${nonTaxable.toFixed(2)}`);
      totals += row("Taxable Sales", `Rs. ${taxable.toFixed(2)}`);
      totals += row("VAT @ 13%", `Rs. ${vat.toFixed(2)}`);
      totals += `</div>`;
      totals += row("GRAND TOTAL", `Rs. ${grand.toFixed(2)}`, "font-weight:bold;font-size:14px;border-top:2px solid #1a1a1a;margin-top:6px;padding-top:6px;");
    } else {
      totals += row("TOTAL", `Rs. ${Number.isInteger(round2(finalNow)) ? finalNow.toFixed(0) : finalNow.toFixed(2)}`, "font-weight:bold;font-size:14px;border-top:2px solid #1a1a1a;margin-top:6px;padding-top:6px;");
    }

    const itemsHtml = dOk ? billItemsHtml(o.items ?? [], new Map(dOk.lines.map(l => [l.id, l.itemDiscount]))) : (o.items ?? []).map((i: any) =>
      `<div style="margin-bottom:3px;">${row(`${i.quantity}× ${esc(i.menuItemName ?? "")}`, `Rs. ${parseFloat(String(i.subtotal)).toFixed(0)}`)}${i.notes ? `<p style="margin:0 0 0 14px;font-size:11px;font-style:italic;color:#555;">↳ ${esc(i.notes)}</p>` : ""}</div>`
    ).join("");

    return `
      <div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;">
        <div style="text-align:center;margin-bottom:12px;border-bottom:2px solid #1a1a1a;padding-bottom:12px;">
          <h2 style="font-size:16px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
          <p style="font-size:11px;margin:2px 0;">Sulimha Durbar, Pimbahal, Nepal</p>
          <p style="font-size:11px;margin:2px 0;">PAN/VAT No: 194139113</p>
          <p style="font-size:11px;font-weight:bold;margin-top:4px;display:inline-block;border:2px solid #1a1a1a;padding:2px 8px;">${isVat ? "TAX INVOICE (VAT)" : "BILL"}</p>
        </div>
        <p style="text-align:center;margin:6px 0;"><span style="display:inline-block;border:2px solid #000;padding:2px 12px;font-weight:bold;font-size:15px;">${o.accountBill ? esc("ACCOUNT: " + (o.loyaltyCustomerName ?? "")) : o.tableNumber ? esc(o.tableName || `Table ${o.tableNumber}`) : "TAKEAWAY"}</span></p>
        <p style="margin:2px 0;">Order #${o.id}</p>
        ${o.invoiceNumber ? `<p style="margin:2px 0;font-weight:bold;">Invoice No: ${o.invoiceNumber}</p>` : ""}
        <p style="margin:2px 0;">${new Date().toLocaleString("en-US", { timeZone: "Asia/Kathmandu" })}</p>
        ${o.createdBy ? `<p style="margin:2px 0;">Staff: ${esc(o.createdBy)}</p>` : ""}
        <p style="margin:2px 0;">Payment: ${esc(payLabel)}</p>
        ${creditDue > 0 ? `<p style="margin:2px 0;font-weight:bold;">CREDIT: Rs. ${creditDue.toFixed(2)} due from ${esc(creditCustomer?.name ?? o.loyaltyCustomerName ?? "")}</p>` : ""}
        ${o.loyaltyCustomerName ? `<p style="margin:2px 0;">Customer: ${esc(o.loyaltyCustomerName)}</p>` : ""}
        ${otherPartyName ? `<p style="margin:2px 0;font-weight:bold;">Billed To: ${esc(otherPartyName)}</p>` : ""}
        ${otherPartyPan ? `<p style="margin:2px 0;">PAN: ${esc(otherPartyPan)}</p>` : ""}
        <div style="border-top:1px dashed #999;border-bottom:1px dashed #999;padding:8px 0;margin:8px 0;">${itemsHtml}</div>
        ${totals}
        ${o.notes ? `<p style="margin-top:8px;font-size:11px;color:#555;">Note: ${esc(o.notes)}</p>` : ""}
        <p style="text-align:center;margin-top:16px;font-size:11px;">Thank you for visiting LHC!</p>
      </div>
    `;
  };

  // rehearsal 1B: the answer was never checked, so a refused cancel said "Order cancelled"; D1: a paid cash bill asks
  // where the refund came from, then sends the cancel again with the answer
  // G1: and how the card or QR part went back (the server says which it needs; both are asked in one dialog)
  const handleCancelOrder = async (id: number) => { // an open (unpaid) order; a paid bill goes through PaidBillCancel
    if (!(await askConfirm({ title: "Cancel this order?", confirm: "Cancel order", cancel: "Keep order", danger: true, undoable: false }))) return;
    try {
      const r = await fetch(`${API_BASE}/api/orders/${id}/cancel`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: JSON.stringify({}) });
      const data = await r.json().catch(() => null);
      if (!r.ok) { toast({ title: "Not cancelled", description: data?.error, variant: "destructive" }); return; }
      queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
      toast({ title: "Order cancelled" });
    } catch {
      toast({ title: "Failed to cancel", variant: "destructive" });
    }
  };

  const statusColors: Record<string, string> = {
    pending: "bg-yellow-100 text-yellow-800 border-yellow-200",
    preparing: "bg-blue-100 text-blue-800 border-blue-200",
    ready: "bg-green-100 text-green-800 border-green-200",
    completed: "bg-gray-100 text-gray-800 border-gray-200",
    cancelled: "bg-red-100 text-red-800 border-red-200",
  };

  const [orderSearch, setOrderSearch] = useState("");
  const activeOrders = (orders?.filter(o => !['completed', 'cancelled'].includes(o.orderStatus)) ?? [])
    .filter(o => {
      if (!orderSearch.trim()) return true;
      const q = orderSearch.toLowerCase();
      const tableMatch = o.tableNumber ? (((o as any).tableName || `table ${o.tableNumber}`).toLowerCase().includes(q)) : false;
      const staffMatch = (o as any).createdBy?.toLowerCase().includes(q) ?? false;
      const customerMatch = o.loyaltyCustomerName?.toLowerCase().includes(q) ?? false;
      return tableMatch || staffMatch || customerMatch;
    });

  if (isLoading) return <div className="p-8 text-center">Loading orders...</div>;

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl md:text-3xl font-serif font-bold">Active Orders</h1>
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="outline" className="text-sm px-3 py-1">{activeOrders.length} Active</Badge>
          {live ? (
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground" title="The list updates by itself when an order changes">
              <RefreshCw className="w-3.5 h-3.5 text-primary-text" />
              <span>Live</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <RefreshCw className="w-3.5 h-3.5 text-primary-text" />
              <span className="hidden sm:inline">Refresh it </span>
              <span className="font-semibold text-foreground tabular-nums">{secondsToRefresh}s</span>
            </div>
          )}
          <Button variant="outline" size="sm" onClick={() => { refetch(); setSecondsToRefresh(POLL_INTERVAL / 1000); }} className="gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </Button>
        </div>
      </div>

      <Input
        placeholder="Search by table, staff, or customer…"
        value={orderSearch}
        onChange={e => setOrderSearch(e.target.value)}
        className="max-w-sm"
      />

      {/* Call Waiter / Request Bill — pending table requests */}
      {tableRequests.length > 0 && (
        <div className="space-y-2">
          {tableRequests.map((req: any) => (
            <div key={req.id} className={`flex items-center justify-between gap-3 p-3 rounded-lg border ${req.requestType === "waiter" ? "bg-amber-50 border-amber-300" : "bg-blue-50 border-blue-300"}`}>
              <div className="flex items-center gap-2">
                {req.requestType === "waiter" ? <Bell className="w-4 h-4 text-amber-700" /> : <Receipt className="w-4 h-4 text-blue-700" />}
                <span className="text-sm font-medium">
                  {req.tableName || `Table ${req.tableNumber}`} — {req.requestType === "waiter" ? "needs a waiter" : "requested the bill"}
                </span>
                <span className="text-xs text-muted-foreground">{format(nepalWall(req.createdAt), 'h:mm a')}</span>
              </div>
              <Button size="sm" variant="outline" onClick={() => resolveRequest(req.id)} className="gap-1.5">
                <Check className="w-3.5 h-3.5" /> Resolve
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Order cards */}
      <div className="space-y-3">
        {activeOrders.map(order => {
          const isPaymentPending = order.paymentStatus === "pending";
          const isExpanded = expandedOrders.has(order.id);
          const currentNotes = editingNotes[order.id] !== undefined ? editingNotes[order.id] : (order.notes ?? "");
          const notesEdited = editingNotes[order.id] !== undefined;

          return (
            <Card key={order.id} className="overflow-hidden border-border/60 shadow-sm">
              {/* Card header — always visible */}
              <div
                className="p-4 cursor-pointer hover:bg-muted/20"
                onClick={() => toggleExpand(order.id)}
              >
                {/* Top row: order number + meta + expand chevron */}
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex flex-col items-center justify-center bg-muted w-11 h-11 rounded-md shrink-0">
                    <span className="text-xs text-muted-foreground font-medium">#{order.id}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="font-semibold text-sm">
                        {(order as any).accountBill ? `Account: ${(order as any).loyaltyCustomerName ?? "customer"}` : order.tableNumber ? ((order as any).tableName || `Table ${order.tableNumber}`) : 'Takeaway'}
                      </span>
                      <Badge variant="secondary" className={`text-xs ${statusColors[order.orderStatus]}`}>
                        {order.orderStatus.toUpperCase()}
                      </Badge>
                      {(order as any).isNc ? (
                        <Badge variant="outline" className="text-xs text-purple-700 border-purple-300 bg-purple-50">NC — {(order as any).ncPersonName}</Badge>
                      ) : (
                        <Badge variant="outline" className={`text-xs ${isPaymentPending ? "text-amber-700 dark:text-amber-600 border-amber-300" : "text-green-700 dark:text-green-600 border-green-300"}`}>
                          {isPaymentPending ? "UNPAID" : "PAID"}
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {format(nepalWall(order.createdAt), 'h:mm a')}
                      </span>
                      <span className="font-medium text-foreground">
                        Rs. {parseFloat(String(order.totalAmount)).toFixed(0)}
                      </span>
                      {(order as any).createdBy && (
                        <span className="flex items-center gap-1">
                          <User className="w-3 h-3" /> {(order as any).createdBy}
                        </span>
                      )}
                      {!order.tableNumber && (
                        <span className="text-xs text-muted-foreground">QR/Walk-in</span>
                      )}
                    </div>
                    {order.loyaltyCustomerName && (
                      <p className="text-xs text-primary-text mt-0.5">{order.loyaltyCustomerName}</p>
                    )}
                  </div>
                  <div className="shrink-0 pt-1">
                    {isExpanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                  </div>
                </div>

                {/* Action buttons — always on their own row, never overlapping */}
                <div
                  className="flex items-center gap-2 mt-3 ml-14 flex-wrap"
                  onClick={e => e.stopPropagation()}
                >
                  {order.orderStatus === 'pending' && (
                    <Button size="sm" onClick={() => handleStatusChange(order.id, 'preparing')} className="text-xs h-8 px-4">Prepare</Button>
                  )}
                  {order.orderStatus === 'preparing' && (
                    <Button size="sm" onClick={() => handleStatusChange(order.id, 'ready')} className="text-xs h-8 px-4">Ready</Button>
                  )}
                  {order.orderStatus === 'ready' && (
                    <Button size="sm" variant={isPaymentPending ? "outline" : "default"} disabled={isPaymentPending} onClick={() => handleStatusChange(order.id, 'completed')} className="text-xs h-8 px-4">Mark done</Button>
                  )}
                  {isPaymentPending && (
                    <Button size="sm" variant="outline" onClick={() => openPaymentModal(order)} className="gap-1.5 text-xs h-8 px-4">
                      <CreditCard className="w-3 h-3" /> Pay
                    </Button>
                  )}
                  {isPaymentPending && (
                    <Button size="sm" variant="outline" onClick={() => openTableDialog(order)} className="gap-1.5 text-xs h-8 px-4" style={{ display: (order as any).accountBill ? "none" : undefined }}>
                      Change table
                    </Button>
                  )}
                  {isPaymentPending && !(order as any).accountBill && (
                    <Button size="sm" variant="outline" onClick={() => openCustDialog(order)} className="gap-1.5 text-xs h-8 px-4">
                      {(order as any).loyaltyCustomerId ? "Change customer" : "Add customer"}
                    </Button>
                  )}
                  {(order as any).accountBill && (
                    (() => {
                      const days = Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 86400000);
                      const tone = days >= 30 ? "bg-red-100 text-red-800" : days >= 25 ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-800";
                      return <span className={`text-[11px] px-2 py-1 rounded-full font-medium ${tone}`}>Monthly account{(order as any).loyaltyCustomerName ? `: ${(order as any).loyaltyCustomerName}` : ""} · open {days} day{days === 1 ? "" : "s"}{days >= 30 ? " · payment due" : ""}</span>;
                    })()
                  )}
                  <Button size="sm" variant="outline" onClick={() => printKot(order)} className="gap-1.5 text-xs h-8 px-4">
                    <Printer className="w-3 h-3" /> Print KOT
                  </Button>
                  {(order as any).isNc && (
                    <Button size="sm" variant="outline" onClick={() => printNcBill(order)} className="gap-1.5 text-xs h-8 px-4">
                      <Printer className="w-3 h-3" /> Print NC Bill
                    </Button>
                  )}
                  {isAdmin && ['pending', 'preparing'].includes(order.orderStatus) && (
                    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive text-xs h-8 px-3" onClick={() => order.paymentStatus === "paid" ? setCancelPaid(order.id) : handleCancelOrder(order.id)}>
                      Cancel
                    </Button>
                  )}
                </div>
              </div>

              {/* Expanded detail */}
              {isExpanded && (
                <div className="px-4 pb-4 pt-2 bg-muted/10 border-t border-border/50 space-y-3">
                  {/* Items */}
                  <div>
                    <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Items</h4>
                    <div className="space-y-1">
                      {order.items?.map((item: any) => (
                        <div key={item.id} className="flex justify-between items-center text-sm">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-primary-text text-xs">{item.quantity}×</span>
                            <span>{item.menuItemName}</span>
                            {item.notes && <span className="text-xs text-muted-foreground italic">({item.notes})</span>}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm text-muted-foreground">Rs. {parseFloat(String(item.subtotal)).toFixed(0)}</span>
                            {canRemoveItems && order.paymentStatus === "pending" && !(order as any).isNc && (
                              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive hover:text-destructive" onClick={() => openRemove(order, item)} aria-label={`Remove ${item.menuItemName}`}>Remove</Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {(() => {
                    const kots = Array.from(new Set((order.items ?? []).map((i: any) => i.kotNumber ?? 1))).sort((a: any, b: any) => a - b);
                    if (kots.length < 2) return null;
                    return (
                      <div>
                        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">KOT history</h4>
                        <div className="flex flex-wrap gap-2">
                          {kots.map((n: any) => (
                            <Button key={n} size="sm" variant="outline" className="h-7 text-xs gap-1.5" onClick={() => printKot(order, n)}>
                              <Printer className="w-3 h-3" /> KOT #{n}
                            </Button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {(() => {
                    const kots = Array.from(new Set((order.items ?? []).map((i: any) => i.kotNumber ?? 1))).sort((a: any, b: any) => a - b);
                    const cancelled: any[] = (order as any).kotCancellations ?? [];
                    const canCancel = acc.can("pos", "pos_cancel_kot") && kots.length >= 2 && order.paymentStatus === "pending";
                    if (!canCancel && cancelled.length === 0) return null;
                    return (
                      <div className="space-y-1.5">
                        {canCancel && (
                          <>
                            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Cancel a KOT</h4>
                            <div className="flex flex-wrap gap-2">
                              {kots.map((n: any) => (
                                <Button key={n} size="sm" variant="outline" className="h-7 text-xs text-destructive" onClick={() => cancelKot(order.id, n)}>Cancel KOT #{n}</Button>
                              ))}
                            </div>
                          </>
                        )}
                        {cancelled.map((c: any) => (
                          <p key={c.id} className="text-xs text-red-600">{c.kind === "item"
                            ? <>Removed from KOT #{c.kotNumber} by {c.cancelledBy}: {c.itemsText} (Rs. {parseFloat(c.amount).toFixed(0)}, {c.wasMade ? "made: waste" : "not made: stock back"}){c.reason ? ` — ${c.reason}` : ""}</>
                            : <>KOT #{c.kotNumber} cancelled by {c.cancelledBy}: {c.itemsText} (Rs. {parseFloat(c.amount).toFixed(0)}){c.reason ? ` — ${c.reason}` : ""}</>}</p>
                        ))}
                      </div>
                    );
                  })()}

                  {/* Inline notes editor — locked once paid, per invoice immutability policy */}
                  {order.paymentStatus === "paid" ? (
                    <div>
                      {(order as any).creditAmount > 0 && (order as any).creditOutstanding > 0 && (
                        <div className="mb-2"><InvoiceFixButtons compact invoice={{ orderId: order.id, invoiceNumber: (order as any).invoiceNumber, day: nepalDay((order as any).paidAt ?? order.createdAt), outstanding: (order as any).creditOutstanding, roomStayId: (order as any).stay?.stayId ?? null }}
                          onDone={() => queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() })} /></div>
                      )}
                      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">Order Notes (locked — order is paid)</h4>
                      <p className="text-sm text-muted-foreground bg-muted/30 rounded p-2">{order.notes || "No notes."}</p>
                      {(order as any).corrections?.length > 0 && (
                        <div className="mt-2 space-y-1">
                          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Corrections</p>
                          {(order as any).corrections.map((c: any) => (
                            <div key={c.id} className="text-xs bg-muted/40 rounded p-2 flex justify-between items-start gap-2">
                              <div>
                                <span className={c.correctionType === "credit" ? "text-red-600 font-medium" : "text-green-600 font-medium"}>
                                  {c.correctionType === "credit" ? "− " : "+ "}Rs. {parseFloat(c.amount).toFixed(0)}
                                </span>
                                <span className="text-muted-foreground ml-1.5">{c.reason}</span>
                              </div>
                              <span className="text-muted-foreground whitespace-nowrap">{format(nepalWall(c.createdAt), "MMM d, h:mm a")} · {c.createdBy}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {isAdmin && (
                        <Button size="sm" variant="outline" className="mt-1.5" onClick={() => setCorrectionOrder(order)}>
                          Add Correction
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div>
                      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">Order Notes</h4>
                      <Textarea
                        placeholder="Add notes for this order…"
                        value={currentNotes}
                        onChange={e => setEditingNotes(prev => ({ ...prev, [order.id]: e.target.value }))}
                        className="resize-none h-16 text-sm"
                      />
                      {notesEdited && (
                        <Button
                          size="sm"
                          className="mt-1.5"
                          onClick={() => handleSaveNotes(order.id)}
                          disabled={savingNotes.has(order.id)}
                        >
                          {savingNotes.has(order.id) ? "Saving…" : "Save Notes"}
                        </Button>
                      )}
                    </div>
                  )}

                  {/* Discount + loyalty info */}
                  {(parseFloat(String((order as any).discountAmount ?? 0)) > 0 || order.loyaltyCustomerName) && (
                    <div className="text-xs text-muted-foreground space-y-0.5">
                      {order.loyaltyCustomerName && <p>Customer: {order.loyaltyCustomerName}</p>}
                      {activeRows((order as any).discounts).length ? activeRows((order as any).discounts).map((r: any) => (
                        <div key={r.id} className="flex items-center justify-between gap-2">
                          <p className="text-blue-700 dark:text-blue-400">{r.scope === "item" ? (order.items?.find((i: any) => i.id === r.orderItemId) as any)?.menuItemName ?? "Item" : "Bill"} discount −Rs. {Number(r.amount).toFixed(0)} · {r.reason}</p>
                          {r.source !== "event_reward" && <Button type="button" variant="ghost" size="sm" onClick={() => takeBackDiscount(order.id, r)}>Take back</Button>}
                        </div>
                      )) : parseFloat(String((order as any).discountAmount ?? 0)) > 0 && (
                        <p className="text-blue-600">Loyalty discount: −Rs. {parseFloat(String((order as any).discountAmount)).toFixed(0)}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </Card>
          );
        })}

        {activeOrders.length === 0 && (
          <div className="text-center py-20 text-muted-foreground bg-card border border-dashed rounded-lg">
            No active orders at the moment.
          </div>
        )}
      </div>

      {/* Payment Modal */}
      <Dialog open={!!paymentModalOrder} onOpenChange={(open) => !open && setPaymentModalOrder(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Process Payment — Order #{paymentModalOrder?.id}</DialogTitle>
          </DialogHeader>
          <div className="space-y-5 py-4 overflow-y-auto max-h-[60vh]">
            <div className="text-center">
              {(() => {
                const alreadyDiscounted = parseFloat(String(paymentModalOrder?.totalAmount ?? 0));
                const existingDiscount = parseFloat(String((paymentModalOrder as any)?.discountAmount ?? 0));
                const originalSubtotal = alreadyDiscounted + existingDiscount;
                const pct = parseFloat(discount) || 0;
                const rewardAmt = Math.min(rewardPriceOf(paymentModalOrder, rewardItemId), alreadyDiscounted);
                const additionalDiscAmt = round2((alreadyDiscounted - rewardAmt) * (pct / 100));
                const final = round2(alreadyDiscounted - rewardAmt - additionalDiscAmt);
                const p = discPreview();
                if (p && !("error" in p)) {
                  const gross = round2(p.lines.reduce((s2, l) => s2 + l.gross, 0));
                  return (
                    <>
                      {p.discount > 0 && <p className="text-sm line-through text-muted-foreground">Rs. {gross.toFixed(0)}</p>}
                      <p className="text-4xl font-bold text-primary-text">Rs. {Number.isInteger(round2(p.total)) ? p.total.toFixed(0) : p.total.toFixed(2)}</p>
                      {p.itemTotal > 0 && <p className="text-sm text-green-700 dark:text-green-400 font-medium">Item discounts: −{rs(p.itemTotal)}</p>}
                      {p.billTotal > 0 && <p className="text-sm text-green-700 dark:text-green-400 font-medium">Bill discount: −{rs(p.billTotal)}</p>}
                      {paymentModalOrder?.loyaltyCustomerName && <p className="text-sm text-muted-foreground mt-1">Customer: {paymentModalOrder.loyaltyCustomerName}</p>}
                      {(paymentModalOrder as any)?.createdBy && <p className="text-xs text-muted-foreground mt-0.5">Taken by: {(paymentModalOrder as any).createdBy}</p>}
                    </>
                  );
                }
                return (
                  <>
                    {existingDiscount > 0 && (
                      <p className="text-sm line-through text-muted-foreground">Rs. {originalSubtotal.toFixed(0)}</p>
                    )}
                    {existingDiscount > 0 && (
                      <p className="text-sm text-blue-600 font-medium mb-1">Loyalty discount: −Rs. {existingDiscount.toFixed(0)}</p>
                    )}
                    {(additionalDiscAmt > 0 || rewardAmt > 0) && (
                      <p className="text-sm line-through text-muted-foreground">Rs. {alreadyDiscounted.toFixed(0)}</p>
                    )}
                    <p className="text-4xl font-bold text-primary-text">Rs. {Number.isInteger(round2(final)) ? final.toFixed(0) : final.toFixed(2)}</p>
                    {rewardAmt > 0 && (
                      <p className="text-sm text-green-600 font-medium">Loyalty reward: −Rs. {rewardAmt.toFixed(0)}</p>
                    )}
                    {additionalDiscAmt > 0 && (
                      <p className="text-sm text-green-600 font-medium">Staff discount: {pct}% (−Rs. {additionalDiscAmt.toFixed(0)})</p>
                    )}
                    {paymentModalOrder?.loyaltyCustomerName && (
                      <p className="text-sm text-muted-foreground mt-1">Customer: {paymentModalOrder.loyaltyCustomerName}</p>
                    )}
                    {(paymentModalOrder as any)?.createdBy && (
                      <p className="text-xs text-muted-foreground mt-0.5">Taken by: {(paymentModalOrder as any).createdBy}</p>
                    )}
                  </>
                );
              })()}
            </div>

            {openStays.length > 0 && (() => {
              const st = openStays.find(x => x.id === roomStayId);
              const over = st && roomKind === "breakfast" && st.breakfastsToday + (parseInt(breakfasts) || 0) > st.adults + st.children;
              return (
                <div className="rounded-md border border-sky-200 bg-sky-50/50 p-2.5 space-y-2 text-sm">
                  <Label className="text-xs font-semibold text-muted-foreground uppercase">Hotel room (Sulimha Durbar guest)</Label>
                  <select className="h-9 rounded-md border border-input bg-background px-2 text-sm w-full" value={roomStayId ?? ""} onChange={e => { const id = e.target.value ? Number(e.target.value) : null; setRoomStayId(id); const x = openStays.find(y => y.id === id); if (x) setBreakfasts(String(Math.max(1, x.adults))); }}>
                    <option value="">Not a hotel guest</option>
                    {openStays.map(x => <option key={x.id} value={x.id}>Room {x.room} · {x.guestName}</option>)}
                  </select>
                  {st && (
                    <div className="space-y-1.5">
                      <label className="flex items-center gap-2 cursor-pointer"><input type="radio" checked={roomKind === ""} onChange={() => setRoomKind("")} /> Pay now (normal payment)</label>
                      <label className="flex items-center gap-2 cursor-pointer"><input type="radio" checked={roomKind === "extra"} onChange={() => { setRoomKind("extra"); setNcOn(false); }} /> Charge to room: the guest pays at check-out</label>
                      {st.breakfastIncluded
                        ? <label className="flex items-center gap-2 cursor-pointer"><input type="radio" checked={roomKind === "breakfast"} onChange={() => { setRoomKind("breakfast"); setNcOn(false); }} /> Included breakfast: billed to Sulimha Durbar ({rs(breakfastPrice)} per person)</label>
                        : <p className="text-sm text-muted-foreground">Breakfast is not included in this stay: charge it to the room.</p>}
                      {roomKind === "breakfast" && (
                        <div className="flex items-center gap-2 pl-6">
                          <Input type="number" min="1" value={breakfasts} onChange={e => setBreakfasts(e.target.value)} className="h-8 w-20" />
                          <span>breakfasts = {rs((parseInt(breakfasts) || 0) * breakfastPrice)} · today so far {st.breakfastsToday} of {st.adults + st.children} guests</span>
                        </div>
                      )}
                      {over && <p className="text-sm font-medium text-amber-700 pl-6">{st.breakfastsToday + (parseInt(breakfasts) || 0)} breakfasts today for {st.adults + st.children} guests ({st.breakfastsToday} already billed). Check before saving; it is not blocked.</p>}
                      {roomKind === "breakfast" && <p className="text-sm text-muted-foreground pl-6">Only breakfast items can be on this bill. Anything else goes on a separate bill, charged to the room.</p>}
                    </div>
                  )}
                </div>
              );
            })()}

            {!roomKind && <>
            <div className="rounded-md border p-2.5 space-y-2">
              <label className="flex items-start gap-2 text-sm cursor-pointer">
                <input type="checkbox" className="mt-1" checked={ncOn} onChange={e => setNcOn(e.target.checked)} />
                <span><span className="font-semibold">Complimentary (NC): not charged</span>
                  <span className="block text-xs text-muted-foreground">For a guest the cafe treats (owner's guest, staff meal, a hotel guest). Booked at ingredient cost, no payment method. Loyalty rewards: use the discount instead.</span></span>
              </label>
              {ncOn && (
                <div className="grid grid-cols-2 gap-2">
                  <Input autoFocus placeholder="For whom * (name, room)" value={ncName} onChange={e => setNcName(e.target.value)} className="h-8 text-sm" />
                  <Input placeholder="Reason (e.g. owner's guest)" value={ncWhy} onChange={e => setNcWhy(e.target.value)} className="h-8 text-sm" />
                </div>
              )}
            </div>

            {!ncOn && <>
            {(paymentModalOrder?.items?.length ?? 0) > 0 && (
              <div className="space-y-1">
                <Label className="text-xs font-semibold text-muted-foreground uppercase">Reward item (loyalty)</Label>
                <select className="h-9 rounded-md border border-input bg-background px-2 text-sm w-full" value={rewardItemId ?? ""}
                  onChange={e => setRewardItemId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">No reward</option>
                  {(paymentModalOrder?.items ?? []).map((it: any) => <option key={it.id} value={it.id}>1 x {it.menuItemName}: free (Rs. {parseFloat(String(it.unitPrice)).toFixed(0)})</option>)}
                </select>
                {rewardItemId && <p className="text-sm text-muted-foreground">One unit comes off the bill as the customer's loyalty reward. Add the level in the reason below.</p>}
              </div>
            )}

            {discSet ? (() => {
              const p = discPreview();
              const ok = p && !("error" in p) ? p : null;
              const limit = discSet.staffLimitPct;
              const itemWhy = discSet.canItem ? null : limit == null ? "Needs permission: Give item discounts. Ask a supervisor or the admin." : `Up to ${limit}% of an item without the permission "Give item discounts".`;
              const billWhy = discSet.canBill ? null : limit == null ? "Needs permission: Give bill discounts. Ask a supervisor or the admin." : `Up to ${limit}% of the bill without the permission "Give bill discounts".`;
              const ex = existingOf(paymentModalOrder);
              const form = (f: DiscForm, set: (f: DiscForm) => void, what: string, disabled: boolean) => (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="inline-flex rounded-md border" role="group" aria-label={`${what}: rupees or percent`}>
                      {(["amount", "percent"] as const).map(m => (
                        <button key={m} type="button" disabled={disabled} aria-pressed={f.method === m} onClick={() => set({ ...f, method: m })}
                          className={`h-9 px-3 text-sm ${f.method === m ? "bg-primary text-primary-foreground" : "bg-background text-foreground"} first:rounded-l-md last:rounded-r-md disabled:opacity-50`}>{m === "amount" ? "Rs" : "%"}</button>
                      ))}
                    </div>
                    <Input type="number" min="0" max={f.method === "percent" ? 100 : undefined} step="0.01" inputMode="decimal" disabled={disabled} aria-label={`${what} (${f.method === "amount" ? "Rs" : "%"})`}
                      placeholder="0" value={f.value} onChange={e => set({ ...f, value: e.target.value })} className="h-9 w-28 text-center font-semibold" />
                    <span className="text-sm text-muted-foreground">{f.method === "amount" ? "rupees off" : "% off"}</span>
                  </div>
                  {discOn(f) && (
                    <div className="space-y-1.5">
                      <select aria-label={`Reason for the ${what}`} className="h-9 rounded-md border border-input bg-background px-2 text-sm w-full" value={f.reason} onChange={e => set({ ...f, reason: e.target.value })}>
                        <option value="">Choose a reason…</option>
                        {(discSet.reasons?.length ? discSet.reasons : ["Regular guest", "Complaint", "Promotion", "Manager approved"]).map(r => <option key={r} value={r}>{r}</option>)}
                        <option value="Other">Other</option>
                      </select>
                      {f.reason === "Other" && <Input aria-label={`Reason for the ${what} (in words)`} placeholder="Type the reason" maxLength={200} value={f.other} onChange={e => set({ ...f, other: e.target.value })} className="h-9 text-sm" />}
                      {!discReason(f) && <p className="text-sm text-destructive">Choose a reason for the {what}.</p>}
                    </div>
                  )}
                </div>
              );
              return (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <Label className="text-xs font-semibold text-muted-foreground uppercase">Item discounts</Label>
                    <p className="text-sm text-muted-foreground">Take money off one item. These come first; a bill discount is on what is left.</p>
                    {/* the dialog stays on screen while it closes, after the order is cleared: never read a null order */}
                    {(paymentModalOrder?.items ?? []).map((it: any) => {
                      const f = itemDisc[it.id];
                      const line = ok?.lines.find(l => l.id === it.id);
                      const before = ex.item.get(it.id) ?? 0;
                      return (
                        <div key={it.id} className="rounded-md border p-2 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span>{it.quantity}× {it.menuItemName} · Rs. {parseFloat(String(it.subtotal)).toFixed(0)}</span>
                            {f ? <Button type="button" variant="ghost" size="sm" onClick={() => setItemDisc(({ [it.id]: _, ...rest }) => rest)}>Remove discount</Button>
                              : <Button type="button" variant="outline" size="sm" disabled={!!itemWhy && limit == null} onClick={() => setItemDisc(d => ({ ...d, [it.id]: BLANK_DISC }))}>Discount this item</Button>}
                          </div>
                          {before > 0 && <p className="text-sm text-muted-foreground">Already off: −{rs(before)}</p>}
                          {f && form(f, nf => setItemDisc(d => ({ ...d, [it.id]: nf })), "item discount", false)}
                          {f && line && line.newItem > 0 && <p className="text-sm text-green-700 dark:text-green-400">Discount −{rs(line.newItem)} · the item comes to {rs(round2(line.gross - line.itemDiscount))}</p>}
                        </div>
                      );
                    })}
                    <Why text={itemWhy} />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-semibold text-muted-foreground uppercase">Bill discount</Label>
                    {ex.bill > 0 && <p className="text-sm text-muted-foreground">Already on this bill: −{rs(ex.bill)}</p>}
                    {form(billDisc, setBillDisc, "bill discount", !!billWhy && limit == null)}
                    <Why text={billWhy} />
                  </div>
                  {rewardItemId && <Input aria-label="Note for the loyalty reward" placeholder="Note for the reward (optional), e.g. the reward level" value={discountComment} onChange={e => setDiscountComment(e.target.value)} className="h-9 text-sm" />}
                  {p && "error" in p && <p className="text-sm text-destructive" role="alert">{p.error}</p>}
                </div>
              );
            })() : (
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-muted-foreground uppercase">Additional Staff Discount %</Label>
              <div className="flex items-center gap-2">
                <Input type="number" min="0" max="100" placeholder="0" value={discount} onChange={e => setDiscount(e.target.value)} className="h-9 w-24 text-center font-bold text-lg" />
                <span className="text-muted-foreground text-sm">% off the total</span>
              </div>
              {(parseFloat(discount) > 0 || !!rewardItemId) && (
                <Input placeholder="Reason (optional) — e.g. loyal customer, manager approved" value={discountComment} onChange={e => setDiscountComment(e.target.value)} className="h-8 text-sm" />
              )}
            </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-muted-foreground uppercase">Payment</Label>
                {computeBill().total >= 0.005 && (!splitOn
                  ? <button type="button" className="text-xs text-primary-text underline" onClick={startSplit}>Split payment</button>
                  : <button type="button" className="text-xs text-primary-text underline" onClick={() => { setSplitOn(false); setSplitRows([]); }}>One payment</button>)}
              </div>
              {computeBill().total < 0.005 && (
                <p className="text-sm rounded-md border border-green-200 bg-green-50 text-green-800 px-3 py-2">Nothing to pay: this bill is Rs 0. No payment method is needed, and no card fee applies.</p>
              )}
              {!splitOn && computeBill().total >= 0.005 && (
                <>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                    {PAY_MODES.map(m => (
                      <Button key={m.value} type="button" size="sm" variant={paymentMethod === m.value ? "default" : "outline"} className="h-9 px-1 text-xs" onClick={() => setPaymentMethod(m.value)}>
                        {m.short}
                      </Button>
                    ))}
                  </div>
                  {paymentMethod === "nabil_qr" && (
                    <div className="flex justify-center p-3 bg-white rounded-md border">
                      <img src="https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=NabilBankLHCCafe" alt="QR Payment" className="w-36 h-36" />
                    </div>
                  )}
                  {paymentMethod !== "cash" && paymentMethod !== "credit" && (
                    <Input placeholder="Reference (optional): transaction or slip no." value={payReference} onChange={e => setPayReference(e.target.value)} className="h-8 text-sm" />
                  )}
                </>
              )}
              {splitOn && computeBill().total >= 0.005 && (() => {
                const { total } = computeBill();
                const entered = round2(splitRows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0));
                const left = round2(total - entered);
                return (
                  <div className="space-y-2">
                    {splitRows.map((row, i) => (
                      <div key={i} className="flex gap-1.5 items-center">
                        <select className="h-8 rounded-md border border-input bg-background px-1.5 text-xs w-36 shrink-0" value={row.mode}
                          onChange={e => setSplitRows(rows => rows.map((r, j) => j === i ? { ...r, mode: e.target.value } : r))}>
                          {PAY_MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                        </select>
                        <Input type="number" min="0" step="0.01" placeholder="Amount" value={row.amount} className="h-8 text-sm w-24"
                          onChange={e => setSplitRows(rows => rows.map((r, j) => j === i ? { ...r, amount: e.target.value } : r))} />
                        <Input placeholder="Ref." value={row.reference} className="h-8 text-xs flex-1 min-w-0"
                          onChange={e => setSplitRows(rows => rows.map((r, j) => j === i ? { ...r, reference: e.target.value } : r))} />
                        {left > 0 && <Button type="button" size="sm" variant="ghost" className="h-8 px-1.5 text-xs" title="Put the rest here"
                          onClick={() => setSplitRows(rows => rows.map((r, j) => j === i ? { ...r, amount: String(round2((parseFloat(r.amount) || 0) + left)) } : r))}>+rest</Button>}
                        {splitRows.length > 1 && <Button type="button" size="sm" variant="ghost" className="h-8 px-1.5 text-destructive" onClick={() => setSplitRows(rows => rows.filter((_, j) => j !== i))}>×</Button>}
                      </div>
                    ))}
                    <div className="flex items-center justify-between text-xs">
                      {splitRows.length < 5
                        ? <button type="button" className="text-primary-text underline" onClick={() => setSplitRows(rows => [...rows, { mode: "cash", amount: left > 0 ? String(left) : "", reference: "" }])}>+ Add a part</button>
                        : <span />}
                      <span className={Math.abs(left) < 0.005 ? "text-green-700 font-medium" : "text-red-600 font-medium"}>
                        {Math.abs(left) < 0.005 ? `Adds up to ${rs(total)}` : left > 0 ? `${rs(left)} still to enter` : `${rs(-left)} too much`}
                      </span>
                    </div>
                  </div>
                );
              })()}
              {usesCredit && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 space-y-2 text-sm">
                  <p className="text-sm text-amber-900">Credit: the bill gets its invoice now, leaves Active Orders and goes on the customer's balance.</p>
                  {creditCustomer ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{creditCustomer.name}</span>
                      <button type="button" className="text-xs text-primary-text underline" onClick={() => { setCreditCustomer(null); searchCreditCustomers(""); }}>Change</button>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <Input autoFocus placeholder="Search a loyalty customer by name or phone…" value={creditQuery} className="h-8 text-sm bg-card"
                        onChange={e => { const v = e.target.value; setCreditQuery(v); clearTimeout((window as any).__credT); (window as any).__credT = setTimeout(() => searchCreditCustomers(v), 250); }} />
                      <div className="max-h-32 overflow-y-auto bg-card border rounded-md divide-y">
                        {creditResults.length === 0 && <p className="p-2 text-sm text-muted-foreground">Type to search the loyalty list.</p>}
                        {creditResults.map((c: any) => (
                          <button key={c.id} type="button" className="w-full text-left px-2 py-1.5 text-sm hover:bg-muted" onClick={() => setCreditCustomer({ id: c.id, name: c.name })}>
                            {c.name} <span className="text-xs text-muted-foreground">{c.phone}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {creditInfo && (
                    <p className="text-xs text-amber-900">
                      Balance now {rs(creditInfo.balance)}{creditInfo.creditLimit != null ? ` · limit ${rs(creditInfo.creditLimit)}` : " · no limit set"}
                      {creditInfo.overdue > 0 ? ` · ${rs(creditInfo.overdue)} overdue` : ""}
                    </p>
                  )}
                  {creditLimitNote && <p className="text-xs font-semibold text-red-700">{creditLimitNote}</p>}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t pt-4">
              <Label className="text-xs font-semibold text-muted-foreground uppercase">Bill Type</Label>
              {vatNow?.active
                ? <p className="text-sm rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">Tax invoice: VAT {vatPct}% is added to the bill. The tax invoice number is given when it is paid.</p>
                : <>
                  <Tabs value={billType} onValueChange={(v) => setBillType(v as "pan" | "vat")}>
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="pan">PAN Bill</TabsTrigger>
                      <TabsTrigger value="vat" disabled>VAT Bill</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <p className="text-xs text-muted-foreground">{vatEnabled ? "VAT has not started yet: print a PAN bill." : "VAT bills are stopped until LHC is VAT registered."}</p>
                </>}
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Other Party Name (opt.)</Label>
                  <Input value={otherPartyName} onChange={e => setOtherPartyName(e.target.value)} className="h-8 text-sm" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">PAN Number (opt.)</Label>
                  <Input value={otherPartyPan} onChange={e => setOtherPartyPan(e.target.value)} className="h-8 text-sm" />
                </div>
              </div>
              {billType === "vat" && !vatNow?.active && (
                <div className="space-y-1 mt-2">
                  <Label className="text-xs text-muted-foreground">Non-Taxable Amount (Rs., opt.)</Label>
                  <Input type="number" value={nonTaxableAmount} onChange={e => setNonTaxableAmount(e.target.value)} className="h-8 text-sm w-32" />
                </div>
              )}
            </div>
            </>}
            </>}

            <div className="bg-muted/30 rounded-md p-3 space-y-1 max-h-36 overflow-y-auto">
              {paymentModalOrder?.items?.map((item: any) => (
                <div key={item.id} className="flex justify-between text-sm">
                  <span>{item.quantity}× {item.menuItemName}</span>
                  <span>Rs. {parseFloat(String(item.subtotal)).toFixed(0)}</span>
                </div>
              ))}
            </div>
          </div>
          <DialogFooter className="gap-2 flex-wrap">
            <Button variant="outline" onClick={() => setPaymentModalOrder(null)}>Cancel</Button>
            <Button variant="outline" onClick={() => {
              const receipt = document.getElementById("order-receipt-preview");
              if (receipt) { printReceiptHtml(buildBillHtml()); return; }
              if (!receipt) return;
              const iframe = document.createElement("iframe");
              iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
              document.body.appendChild(iframe);
              const doc = iframe.contentWindow?.document;
              if (!doc) return;
              doc.open();
              doc.write(`<!DOCTYPE html><html><head><style>@page{margin:0}html,body{margin:0}body{font-family:monospace;font-size:12px;width:72mm;margin:0 auto;padding:0;color:black;background:white;}body>div{padding:8px 6px !important;}p{margin:2px 0;}.row{display:flex;justify-content:space-between;}</style></head><body>${printMark()}${buildBillHtml()}</body></html>`);
              doc.close();
              setTimeout(() => { iframe.contentWindow?.print(); setTimeout(() => document.body.removeChild(iframe), 1000); }, 500);
            }} className="gap-2" disabled={!paymentModalOrder}>
              <Printer className="w-4 h-4" /> Print Bill
            </Button>
            {!roomKind && !ncOn && <Why text={discProblem()} className="text-right" />}
            <Button onClick={handlePayment} disabled={paying || (!roomKind && !ncOn && !!discProblem()) || (roomKind ? !roomStayId || (roomKind === "breakfast" && !(parseInt(breakfasts) >= 1)) : ncOn ? !ncName.trim() : (usesCredit && !creditCustomer))}>{paying ? "Saving…" : roomKind === "extra" ? "Charge to room" : roomKind === "breakfast" ? "Bill breakfast to Sulimha" : ncOn ? "Record Complimentary (NC)" : usesCredit ? "Record Credit Sale" : computeBill().total < 0.005 ? "Settle Rs 0 bill" : "Mark Paid"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

            {/* Hidden receipt */}
      {paymentModalOrder && (
        <div id="order-receipt-preview" className="hidden">
          <div className="paper bg-white text-black p-5 font-mono text-sm">
            <div className="text-center mb-3 border-b-2 border-gray-800 pb-3">
              {/* <img src="/LHC_logo.png" alt="LHC Cafe" style={{ height: 48, margin: "0 auto 8px", display: "block" }} /> */}
              <h2 className="text-lg font-bold">Legendary House Cafe & Barista Coffee School</h2>
              <p className="text-xs">Sulimha Durbar, Pimbahal, Nepal</p>
              <p className="text-xs">PAN/VAT No: 194139113</p>
              {billType === "vat" && <p className="text-xs font-bold mt-1">TAX INVOICE (VAT)</p>}
            </div>
            <div className="mb-3 text-xs space-y-0.5">
              <p>Order #{paymentModalOrder.id}</p>
              {(paymentModalOrder as any).invoiceNumber && <p style={{ fontWeight: "bold" }}>Invoice No: {(paymentModalOrder as any).invoiceNumber}</p>}
              <p>{new Date().toLocaleString("en-US", { timeZone: "Asia/Kathmandu" })}</p>
              {paymentModalOrder.notes && <p>Notes: {paymentModalOrder.notes}</p>}
              {(paymentModalOrder as any).createdBy && <p>Staff: {(paymentModalOrder as any).createdBy}</p>}
              <p>Payment: {splitOn ? "Split" : modeLabel(paymentMethod)}</p>
              {otherPartyName && <p>Billed To: {otherPartyName}</p>}
              {otherPartyPan && <p>PAN: {otherPartyPan}</p>}
            </div>
            <div className="border-t border-b border-dashed border-gray-400 py-2 mb-3 space-y-1">
              {paymentModalOrder.items?.map((item: any) => (
                <div key={item.id} className="flex justify-between text-xs">
                  <span>{item.quantity}× {item.menuItemName}</span>
                  <span>Rs. {parseFloat(String(item.subtotal)).toFixed(0)}</span>
                </div>
              ))}
            </div>
            {(() => {
              const alreadyDiscounted = parseFloat(String(paymentModalOrder.totalAmount));
              const existingDiscount = parseFloat(String((paymentModalOrder as any).discountAmount ?? 0));
              const originalSubtotal = alreadyDiscounted + existingDiscount;
              const pct = parseFloat(discount) || 0;
              const rewardAmt = Math.min(rewardPriceOf(paymentModalOrder, rewardItemId), alreadyDiscounted);
              const additionalDiscAmt = round2((alreadyDiscounted - rewardAmt) * (pct / 100));
              const final = round2(alreadyDiscounted - rewardAmt - additionalDiscAmt);
              const rewardRow = rewardAmt > 0 ? <div className="flex justify-between text-xs mb-1 text-gray-600"><span>Loyalty reward</span><span>−Rs. {rewardAmt.toFixed(0)}</span></div> : null;

              if (billType === "vat") {
                const nonTaxable = Math.min(parseFloat(nonTaxableAmount) || 0, final);
                const taxable = final - nonTaxable;
                const vatAmount = round2(taxable * vatPct / 100);
                const grandTotal = final + vatAmount;
                return (
                  <>
                    {existingDiscount > 0 && <div className="flex justify-between text-xs mb-1"><span>Subtotal</span><span>Rs. {originalSubtotal.toFixed(0)}</span></div>}
                    {existingDiscount > 0 && <div className="flex justify-between text-xs mb-1 text-gray-600"><span>Loyalty discount</span><span>−Rs. {existingDiscount.toFixed(0)}</span></div>}
                    {rewardRow}{additionalDiscAmt > 0 && <div className="flex justify-between text-xs mb-1 text-gray-600"><span>Staff discount ({pct}%)</span><span>−Rs. {additionalDiscAmt.toFixed(0)}</span></div>}
                    <div className="border-t border-dashed border-gray-400 pt-2 mt-2 space-y-1">
                      {nonTaxable > 0 && <div className="flex justify-between text-xs"><span>Non-Taxable Sales</span><span>Rs. {nonTaxable.toFixed(2)}</span></div>}
                      <div className="flex justify-between text-xs"><span>Taxable Sales</span><span>Rs. {taxable.toFixed(2)}</span></div>
                      <div className="flex justify-between text-xs"><span>VAT @ 13%</span><span>Rs. {vatAmount.toFixed(2)}</span></div>
                      <div className="flex justify-between font-bold text-sm border-t border-gray-400 pt-1 mt-1"><span>GRAND TOTAL</span><span>Rs. {grandTotal.toFixed(2)}</span></div>
                    </div>
                  </>
                );
              }

              return (
                <>
                  {existingDiscount > 0 && <div className="flex justify-between text-xs mb-1"><span>Subtotal</span><span>Rs. {originalSubtotal.toFixed(0)}</span></div>}
                  {existingDiscount > 0 && <div className="flex justify-between text-xs mb-1 text-gray-600"><span>Loyalty discount</span><span>−Rs. {existingDiscount.toFixed(0)}</span></div>}
                  {rewardRow}{additionalDiscAmt > 0 && <div className="flex justify-between text-xs mb-1 text-gray-600"><span>Staff discount ({pct}%)</span><span>−Rs. {additionalDiscAmt.toFixed(0)}</span></div>}
                  <div className="flex justify-between font-bold"><span>TOTAL</span><span>Rs. {final.toFixed(0)}</span></div>
                </>
              );
            })()}
            <div className="text-center text-xs mt-4"><p>Thank you for visiting LHC!</p></div>
          </div>
        </div>
      )}
      <Dialog open={!!custDialog} onOpenChange={(o) => !o && setCustDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{custDialog?.order?.loyaltyCustomerId ? "Change customer" : "Add customer"}: Order #{custDialog?.order?.id}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <input
              autoFocus value={custQuery}
              onChange={e => { const v = e.target.value; setCustQuery(v); clearTimeout((window as any).__custT); (window as any).__custT = setTimeout(() => searchCustomers(v), 250); }}
              placeholder="Search a loyalty customer by name or phone…"
              className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
            />
            <div className="max-h-56 overflow-y-auto border rounded-md divide-y">
              {custResults.length === 0 && <p className="p-3 text-sm text-muted-foreground">{custLoading ? "Searching…" : "No customers found."}</p>}
              {custResults.map((c: any) => (
                <button key={c.id} type="button" onClick={() => setCustPick(c)} className={`w-full text-left px-3 py-2 text-sm hover:bg-muted ${custPick?.id === c.id ? "bg-muted font-medium" : ""}`}>
                  {c.name} <span className="text-xs text-muted-foreground">{c.phone}</span>
                </button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">To let the customer pay later, choose Credit when paying the bill.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCustDialog(null)}>Cancel</Button>
            <Button onClick={saveCustomer} disabled={!custPick || custSaving}>{custSaving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!removeDialog} onOpenChange={(o) => !o && setRemoveDialog(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Remove {removeDialog?.item?.menuItemName} — Order #{removeDialog?.order?.id}</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            {(removeDialog?.item?.quantity ?? 1) > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor="remove-qty">How many to remove (of {removeDialog?.item?.quantity})</Label>
                <Input id="remove-qty" type="number" inputMode="numeric" min={1} max={removeDialog?.item?.quantity} value={removeQty}
                  onChange={e => setRemoveQty(Math.min(removeDialog?.item?.quantity ?? 1, Math.max(1, parseInt(e.target.value) || 1)))} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Reason</Label>
              <div className="grid gap-1.5">
                {[...REMOVE_REASONS, "Other"].map(r => (
                  <Button key={r} type="button" size="sm" variant={removeReason === r ? "default" : "outline"} className="justify-start h-9" onClick={() => setRemoveReason(r)}>{r}</Button>
                ))}
              </div>
              {removeReason === "Other" && <Input autoFocus placeholder="Write the reason" value={removeOther} onChange={e => setRemoveOther(e.target.value)} aria-label="Other reason" />}
            </div>
            <div className="space-y-1.5">
              <Label>Was it already made?</Label>
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant={removeMade === false ? "default" : "outline"} onClick={() => setRemoveMade(false)}>No, put it back in stock</Button>
                <Button type="button" variant={removeMade === true ? "default" : "outline"} onClick={() => setRemoveMade(true)}>Yes, count it as waste</Button>
              </div>
              <p className="text-xs text-muted-foreground">{removeMade === null ? "No puts the ingredients back in stock. Yes keeps them used and records them as waste." : removeMade ? "The ingredients stay used and are recorded as waste." : "The ingredients go back into stock."}</p>
            </div>
            {removeDialog && <p className="text-sm">The bill goes down by <strong>Rs. {(parseFloat(String(removeDialog.item.unitPrice)) * removeQty).toFixed(0)}</strong>.</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveDialog(null)}>Keep it</Button>
            <Button variant="destructive" onClick={saveRemove} disabled={!removeWhy || removeMade === null || removeSaving}>{removeSaving ? "Removing…" : `Remove ${removeQty}`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!tableDialog} onOpenChange={(o) => !o && setTableDialog(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Change table — Order #{tableDialog?.order?.id}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-3">
            <p className="text-sm text-muted-foreground">
              Currently: <strong>{tableDialog?.order?.tableNumber ? (tableDialog.order.tableName || `Table ${tableDialog.order.tableNumber}`) : "Takeaway"}</strong>
            </p>
            <select value={newTableId} onChange={e => setNewTableId(e.target.value)} className="w-full h-9 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">Select the correct table…</option>
              <option value="none">Takeaway (no table)</option>
              {tableChoices.filter((t: any) => t.id !== tableDialog?.order?.tableId).map((t: any) => (
                <option key={t.id} value={String(t.id)}>{t.name ? `${t.name} (Table ${t.tableNumber})` : `Table ${t.tableNumber}`}</option>
              ))}
            </select>
            {(() => {
              if (!newTableId || newTableId === "none") return null;
              const bill = orders?.find((o: any) => o.tableId === parseInt(newTableId) && o.paymentStatus === "pending" && !o.isNc && o.orderStatus !== "cancelled" && o.id !== tableDialog?.order?.id);
              return bill ? (
                <p className="text-xs bg-amber-50 text-amber-800 border border-amber-200 rounded-md px-3 py-2">
                  That table already has an open bill (#{bill.id}). This order will be merged into it as new KOTs, and this order number will show as cancelled (merged).
                </p>
              ) : null;
            })()}
            <p className="text-sm text-muted-foreground">The bill, KOTs, Order Log and the customer's QR page all follow the new table. Paper KOTs already printed keep the old table, so reprint if needed.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTableDialog(null)}>Cancel</Button>
            <Button onClick={saveTableChange} disabled={!newTableId || tableSaving}>{tableSaving ? "Saving…" : "Change table"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!correctionOrder} onOpenChange={o => !o && setCorrectionOrder(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Add Correction — Order #{correctionOrder?.id}</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-sm text-muted-foreground">This order is paid and cannot be edited directly. A correction is recorded as a separate linked record referencing this order — the original is never modified.</p>
            <Tabs value={correctionType} onValueChange={(v) => setCorrectionType(v as "credit" | "debit")}>
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="credit">Credit (refund)</TabsTrigger>
                <TabsTrigger value="debit">Debit (extra charge)</TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="space-y-1">
              <Label className="text-xs">Amount (Rs.)</Label>
              <Input type="number" value={correctionAmount} onChange={e => setCorrectionAmount(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Reason *</Label>
              <Input value={correctionReason} onChange={e => setCorrectionReason(e.target.value)} placeholder="e.g. Item was wrong, customer complaint..." />
            </div>
            {correctionType === "credit" && <div className="space-y-1">
              <Label htmlFor="corr-refund" className="text-xs">How the refund went back</Label>
              <select id="corr-refund" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={correctionRefundFrom} onChange={e => setCorrectionRefundFrom(e.target.value as any)}>
                <option value="">No money refunded (bill on credit)</option>
                <optgroup label="Paid in cash">
                  <option value="drawer">Cash from today's drawer</option>
                  <option value="owner">Cash from the owner's pocket</option>
                </optgroup>
                <optgroup label="Paid by card or QR">
                  <option value="machine">On the card machine (or QR)</option>
                  <option value="bank:nabil">Bank transfer from Nabil</option>
                  <option value="bank:hbl">Bank transfer from HBL</option>
                </optgroup>
              </select>
              {correctionCardParts.length > 1 && (correctionRefundFrom === "machine" || correctionRefundFrom.startsWith("bank:")) && <>
                <Label htmlFor="corr-mode" className="text-xs">The bill's card or QR payment it goes back to</Label>
                <select id="corr-mode" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={correctionMode} onChange={e => setCorrectionMode(e.target.value)}>
                  <option value="">Choose…</option>
                  {correctionCardParts.map(p => <option key={p.mode} value={p.mode}>{p.label} (Rs. {p.left.toFixed(2)} left)</option>)}
                </select>
              </>}
            </div>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCorrectionOrder(null)}>Cancel</Button>
            <Button onClick={handleAddCorrection} disabled={correctionSaving || !correctionAmount || !correctionReason}>Save Correction</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {cancelPaid != null && <PaidBillCancel orderId={cancelPaid} onClose={() => setCancelPaid(null)} onDone={() => { setCancelPaid(null); queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() }); }} />}
    </div>
  );
}