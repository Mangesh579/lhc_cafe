import { Why } from "@/components/ui/why";
import { askConfirm } from "@/components/ui/ask";
import { nepalWall, bsDay, nepalToday } from "@/lib/bsDate";
import { useState, useEffect, useRef } from "react";
import {
  useListInventory,
  useDeleteInventoryItem,
  useAdjustInventory,
  useListMenuItems,
  getListInventoryQueryKey,
} from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { wasteSettingWords } from "@/lib/purchaseWaste";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogSection } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Edit2, Trash2, AlertCircle, RefreshCw, PackageX, Wrench, ClipboardList, Search, X, Layers, ShoppingCart } from "lucide-react";
import { format } from "date-fns";
import { useAuth } from "@/contexts/auth";
import { useAccess, type Dept as AccessDept } from "@/lib/access";
import { SearchableSelect } from "@/components/SearchableSelect";
import { DIRECT_CATEGORIES, PAYMENT_METHODS, uploadReceipt } from "@/lib/expenseApi";
import { loadXlsx, loadPdf } from "@/lib/exportLibs";
import { useLocation, useSearch } from "wouter";
import SupplierGapsBanner from "@/components/SupplierGapsBanner";
import { StockByDate, StockSummary, StockCounts } from "@/components/StockLedger";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const APIJSON = (path: string, method = "GET", body?: object) =>
  fetch(`${API_BASE}/api${path}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body ? JSON.stringify(body) : undefined }).then(r => r.ok ? r.json() : Promise.reject(r));

type Dept = AccessDept;
// small-hardening-2: Waste Log entries per page
const WASTE_PAGE = 100;

// ─── Kitchen / Drink toggle, reused across all four tabs ───────────────────────
// grams and millilitres: a price per kg or litre typed as a price per g or ml is 1,000 times too high
const smallUnit = (u: string): "g" | "ml" | null => { const x = u.trim().toLowerCase().replace(/\.$/, ""); return /^(g|gm|gms|gr|gram|grams)$/.test(x) ? "g" : /^(ml|millilitres?|milliliters?)$/.test(x) ? "ml" : null; };
const COST_CHECK = 50; // Rs. per g or ml above which the form asks (saffron is the dear one, and it still asks)

function DeptToggle({ value, onChange }: { value: Dept; onChange: (v: Dept) => void }) {
  const { sees } = useAccess(); // Build 10: only the department(s) the role may view
  if (!sees("kitchen") || !sees("drink")) return null;
  return (
    <div className="inline-flex rounded-md border p-0.5 bg-muted/30">
      <button
        onClick={() => onChange("kitchen")}
        className={`px-3 py-1.5 text-sm rounded transition-colors ${value === "kitchen" ? "bg-background shadow-sm font-medium" : "text-muted-foreground"}`}
      >
        Kitchen
      </button>
      <button
        onClick={() => onChange("drink")}
        className={`px-3 py-1.5 text-sm rounded transition-colors ${value === "drink" ? "bg-background shadow-sm font-medium" : "text-muted-foreground"}`}
      >
        Drink / Coffee
      </button>
    </div>
  );
}

// Build 18: "Set up buying packs": ingredients with no pack bought 3+ times, those the price check would stop most often first
function PackSetupCard({ onSetUp, canWrite, refreshKey }: { onSetUp: (id: number) => void; canWrite: (dept: string) => boolean; refreshKey: unknown }) {
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(true);
  // again after an ingredient is saved; not when the list first arrives (speed: that was a second, identical call on every open)
  const lastKey = useRef(refreshKey);
  useEffect(() => {
    const first = lastKey.current === undefined && refreshKey !== undefined; lastKey.current = refreshKey; // the list's first arrival
    if (first) return;
    APIJSON("/inventory/pack-suggestions").then(setRows).catch(() => setRows([]));
  }, [refreshKey]);
  if (!rows.length) return null;
  return (
    <Card><CardContent className="p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-sm">Set up buying packs</p>
        <Button size="sm" variant="ghost" onClick={() => setOpen(o => !o)} aria-expanded={open}>{open ? "Hide" : "Show"}</Button>
      </div>
      {open && <>
        <p className="text-sm text-muted-foreground">Bought often and without a pack. Give each the pack it comes in (a packet of 4, a box of 12) so a bill is typed in packs and the stock is counted right.</p>
        <ul className="divide-y text-sm">{rows.map(r => <li key={r.id} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
          <span>{r.name} <span className="text-muted-foreground">({r.unit}) · bought {r.bought} times{r.stopped ? ` · price far from the one before ${r.stopped} time${r.stopped > 1 ? "s" : ""}` : ""}</span></span>
          {canWrite(r.department) && <Button size="sm" variant="outline" onClick={() => onSetUp(r.id)}>Set the pack</Button>}
        </li>)}</ul>
      </>}
    </CardContent></Card>
  );
}

// ─── Ingredient Form Dialog ────────────────────────────────────────────────────
function IngredientDialog({ item, department, categories, open, onClose, onSaved }: { item?: any; department: Dept; categories: string[]; open: boolean; onClose: () => void; onSaved: () => void }) {
  const acc = useAccess(); // Build 11: moving needs "Move to the other department" on both departments
  const canMove = acc.can("ingredients_kitchen", "ingredients_move") && acc.can("ingredients_drinks", "ingredients_move");
  const [name, setName] = useState(item?.name ?? "");
  const [unit, setUnit] = useState(item?.unit ?? "grams");
  const [currentStock, setCurrentStock] = useState(item?.currentStock ? String(item.currentStock) : "0");
  const [minStock, setMinStock] = useState(item?.minStockLevel ? String(item.minStockLevel) : "");
  const [calories, setCalories] = useState(item?.caloriesPerUnit ? String(item.caloriesPerUnit) : "");
  const [category, setCategory] = useState(item?.category ?? "");
  const [dept, setDept] = useState<Dept>(item?.department ?? department); // the admin may move an ingredient filed under the wrong department
  const mayCost = acc.can(dept === "kitchen" ? "ingredients_kitchen" : "ingredients_drinks", "cost_set"); // Build 11 (the admin's by default)
  const [costPerUnit, setCostPerUnit] = useState(item?.costPerUnit != null ? String(parseFloat(String(item.costPerUnit))) : "");
  const madeCost = !!(item?.costCalculated || item?.hasRecipe); // fix-made-cost: a made-in-house ingredient's cost comes from its recipe
  const [buyPrice, setBuyPrice] = useState("");
  const [buyQty, setBuyQty] = useState("");
  // Build 16 / 20: where it comes from (made in-house and bought without a bill need no supplier; never both)
  const sourceOfItem = (i: any) => (i?.madeInHouse ? "made_in_house" : i?.boughtWithoutBill ? "bought_without_bill" : "suppliers");
  const [source, setSource] = useState<string>(sourceOfItem(item));
  // Build 20: trimming waste when received (applies to new bills only)
  const [wasteMode, setWasteMode] = useState<string>(item?.wasteMode ?? "none");
  const [wastePercent, setWastePercent] = useState(item?.wastePercent != null ? String(parseFloat(String(item.wastePercent))) : "");
  const [wastePerPiece, setWastePerPiece] = useState(item?.wastePerPiece != null ? String(parseFloat(String(item.wastePerPiece))) : "");
  // Build 18: the pack it is usually bought in (purchase lines are then entered in packs; stock stays in the unit)
  const [packName, setPackName] = useState(item?.packName ?? "");
  const [packSize, setPackSize] = useState(item?.packSize != null ? String(parseFloat(String(item.packSize))) : "");
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (open) {
      setName(item?.name ?? ""); setUnit(item?.unit ?? "grams");
      setCurrentStock(item?.currentStock ? String(parseFloat(String(item.currentStock))) : "0");
      setMinStock(item?.minStockLevel ? String(parseFloat(String(item.minStockLevel))) : "");
      setCalories(item?.caloriesPerUnit ? String(parseFloat(String(item.caloriesPerUnit))) : "");
      setCategory(item?.category ?? ""); setDept(item?.department ?? department);
      setCostPerUnit(item?.costPerUnit != null ? String(parseFloat(String(item.costPerUnit))) : "");
      setBuyPrice(""); setBuyQty(""); setSource(sourceOfItem(item));
      setWasteMode(item?.wasteMode ?? "none");
      setWastePercent(item?.wastePercent != null ? String(parseFloat(String(item.wastePercent))) : "");
      setWastePerPiece(item?.wastePerPiece != null ? String(parseFloat(String(item.wastePerPiece))) : "");
      setPackName(item?.packName ?? ""); setPackSize(item?.packSize != null ? String(parseFloat(String(item.packSize))) : "");
    }
  }, [open, item]);

  const handleSave = async () => {
    if (!name || !unit) { toast({ title: "Name and unit are required", variant: "destructive" }); return; }
    if (!!packName.trim() !== !!packSize.trim()) { toast({ title: "Buying pack", description: "Give both the pack's name and how many are in one, or leave both empty.", variant: "destructive" }); return; }
    if (wasteError) { toast({ title: "Waste when received", description: wasteError, variant: "destructive" }); return; }
    // app scan 2026-12-06: Milk was saved at Rs. 120 per ml (a litre price), and costs and NC bills came out 1,000 times too high
    const cpu = parseFloat(costPerUnit);
    if (mayCost && !madeCost && smallUnit(unit) && cpu > COST_CHECK && !(await askConfirm({ title: "Check the cost per unit", body: `Rs. ${cpu} per ${unit} is Rs. ${(cpu * 1000).toLocaleString("en-IN")} per ${smallUnit(unit) === "ml" ? "litre" : "kg"}.`, confirm: "Save ingredient", cancel: "Change the cost" }))) return;
    setLoading(true);
    const data: any = {
      name, unit, currentStock: parseFloat(currentStock) || 0,
      minStockLevel: minStock ? parseFloat(minStock) : undefined,
      caloriesPerUnit: calories ? parseFloat(calories) : undefined,
      category: category.trim(),
      costPerUnit: mayCost && !madeCost ? (costPerUnit.trim() === "" ? null : parseFloat(costPerUnit)) : undefined,
      department: item ? dept : department,
      packName: packName.trim() || null, packSize: packSize.trim() ? parseFloat(packSize) : null,
      source, wasteMode, wastePercent: wasteMode === "percent" ? parseFloat(wastePercent) : null, wastePerPiece: wasteMode === "per_piece" ? parseFloat(wastePerPiece) : null,
    };
    if (item && dept !== item.department && !(await askConfirm({ title: `Move ${name} to ${dept === "kitchen" ? "Kitchen" : "Drink / Coffee"}?`, body: `Its stock and history move with it; it will be saved as "${dept === "kitchen" ? "K" : "D"} ${name.replace(/^[KD]\s+/, "")}".`, confirm: "Move ingredient", cancel: "Keep it where it is" }))) { setLoading(false); return; }
    try {
      const saved = item ? await APIJSON(`/inventory/${item.id}`, "PATCH", data) : await APIJSON(`/inventory`, "POST", data);
      toast({ title: item ? "Item updated" : "Item added", ...((saved as any)?.costNote ? { description: (saved as any).costNote } : {}) }); onSaved(); onClose();
    } catch (err: any) { toast({ title: "Error", description: err?.error ?? "Failed to save", variant: "destructive" }); }
    finally { setLoading(false); }
  };

    const exportLogRange = async (rows: any[], from: string, to: string, headers: string[], mapRow: (r: any) => any[], filenamePrefix: string, format: "csv" | "excel" | "pdf") => {
    const XLSX = await loadXlsx();
    const { jsPDF, autoTable } = await loadPdf();
    const fromD = from ? new Date(from) : null;
    const toD = to ? new Date(to) : null;
    if (toD) toD.setHours(23, 59, 59, 999);
    const filtered = rows.filter(r => {
      const d = new Date(r.createdAt);
      if (fromD && d < fromD) return false;
      if (toD && d > toD) return false;
      return true;
    });
    const rangeLabel = from || to ? `${from || "start"}_to_${to || "now"}` : "all";
    if (format === "csv") {
      const csv = [headers, ...filtered.map(mapRow)].map(r => r.map((c: any) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `${filenamePrefix}-${rangeLabel}.csv`; a.click();
      URL.revokeObjectURL(url);
    } else if (format === "excel") {
      const ws = XLSX.utils.aoa_to_sheet([headers, ...filtered.map(mapRow)]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Log");
      XLSX.writeFile(wb, `${filenamePrefix}-${rangeLabel}.xlsx`);
    } else {
      const doc = new jsPDF();
      doc.setFontSize(14);
      doc.text(`LHC Cafe — ${filenamePrefix}`, 14, 15);
      autoTable(doc, { startY: 22, head: [headers], body: filtered.map(mapRow), styles: { fontSize: 8 } });
      doc.save(`${filenamePrefix}-${rangeLabel}.pdf`);
    }
  };

  const UNITS = ["grams", "kg", "ml", "liters", "pieces", "cups", "tbsp", "tsp", "boxes", "bags"];
  const wp = parseFloat(wastePercent), wpp = parseFloat(wastePerPiece);
  const wasteError = wasteMode === "percent" && !(wp > 0 && wp < 100) ? "Enter the percent lost, above 0 and below 100."
    : wasteMode === "per_piece" && !(wpp > 0) ? `Enter how much one piece loses, in ${unit}, above 0.` : null;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{item ? "Edit Ingredient" : `Add ${department === "kitchen" ? "Kitchen" : "Drink/Coffee"} Ingredient`}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-4 py-2">
          <DialogSection>The ingredient</DialogSection>
          <div className="col-span-2 space-y-1"><Label htmlFor="ing-name">Name *</Label><Input id="ing-name" value={name} onChange={e => setName(e.target.value)} placeholder="Espresso Beans" /><p className="text-xs text-muted-foreground">Will be saved as "{(item ? dept : department) === "kitchen" ? "K" : "D"} {name.replace(/^[KD]\s+/, "") || "…"}"</p></div>
          <div className="space-y-1">
            <Label htmlFor="ing-unit">Unit *</Label>
            <Select value={unit} onValueChange={setUnit}>
              <SelectTrigger id="ing-unit"><SelectValue /></SelectTrigger>
              <SelectContent>{UNITS.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">The unit stock and recipes are counted in.</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ing-category">Category</Label>
            <Input id="ing-category" list={`ing-cats-${department}`} value={category} onChange={e => setCategory(e.target.value)} placeholder={department === "kitchen" ? "e.g. Vegetables, Dairy, Spices…" : "e.g. Coffee Beans, Milk, Syrups…"} />
            <datalist id={`ing-cats-${department}`}>{categories.map(c => <option key={c} value={c} />)}</datalist>
          </div>
          <p className="col-span-2 -mt-2 text-sm text-muted-foreground">Category: pick an existing one or type a new one. Kitchen and Drink / Coffee keep separate categories.</p>
          {item && canMove && <div className="col-span-2 space-y-1">
            <Label htmlFor="ing-dept">Department</Label>
            <select id="ing-dept" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={dept} onChange={e => setDept(e.target.value as Dept)}>
              <option value="kitchen">Kitchen</option><option value="drink">Drink / Coffee</option></select>
            <p className="text-sm text-muted-foreground">Only to correct an ingredient filed under the wrong department.</p>
          </div>}
          <fieldset className="col-span-2 space-y-1">
            <legend className="text-sm font-medium">Where it comes from</legend>
            {([["suppliers", "Bought from suppliers (with a bill)"], ["bought_without_bill", "Bought without a bill (market / petty cash)"], ["made_in_house", "Made in-house (made here from other ingredients)"]] as const).map(([v, label]) =>
              <label key={v} className="flex min-h-10 items-center gap-2 text-sm">
                <input type="radio" name="ing-source" className="h-4 w-4" value={v} checked={source === v} disabled={!!item?.hasRecipe && v !== "made_in_house"} onChange={() => setSource(v)} />{label}
              </label>)}
            <p className="text-xs text-muted-foreground">{item?.hasRecipe ? "It has a recipe, so it stays made in-house. Remove its recipe first to mark it as bought." : "The last two need no supplier: they are left out of \"No supplier linked\"."}</p>
          </fieldset>

          <DialogSection>Stock</DialogSection>
          <div className="space-y-1"><Label htmlFor="ing-stock">Current stock ({unit})</Label><Input id="ing-stock" type="number" value={currentStock} onChange={e => setCurrentStock(e.target.value)} disabled={!!item && user?.role !== "admin"} />{!!item && user?.role !== "admin" && <p className="text-sm text-muted-foreground">Only the admin changes it here. Use "Adjust" on the list to change stock.</p>}</div>
          <div className="space-y-1"><Label htmlFor="ing-min">Warn below ({unit})</Label><Input id="ing-min" type="number" value={minStock} onChange={e => setMinStock(e.target.value)} placeholder="e.g. 2" /><p className="text-sm text-muted-foreground">Shown as low stock under this amount.</p></div>
          <div className="space-y-1"><Label htmlFor="ing-cal">Calories per {unit}</Label><Input id="ing-cal" type="number" value={calories} onChange={e => setCalories(e.target.value)} placeholder="kcal" /></div>

          <DialogSection>Buying</DialogSection>
          <div className="col-span-2 space-y-1">
            <Label>Buying pack <span className="text-xs font-normal text-muted-foreground">(optional)</span></Label>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>Bought in</span>
              <Input aria-label="Pack name" className="h-9 w-28" value={packName} onChange={e => setPackName(e.target.value)} placeholder="packet" />
              <span>of</span>
              <Input aria-label={`${unit} in one pack`} type="number" min="0" step="any" className="h-9 w-20" value={packSize} onChange={e => setPackSize(e.target.value)} placeholder="4" />
              <span>{unit}</span>
            </div>
            <p className="text-sm text-muted-foreground">Purchases are then entered in {packName.trim() ? `${packName.trim()}s` : "packs"}; stock, recipes and costs stay in {unit}.</p>
          </div>

          <DialogSection>Waste when received</DialogSection>
          <fieldset className="col-span-2 space-y-1">
            <legend className="sr-only">Waste when received</legend>
            <p className="text-sm text-muted-foreground">Some of what is bought is trimmed away before it can be used (stalks, peel, outer leaves). The bill keeps what was bought; stock gets what is left, and the cost per {unit} is worked out on what is left. Applies to new bills only.</p>
            {([["none", "No waste"], ["percent", "A percent of what is bought"], ["per_piece", "A fixed amount per piece"]] as const).map(([v, label]) =>
              <label key={v} className="flex min-h-10 items-center gap-2 text-sm">
                <input type="radio" name="ing-waste" className="h-4 w-4" value={v} checked={wasteMode === v} onChange={() => setWasteMode(v)} />{label}
              </label>)}
            {wasteMode === "percent" && <div className="flex flex-wrap items-center gap-2 text-sm">
              <Label htmlFor="ing-waste-pct">Lost</Label>
              <Input id="ing-waste-pct" type="number" min="0" max="99.99" step="any" className="h-10 w-24" value={wastePercent} onChange={e => setWastePercent(e.target.value)} placeholder="2" /><span>%</span>
              <p className="basis-full text-sm text-muted-foreground">Example: 2% of 5000 {unit} bought = 100 {unit} of waste, 4900 {unit} added to stock.</p>
            </div>}
            {wasteMode === "per_piece" && <div className="flex flex-wrap items-center gap-2 text-sm">
              <Label htmlFor="ing-waste-piece">Each piece loses</Label>
              <Input id="ing-waste-piece" type="number" min="0" step="any" className="h-10 w-24" value={wastePerPiece} onChange={e => setWastePerPiece(e.target.value)} placeholder="10" /><span>{unit}</span>
              <p className="basis-full text-sm text-muted-foreground">Purchases then ask for the pieces counted. Example: 8 pieces x 10 {unit} = 80 {unit} of waste on 5000 {unit} bought, 4920 {unit} added to stock.</p>
            </div>}
            {wasteError && <p className="text-xs text-red-700">{wasteError}</p>}
          </fieldset>

          {mayCost && <DialogSection>Cost</DialogSection>}
          <div className="col-span-2 space-y-1" style={{ display: mayCost ? "block" : "none" }}>
            <Label htmlFor="ing-cost">Cost per {unit} (Rs.) <span className="text-xs font-normal text-muted-foreground">— admin only, used for profit</span></Label>
            {madeCost ? <>
              <Input id="ing-cost" readOnly aria-describedby="ing-cost-made" className="bg-muted" value={item?.costPerUnit != null ? String(parseFloat(String(item.costPerUnit))) : ""} placeholder="Not worked out yet" />
              <p id="ing-cost-made" className="text-sm text-muted-foreground">Calculated from its recipe</p>
              {item?.costIncomplete && <p className="text-sm text-red-700" role="status">Cost incomplete: missing cost for {item.missingCostPart}</p>}
            </> : <>
            <Input id="ing-cost" type="number" step="any" value={costPerUnit} onChange={e => setCostPerUnit(e.target.value)} placeholder="e.g. 1 for Rs. 1 per gram" />
            {smallUnit(unit) && parseFloat(costPerUnit) > 0 && (
              <p className={`text-xs ${parseFloat(costPerUnit) > COST_CHECK ? "text-red-700 font-medium" : "text-muted-foreground"}`}>
                = Rs. {(parseFloat(costPerUnit) * 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} per {smallUnit(unit) === "ml" ? "litre" : "kg"}{parseFloat(costPerUnit) > COST_CHECK ? ". Is that right? A price per kg or litre goes in \"or bought\" below." : ""}
              </p>
            )}
            <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
              <span>or bought</span>
              <Input type="number" aria-label="Price paid (Rs.)" className="h-8 w-24" placeholder="Rs." value={buyPrice} onChange={e => { setBuyPrice(e.target.value); const p = parseFloat(e.target.value), q = parseFloat(buyQty); if (p > 0 && q > 0) setCostPerUnit(String(Math.round((p / q) * 10000) / 10000)); }} />
              <span>for</span>
              <Input type="number" aria-label={`Quantity bought (${unit})`} className="h-8 w-24" placeholder="qty" value={buyQty} onChange={e => { setBuyQty(e.target.value); const p = parseFloat(buyPrice), q = parseFloat(e.target.value); if (p > 0 && q > 0) setCostPerUnit(String(Math.round((p / q) * 10000) / 10000)); }} />
              <span>{unit}</span>
            </div>
            <p className="text-sm text-muted-foreground">Example: Rs. 500 for 500 grams fills in Rs. 1 per gram. Sauces made from other ingredients are costed from their components, so leave their cost empty.</p>
            </>}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={loading}>{loading ? "Saving..." : item ? "Save ingredient" : "Add ingredient"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Equipment Dialog ─────────────────────────────────────────────────────────
function EquipmentDialog({ eq, department, open, onClose, onSaved }: { eq?: any; department: Dept; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(eq?.name ?? "");
  const [description, setDescription] = useState(eq?.description ?? "");
  const [purchaseDate, setPurchaseDate] = useState(eq?.purchaseDate ?? "");
  const [quantity, setQuantity] = useState(eq?.quantity != null ? String(eq.quantity) : "1");
  const [unitPrice, setUnitPrice] = useState(eq?.unitPrice ? String(eq.unitPrice) : "");
  const [condition, setCondition] = useState(eq?.condition ?? "good");
  const [notes, setNotes] = useState(eq?.notes ?? "");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (open) {
      setName(eq?.name ?? ""); setDescription(eq?.description ?? "");
      setPurchaseDate(eq?.purchaseDate ?? "");
      setQuantity(eq?.quantity != null ? String(eq.quantity) : "1");
      setUnitPrice(eq?.unitPrice ? String(eq.unitPrice) : "");
      setCondition(eq?.condition ?? "good"); setNotes(eq?.notes ?? "");
    }
  }, [open, eq]);

  const totalPrice = (parseFloat(quantity) || 0) * (parseFloat(unitPrice) || 0);

  const handleSave = async () => {
    if (!name) { toast({ title: "Name required", variant: "destructive" }); return; }
    setLoading(true);
    try {
      const body: any = {
        name, description: description || undefined,
        purchaseDate: purchaseDate || undefined,
        quantity: quantity ? parseInt(quantity) : 1,
        unitPrice: unitPrice ? parseFloat(unitPrice) : undefined,
        condition, notes: notes || undefined,
        department,
      };
      if (eq) await APIJSON(`/equipment/${eq.id}`, "PATCH", body);
      else await APIJSON(`/equipment`, "POST", body);
      toast({ title: eq ? "Equipment updated" : "Equipment added" }); onSaved(); onClose();
    } catch (err: any) { toast({ title: "Error", description: err?.error ?? "Failed to save", variant: "destructive" }); }
    finally { setLoading(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{eq ? "Edit Equipment" : `Add ${department === "kitchen" ? "Kitchen" : "Drink/Coffee"} Equipment`}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-4 py-4">
          <div className="col-span-2 space-y-1"><Label>Name *</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="Espresso Machine" /><p className="text-xs text-muted-foreground">Will be saved as "{department === "kitchen" ? "K" : "D"} {name || "…"}"</p></div>
          <div className="space-y-1"><Label>Purchase Date</Label><Input type="date" value={purchaseDate} onChange={e => setPurchaseDate(e.target.value)} /></div>
          <div className="space-y-1">
            <Label>Condition</Label>
            <Select value={condition} onValueChange={setCondition}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="good">Good</SelectItem>
                <SelectItem value="fair">Fair</SelectItem>
                <SelectItem value="poor">Poor</SelectItem>
                <SelectItem value="broken">Broken</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Quantity</Label><Input type="number" value={quantity} onChange={e => setQuantity(e.target.value)} /></div>
          <div className="space-y-1"><Label>Unit Price (Rs.)</Label><Input type="number" value={unitPrice} onChange={e => setUnitPrice(e.target.value)} placeholder="Per item" /></div>
          <div className="col-span-2 p-2 bg-muted/40 rounded-md text-sm">
            Total: <span className="font-bold text-primary-text">Rs. {totalPrice.toFixed(0)}</span>
            <span className="text-muted-foreground ml-1">({quantity || 0} × Rs. {unitPrice || 0})</span>
          </div>
          <div className="col-span-2 space-y-1"><Label>Description / Notes</Label><Textarea value={notes || description} onChange={e => setNotes(e.target.value)} className="resize-none h-20" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={loading}>{loading ? "Saving..." : eq ? "Save equipment" : "Add equipment"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Waste Form Dialog ────────────────────────────────────────────────────────
function WasteDialog({ inventory, menuItems, equipment, department, open, onClose, onSaved }: { inventory: any[]; menuItems: any[]; equipment: any[]; department: Dept; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [invItemId, setInvItemId] = useState("");
  const [menuItemId, setMenuItemId] = useState("");
  const [equipmentItemId, setEquipmentItemId] = useState("");
  const [itemName, setItemName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("");
  const [reason, setReason] = useState("");
  const [wasteValue, setWasteValue] = useState("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const deptInventory = inventory.filter(i => i.department === department);
  const deptEquipment = equipment.filter(e => e.department === department);

  const handleInvChange = (id: string) => {
    const val = id === "none" ? "" : id;
    setInvItemId(val); setMenuItemId(""); setEquipmentItemId("");
    if (val) {
      const inv = deptInventory.find(i => i.id.toString() === val);
      if (inv) { setItemName(inv.name); setUnit(inv.unit); }
    } else { setItemName(""); setUnit(""); }
  };

  const handleMenuChange = (id: string) => {
    const val = id === "none" ? "" : id;
    setMenuItemId(val); setInvItemId(""); setEquipmentItemId("");
    if (val) {
      const m = menuItems.find(i => i.id.toString() === val);
      if (m) { setItemName(m.name); setUnit("serving"); }
    } else { setItemName(""); setUnit(""); }
  };

  const handleEquipmentChange = (id: string) => {
    const val = id === "none" ? "" : id;
    setEquipmentItemId(val); setInvItemId(""); setMenuItemId("");
    if (val) {
      const e = deptEquipment.find(i => i.id.toString() === val);
      if (e) {
        setItemName(e.name);
        setUnit("pieces");
        if (e.unitPrice) setWasteValue(String(parseFloat(e.unitPrice)));
      }
    } else { setItemName(""); setUnit(""); setWasteValue(""); }
  };

  const selectedEquipment = deptEquipment.find(e => e.id.toString() === equipmentItemId);

  const handleSave = async () => {
    if (!itemName || !quantity || !unit || !reason) { toast({ title: "Fill all required fields", variant: "destructive" }); return; }
    setLoading(true);
    try {
      await APIJSON(`/waste`, "POST", {
        inventoryItemId: invItemId ? parseInt(invItemId) : undefined,
        menuItemId: menuItemId ? parseInt(menuItemId) : undefined,
        equipmentItemId: equipmentItemId ? parseInt(equipmentItemId) : undefined,
        itemName, quantity: parseFloat(quantity), unit, reason, wasteValue: wasteValue ? parseFloat(wasteValue) : 0,
        department,
      });
      toast({ title: "Waste logged" });
      setInvItemId(""); setMenuItemId(""); setEquipmentItemId(""); setItemName(""); setQuantity(""); setUnit(""); setReason(""); setWasteValue("");
      onSaved(); onClose();
    } catch (err: any) { toast({ title: "Error", description: err?.error ?? "Failed to log waste", variant: "destructive" }); }
    finally { setLoading(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Log {department === "kitchen" ? "Kitchen" : "Drink/Coffee"} Waste</DialogTitle></DialogHeader>
        <div className="space-y-4 py-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>Ingredient</Label>
              <Select value={invItemId || "none"} onValueChange={handleInvChange}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent className="max-h-[300px] overflow-y-auto">
                  <SelectItem value="none">None</SelectItem>
                  {deptInventory.map(i => <SelectItem key={i.id} value={String(i.id)}>{i.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Menu Item</Label>
              <Select value={menuItemId || "none"} onValueChange={handleMenuChange}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent className="max-h-[300px] overflow-y-auto">
                  <SelectItem value="none">None</SelectItem>
                  {menuItems.map(i => <SelectItem key={i.id} value={String(i.id)}>{i.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Equipment</Label>
              <Select value={equipmentItemId || "none"} onValueChange={handleEquipmentChange}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent className="max-h-[300px] overflow-y-auto">
                  <SelectItem value="none">None</SelectItem>
                  {deptEquipment.map(e => <SelectItem key={e.id} value={String(e.id)}>{e.name} ({e.quantity ?? 1} in stock)</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {selectedEquipment && (
            <div className="text-xs bg-amber-50 text-amber-800 border border-amber-200 rounded-md px-3 py-2">
              Damaging this will reduce stock from <strong>{selectedEquipment.quantity ?? 1}</strong> units. Unit price: Rs. {selectedEquipment.unitPrice ? parseFloat(selectedEquipment.unitPrice).toFixed(0) : "—"}
            </div>
          )}

          <div className="space-y-1"><Label>Item Name *</Label><Input value={itemName} onChange={e => setItemName(e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label>Quantity *</Label><Input type="number" value={quantity} onChange={e => setQuantity(e.target.value)} /></div>
            <div className="space-y-1"><Label>Unit *</Label><Input value={unit} onChange={e => setUnit(e.target.value)} placeholder="grams, ml, pieces..." /></div>
          </div>
          <div className="space-y-1"><Label>Reason *</Label><Input value={reason} onChange={e => setReason(e.target.value)} placeholder="Expired, Spillage, Broken, Dropped..." /></div>
          <div className="space-y-1">
            <Label>Estimated Value (Rs.)</Label>
            <Input type="number" value={wasteValue} onChange={e => setWasteValue(e.target.value)} placeholder={selectedEquipment ? "Auto-calculated from unit price × qty" : undefined} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={loading}>Log Waste</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
// ─── Components Dialog (ingredient made of other ingredients) ──────────────────
function ComponentsDialog({ item, inventory, open, onClose, onSaved, canEdit }: { item?: any; inventory: any[]; open: boolean; onClose: () => void; onSaved: () => void; canEdit: boolean }) {
  const [rows, setRows] = useState<{ childItemId: number; quantity: string }[]>([]);
  const [batchYield, setBatchYield] = useState("1");
  const [newChild, setNewChild] = useState("");
  const [newQty, setNewQty] = useState("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (!open || !item) return;
    setBatchYield(item.batchYield ? String(parseFloat(String(item.batchYield))) : "1");
    setNewChild(""); setNewQty("");
    APIJSON("/inventory/components")
      .then((all: any[]) => setRows((Array.isArray(all) ? all : []).filter(c => c.parentItemId === item.id).map(c => ({ childItemId: c.childItemId, quantity: String(parseFloat(String(c.quantity))) }))))
      .catch(() => setRows([]));
  }, [open, item]);

  const findItem = (id: number) => inventory.find(i => i.id === id);
  const yieldNum = parseFloat(batchYield) || 1;
  const totalCal = rows.reduce((s, r) => s + (parseFloat(String(findItem(r.childItemId)?.caloriesPerUnit ?? 0)) || 0) * (parseFloat(r.quantity) || 0), 0);

  const addRow = () => {
    if (!newChild || !(parseFloat(newQty) > 0)) { toast({ title: "Pick an ingredient and enter a quantity above 0", variant: "destructive" }); return; }
    setRows(prev => [...prev, { childItemId: parseInt(newChild), quantity: newQty }]);
    setNewChild(""); setNewQty("");
  };

  const handleSave = async () => {
    setLoading(true);
    try {
      await APIJSON(`/inventory/${item.id}/components`, "PUT", {
        batchYield: parseFloat(batchYield) || 1,
        components: rows.map(r => ({ childItemId: r.childItemId, quantity: parseFloat(r.quantity) })),
      });
      toast({ title: rows.length ? "Components saved" : "Components cleared" });
      onSaved(); onClose();
    } catch (err: any) {
      const d = await err?.json?.().catch(() => null);
      toast({ title: "Error", description: d?.error ?? "Failed to save", variant: "destructive" });
    } finally { setLoading(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Components — {item?.name}</DialogTitle></DialogHeader>
        <div className="space-y-4 py-2">
          <p className="text-sm text-muted-foreground">List what goes into making this ingredient (for example a sauce). When a menu item uses it, these components are deducted from stock instead, and each one appears in the Stock Log under that order.</p>
          <div className="flex items-center gap-2">
            <Label className="text-sm shrink-0">This recipe makes</Label>
            <Input type="number" value={batchYield} onChange={e => setBatchYield(e.target.value)} className="w-24 h-8" disabled={!canEdit} />
            <span className="text-sm text-muted-foreground">{item?.unit}</span>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {rows.length === 0 && <p className="text-sm text-muted-foreground text-center py-3">No components — this is a basic ingredient.</p>}
            {rows.map((r, idx) => {
              const child = findItem(r.childItemId);
              return (
                <div key={r.childItemId} className="flex items-center gap-2 bg-muted/30 px-3 py-2 rounded-md">
                  <span className="flex-1 text-sm font-medium truncate">{child?.name ?? `#${r.childItemId}`}</span>
                  <Input type="number" value={r.quantity} disabled={!canEdit} onChange={e => setRows(prev => prev.map((x, i) => i === idx ? { ...x, quantity: e.target.value } : x))} className="w-24 h-8" />
                  <span className="text-xs text-muted-foreground w-12">{child?.unit}</span>
                  {canEdit && <Button aria-label="Delete" variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => setRows(prev => prev.filter((_, i) => i !== idx))}><Trash2 className="w-3.5 h-3.5" /></Button>}
                </div>
              );
            })}
          </div>
          {rows.length > 0 && totalCal > 0 && (
            <div className="text-sm text-muted-foreground bg-muted/20 rounded px-3 py-2">Calories per {item?.unit}: ~{(totalCal / yieldNum).toFixed(2)} kcal (calculated from components)</div>
          )}
          {canEdit && (
            <div className="border-t pt-4 space-y-2">
              <p className="text-sm font-semibold">Add Component</p>
              <SearchableSelect
                value={newChild}
                onChange={setNewChild}
                placeholder="Type to search ingredients…"
                options={inventory.filter(i => i.id !== item?.id && !rows.find(r => r.childItemId === i.id)).map(i => ({ value: String(i.id), label: `${i.name} (${i.unit})${i.category ? " · " + i.category : ""}` }))}
              />
              <div className="flex gap-2">
                <Input type="number" placeholder="Quantity" value={newQty} onChange={e => setNewQty(e.target.value)} />
                <Button onClick={addRow} className="gap-1"><Plus className="w-4 h-4" /> Add</Button>
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{canEdit ? "Cancel" : "Close"}</Button>
          {canEdit && <Button onClick={handleSave} disabled={loading}>Save</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Inventory() {
  const { user } = useAuth();
  const role = user?.role as string | undefined;
  // Build 10: kitchen and drinks are separate areas in the grid (stock to view, count and request; ingredients, waste and
  // equipment to add and edit), so the department rule is the grid's, not the role's
  const { writes, homeDept, requestDepts, can } = useAccess();
  // Build 11: the stock and ingredients pages' own actions, for an item's department
  const areaOf = (family: "stock" | "ingredients", d: string) => `${family}_${d === "kitchen" ? "kitchen" : "drinks"}`;
  const directAdjust = (d: string) => can(areaOf("stock", d), "stock_direct_adjust");
  const canDelete = (d: string) => can(areaOf("ingredients", d), "delete");
  const canWriteKitchen = writes("kitchen");
  const canWriteDrink = writes("drink");

  const { data: inventory = [], isLoading, refetch } = useListInventory();
  const { data: allMenuItems = [] } = useListMenuItems();
  const menuItems = allMenuItems.filter(i => !(i as any).retiredAt); // 031: retired items are off the menu
  const deleteMut = useDeleteInventoryItem();
  const adjustMut = useAdjustInventory();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [usageMap, setUsageMap] = useState<Record<number, { id: number; name: string; isAvailable: boolean }[]>>({});

  const [ingredientDept, setIngredientDept] = useState<Dept>(homeDept);
  const [equipmentDept, setEquipmentDept] = useState<Dept>(homeDept);
  const [wasteDept, setWasteDept] = useState<Dept>(homeDept);
  const [logDept, setLogDept] = useState<Dept>(homeDept);

  const loadUsageMap = async () => {
    try {
      const data = await APIJSON("/inventory/usage-map");
      setUsageMap(data ?? {});
    } catch { /* non-critical */ }
  };

  const loadComponents = async () => {
    try {
      const data = await APIJSON("/inventory/components");
      const map: Record<number, any[]> = {};
      for (const c of (Array.isArray(data) ? data : [])) {
        if (!map[c.parentItemId]) map[c.parentItemId] = [];
        map[c.parentItemId].push(c);
      }
      setCompMap(map);
    } catch { /* non-critical */ }
  };

  useEffect(() => { loadUsageMap(); loadComponents(); }, []);

  const toggleMenuItemAvailability = async (menuItemId: number, current: boolean) => {
    try {
      await APIJSON(`/menu-items/${menuItemId}`, "PATCH", { isAvailable: !current });
      toast({ title: `Item ${!current ? "enabled" : "disabled"}` });
      await loadUsageMap();
      qc.invalidateQueries({ queryKey: ["menu-items"] });
    } catch { toast({ title: "Failed to update item", variant: "destructive" }); }
  };

  const [ingDialog, setIngDialog] = useState<{ open: boolean; item?: any }>({ open: false });
  // Build 20: a delete the server refuses (the ingredient has history) shows why, with Hide instead; hidden ones can be shown again
  const [blocked, setBlocked] = useState<{ id: number; name: string; message: string; canHide: boolean } | null>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [hiddenList, setHiddenList] = useState<any[] | null>(null);
  const [hideBusy, setHideBusy] = useState<number | null>(null);
  const [compDialog, setCompDialog] = useState<{ open: boolean; item?: any }>({ open: false });
  const [, setLocation] = useLocation();
  // the tab lives in the address (/inventory?tab=counts): the Dashboard's "open" lands on Counts, and Back returns to the tab
  const INV_TABS = ["ingredients", "equipment", "waste", "inv-log", "by-date", "summary", "counts", "eq-log"];
  const askedParams = new URLSearchParams(useSearch());
  const askedTab = askedParams.get("tab");
  const askedRecipe = Number(askedParams.get("recipe")); // Build 16: Suppliers > Made in-house opens an item's recipe
  useEffect(() => {
    const it = askedRecipe ? (inventory as any[]).find(i => i.id === askedRecipe) : null;
    if (!it) return;
    setIngredientDept(it.department === "kitchen" ? "kitchen" : "drink");
    setCompDialog({ open: true, item: it });
    setLocation("/inventory", { replace: true });
  }, [askedRecipe, inventory]);
  const invTab = askedTab && INV_TABS.includes(askedTab) ? askedTab : "ingredients";

  const [usageDialog, setUsageDialog] = useState(false);
  const [usageDate, setUsageDate] = useState(format(nepalWall(), "yyyy-MM-dd"));
  const [usageFrom, setUsageFrom] = useState("06:00");
  const [usageTo, setUsageTo] = useState("21:00");
  const [usageDept, setUsageDept] = useState(canWriteKitchen !== canWriteDrink ? homeDept : "all");
  const [usageLoading, setUsageLoading] = useState(false);

  const [ingExporting, setIngExporting] = useState(false);
  const exportAllIngredients = async () => {
    const XLSX = await loadXlsx();
    setIngExporting(true);
    try {
      const d = await APIJSON("/inventory/export-data");
      const rows: any[] = d.rows ?? [];
      const admin = can("stock_kitchen", "see_costs") || can("stock_drinks", "see_costs"); // Build 11: See costs
      const deptLabel = (x: string) => (x === "kitchen" ? "Kitchen" : "Drink / Coffee");

      const sheet: any[] = rows.map(r => ({
        "Ingredient": r.name,
        "Department": deptLabel(r.department),
        "Category": r.category ?? "",
        "Unit": r.unit,
        ...(admin ? { "Cost per unit (Rs.)": r.costIncomplete ? `Cost incomplete: missing cost for ${r.missingCostPart}` : (r.costPerUnit ?? "missing") } : {}),
        ...(admin ? { "Last purchase price (Rs.)": r.lastPurchasePrice ?? "", "Last purchase quantity": r.lastPurchaseQty ?? "", "Last purchase date": r.lastPurchaseDate ?? "", "Last supplier": r.lastSupplier ?? "" } : {}),
        "Current stock": r.currentStock,
        "Minimum stock": r.minStockLevel ?? "",
        "Stock status": r.status,
        ...(admin ? { "Inventory value (Rs.)": r.inventoryValue ?? "" } : {}),
        "Used, last 30 days": r.used30,
        "Used, all time": r.usedAll,
        ...(admin ? { "Usage cost, last 30 days (Rs.)": r.usageCost30 ?? "" } : {}),
        "Used in menu items": r.usedInMenu,
        "Component of (sauces etc.)": r.usedInIngredients,
        "Calories per unit": r.caloriesPerUnit ?? "",
      }));
      if (admin) {
        sheet.push({});
        sheet.push({ "Ingredient": "TOTAL INVENTORY VALUE", "Inventory value (Rs.)": Math.round(rows.reduce((s, r) => s + (r.inventoryValue ?? 0), 0) * 100) / 100 });
      }

      const groups = new Map<string, { dept: string; cat: string; items: number; low: number; out: number; value: number }>();
      for (const r of rows) {
        const cat = r.category ?? "(uncategorised)";
        const key = `${r.department}|${cat}`;
        const g = groups.get(key) ?? { dept: deptLabel(r.department), cat, items: 0, low: 0, out: 0, value: 0 };
        g.items++;
        if (r.status === "Low Stock") g.low++;
        if (r.status === "Out of Stock") g.out++;
        g.value += r.inventoryValue ?? 0;
        groups.set(key, g);
      }
      const summary = Array.from(groups.values()).map(g => ({
        "Department": g.dept, "Category": g.cat, "Ingredients": g.items, "Low stock": g.low, "Out of stock": g.out,
        ...(admin ? { "Inventory value (Rs.)": Math.round(g.value * 100) / 100 } : {}),
      }));

      const ws1 = XLSX.utils.json_to_sheet(sheet);
      ws1["!cols"] = Object.keys(sheet[0] ?? {}).map(k => ({ wch: Math.max(12, Math.min(40, k.length + 4)) }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws1, "Ingredients");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), "By Category");
      XLSX.writeFile(wb, `ingredients-${format(nepalWall(), "yyyy-MM-dd")}.xlsx`);
      toast({ title: `Exported ${rows.length} ingredients` });
    } catch { toast({ title: "Failed to export", variant: "destructive" }); }
    finally { setIngExporting(false); }
  };

  const runUsageExport = async (fmt: "excel" | "csv" | "pdf") => {
    const XLSX = await loadXlsx();
    const { jsPDF, autoTable } = await loadPdf();
    const fromD = new Date(`${usageDate}T${usageFrom}:00`);
    const toD = new Date(`${usageDate}T${usageTo}:00`);
    if (isNaN(fromD.getTime()) || isNaN(toD.getTime()) || fromD >= toD) {
      toast({ title: "Check the date and times", description: "The end time must be after the start time.", variant: "destructive" });
      return;
    }
    setUsageLoading(true);
    try {
      const qs = new URLSearchParams({ from: fromD.toISOString(), to: toD.toISOString() });
      if (usageDept !== "all") qs.set("department", usageDept);
      const data = await APIJSON(`/inventory/usage-report?${qs.toString()}`);
      const summary: any[] = data.summary ?? [];
      const details: any[] = data.details ?? [];
      if (summary.length === 0) { toast({ title: "No ingredients were used in that window" }); return; }

      const n = (v: any) => Math.round((Number(v) || 0) * 100) / 100;
      const label = `${usageDate} ${usageFrom}-${usageTo}`;
      const sumHead = ["Ingredient", "Dept", "Unit", "Stock at start", "Used (orders)", "Of which prep waste", "Restored (cancelled)", "Other adjustments", "Stock at end"];
      const sumRows = summary.map(s => [s.name, s.department === "kitchen" ? "Kitchen" : "Drink", s.unit, n(s.opening), n(s.used), n(s.prepWaste), n(s.restored), n(s.otherAdjustments), n(s.closing)]);
      const detHead = ["Time", "Order #", "Menu item", "Ingredient", "Dept", "Change", "Before", "After", "Note"];
      const detRows = details.map(d => [format(nepalWall(d.createdAt), "h:mm a"), d.orderId, d.menuItemName ?? "—", d.ingredientName, d.department === "kitchen" ? "Kitchen" : "Drink", n(d.change), n(d.stockBefore), n(d.stockAfter), d.reason ?? ""]);
      const fileBase = `ingredient-usage-${usageDate}`;

      if (fmt === "excel") {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([sumHead, ...sumRows]), "Summary");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([detHead, ...detRows]), "Order Detail");
        XLSX.writeFile(wb, `${fileBase}.xlsx`);
      } else if (fmt === "csv") {
        const q = (c: any) => `"${String(c ?? "").replace(/"/g, '""')}"`;
        const csv = [[`Ingredient usage ${label}`], sumHead, ...sumRows, [], ["Order detail"], detHead, ...detRows].map(r => r.map(q).join(",")).join("\n");
        const blob = new Blob([csv], { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a"); a.href = url; a.download = `${fileBase}.csv`; a.click();
        URL.revokeObjectURL(url);
      } else {
        const doc = new jsPDF({ orientation: "landscape" });
        doc.setFontSize(14);
        doc.text(`LHC Cafe — Ingredient Usage (${label})`, 14, 15);
        autoTable(doc, { startY: 22, head: [sumHead], body: sumRows as any[][], styles: { fontSize: 8 } });
        const nextY = ((doc as any).lastAutoTable?.finalY ?? 22) + 10;
        doc.setFontSize(12);
        doc.text("Order detail", 14, nextY);
        autoTable(doc, { startY: nextY + 4, head: [detHead], body: detRows as any[][], styles: { fontSize: 8 } });
        doc.save(`${fileBase}.pdf`);
      }
      setUsageDialog(false);
    } catch { toast({ title: "Failed to build the report", variant: "destructive" }); }
    finally { setUsageLoading(false); }
  };
  const [compMap, setCompMap] = useState<Record<number, any[]>>({});
  const [ingredientSearch, setIngredientSearch] = useState("");
  const [ingredientCategory, setIngredientCategory] = useState("all");
  const [unlinkedIds, setUnlinkedIds] = useState<Set<number>>(new Set());
  const [onlyUnlinked, setOnlyUnlinked] = useState(false);
  const loadUnlinked = () => { APIJSON("/inventory/unlinked").then((d: any) => setUnlinkedIds(new Set<number>(d.ids ?? []))).catch(() => {}); };
  useEffect(() => {
    loadUnlinked();
    window.addEventListener("focus", loadUnlinked);
    return () => window.removeEventListener("focus", loadUnlinked);
  }, []);
  const [adjustItem, setAdjustItem] = useState<any>(null);
  const [adjustQty, setAdjustQty] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [eqDialog, setEqDialog] = useState<{ open: boolean; eq?: any }>({ open: false });
  const [wasteDialog, setWasteDialog] = useState(false);
  const [equipment, setEquipment] = useState<any[]>([]);
  const [wasteLogs, setWasteLogs] = useState<any[]>([]);
  const [wasteReport, setWasteReport] = useState<any[]>([]);
  const [wastePageFull, setWastePageFull] = useState(false); // small-hardening-2: a full page means there may be more (Load more)
  const [wasteLoadingMore, setWasteLoadingMore] = useState(false);
  const [invLogs, setInvLogs] = useState<any[]>([]);
  const [stockRequests, setStockRequests] = useState<any[]>([]);
  const [eqLogs, setEqLogs] = useState<any[]>([]);
  const [eqLogDept, setEqLogDept] = useState<Dept>(homeDept);
  const [eqLogDateFilter, setEqLogDateFilter] = useState("");
  const [eqLogActionFilter, setEqLogActionFilter] = useState("all");
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [invLogDateFilter, setInvLogDateFilter] = useState("");
  const [invLogIngredientFilter, setInvLogIngredientFilter] = useState("");
  const [invLogCategoryFilter, setInvLogCategoryFilter] = useState("all");
  const [logsLoaded, setLogsLoaded] = useState<string | null>(null);

  const [stockExportDialog, setStockExportDialog] = useState(false);
  const [stockExportFrom, setStockExportFrom] = useState("");
  const [stockExportTo, setStockExportTo] = useState("");
  const [wasteExportDialog, setWasteExportDialog] = useState(false);
  const [wasteExportFrom, setWasteExportFrom] = useState("");
  const [wasteExportTo, setWasteExportTo] = useState("");

  const exportLogRange = async (rows: any[], from: string, to: string, headers: string[], mapRow: (r: any) => any[], filenamePrefix: string, fmt: "csv" | "excel" | "pdf") => {
    const XLSX = await loadXlsx();
    const { jsPDF, autoTable } = await loadPdf();
    const fromD = from ? new Date(from) : null;
    const toD = to ? new Date(to) : null;
    if (toD) toD.setHours(23, 59, 59, 999);
    const filtered = rows.filter(r => {
      const d = new Date(r.createdAt);
      if (fromD && d < fromD) return false;
      if (toD && d > toD) return false;
      return true;
    });
    const rangeLabel = from || to ? `${from || "start"}_to_${to || "now"}` : "all";
    if (fmt === "csv") {
      const csv = [headers, ...filtered.map(mapRow)].map(r => r.map((c: any) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `${filenamePrefix}-${rangeLabel}.csv`; a.click();
      URL.revokeObjectURL(url);
    } else if (fmt === "excel") {
      const ws = XLSX.utils.aoa_to_sheet([headers, ...filtered.map(mapRow)]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Log");
      XLSX.writeFile(wb, `${filenamePrefix}-${rangeLabel}.xlsx`);
    } else {
      const doc = new jsPDF();
      doc.setFontSize(14);
      doc.text(`LHC Cafe — ${filenamePrefix}`, 14, 15);
      autoTable(doc, { startY: 22, head: [headers], body: filtered.map(mapRow), styles: { fontSize: 8 } });
      doc.save(`${filenamePrefix}-${rangeLabel}.pdf`);
    }
  };

  const loadTab = async (tab: string, force = false) => {
    if (!force && logsLoaded === tab) return;
    try {
      if (tab === "equipment") { const d = await APIJSON("/equipment"); setEquipment(Array.isArray(d) ? d : []); }
      if (tab === "eq-log") { const d = await APIJSON("/equipment/logs"); setEqLogs(Array.isArray(d) ? d : []); }
      if (tab === "waste") {
        // small-hardening-2: the department's newest 100; Load more brings the next 100; the month cards stay whole
        const d = await APIJSON(`/waste?department=${wasteDept}&limit=${WASTE_PAGE}`); setWasteLogs(Array.isArray(d) ? d : []);
        setWastePageFull(Array.isArray(d) && d.length === WASTE_PAGE);
        const r = await APIJSON("/waste/monthly-report"); setWasteReport(Array.isArray(r) ? r : []);
      }
      if (tab === "inv-log") {
        const d = await APIJSON("/inventory/logs"); setInvLogs(Array.isArray(d) ? d : []);
        const rq = await APIJSON("/inventory/requests?status=pending,rejected,cancelled"); setStockRequests(Array.isArray(rq) ? rq : []);
      }
      setLogsLoaded(tab);
    } catch { toast({ title: "Failed to load data", variant: "destructive" }); }
  };

  const handleDeleteIngredient = async (id: number, name: string) => {
    if (!(await askConfirm({ title: `Delete "${name}"?`, body: "This cannot be undone. An ingredient with purchases, counts or recipes is not deleted: you are offered Hide instead.", confirm: "Delete ingredient", danger: true, undoable: false }))) return;
    try {
      await deleteMut.mutateAsync({ id });
      qc.invalidateQueries({ queryKey: getListInventoryQueryKey() });
      toast({ title: "Ingredient deleted" });
    } catch (err: any) {
      if (err?.status === 409 || err?.data?.usedIn) { setBlocked({ id, name, message: err?.data?.error ?? `${name} is used elsewhere, so it can't be deleted.`, canHide: !!err?.data?.canHide }); return; }
      toast({ title: "Could not delete", description: err?.data?.error ?? "Check your connection and try again.", variant: "destructive" });
    }
  };
  const setHidden = async (id: number, hide: boolean) => {
    setHideBusy(id);
    try {
      const r = await fetch(`${API_BASE}/api/inventory/${id}/${hide ? "hide" : "show"}`, { method: "POST", headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { toast({ title: hide ? "Could not hide it" : "Could not show it again", description: body?.error ?? "Try again.", variant: "destructive" }); return; }
      toast({ title: hide ? `${body.name ?? "Ingredient"} hidden` : `${body.name ?? "Ingredient"} shown again`, description: hide ? "It is left out of pick-lists and counts. Its history keeps it." : undefined });
      setBlocked(null);
      qc.invalidateQueries({ queryKey: getListInventoryQueryKey() });
      if (hiddenOpen || !hide) setHiddenList(l => (l ?? []).filter(x => x.id !== id));
    } finally { setHideBusy(null); }
  };
  const openHidden = async () => {
    setHiddenOpen(true); setHiddenList(null);
    try { setHiddenList(await APIJSON(`/inventory?hidden=1&department=${ingredientDept}`)); } catch { setHiddenList([]); }
  };

  const handleAdjust = async () => {
    if (!adjustItem || !adjustQty || !adjustReason) return;
    try {
      setAdjustSaving(true);
      const res: any = await APIJSON(`/inventory/${adjustItem.id}/adjust`, "POST", { quantity: parseFloat(adjustQty), reason: adjustReason });
      qc.invalidateQueries({ queryKey: getListInventoryQueryKey() });
      toast(res?.pending ? { title: "Request sent to admin", description: "Stock changes once the admin approves it." } : { title: "Stock adjusted", ...(res?.costNote ? { description: res.costNote } : {}) });
      setLogsLoaded(null); setAdjustItem(null); setAdjustQty(""); setAdjustReason("");
    } catch (err: any) {
      const d = await err?.json?.().catch(() => null);
      toast({ title: "Failed to adjust", description: d?.error, variant: "destructive" });
    } finally { setAdjustSaving(false); }
  };

  // a tab opened from the address (/inventory?tab=waste) loads its data like a click would
  useEffect(() => { if (["equipment", "waste", "inv-log", "eq-log"].includes(invTab)) loadTab(invTab); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const cancelMyRequest = async (id: number) => {
    if (!(await askConfirm({ title: "Cancel this request?", confirm: "Cancel request", cancel: "Keep request" }))) return;
    try {
      await APIJSON(`/inventory/requests/${id}/cancel`, "POST", {});
      toast({ title: "Request cancelled" });
      loadTab("inv-log", true);
    } catch (err: any) {
      const d = await err?.json?.().catch(() => null);
      toast({ title: "Couldn't cancel", description: d?.error, variant: "destructive" });
    }
  };

  const handleDeleteEquipment = async (id: number) => {
    if (!(await askConfirm({ title: "Delete this equipment?", confirm: "Delete equipment", danger: true, undoable: false }))) return;
    try {
      const r = await fetch(`${API_BASE}/api/equipment/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      if (!r.ok) { const d = await r.json().catch(() => ({})); toast({ title: "Failed to delete", description: d?.error, variant: "destructive" }); return; }
      setEquipment(prev => prev.filter(e => e.id !== id)); toast({ title: "Equipment removed" });
    } catch { toast({ title: "Failed to delete", variant: "destructive" }); }
  };

  const conditionColor: Record<string, string> = { good: "bg-green-100 text-green-800", fair: "bg-yellow-100 text-yellow-800", poor: "bg-orange-100 text-orange-800", broken: "bg-red-100 text-red-800" };

  const lowStockItems = (inventory as any[]).filter(i => i.minStockLevel && parseFloat(String(i.currentStock)) < parseFloat(String(i.minStockLevel)));

  const categoriesOf = (dept: Dept) => Array.from(new Set((inventory as any[]).filter(i => i.department === dept && i.category).map(i => String(i.category)))).sort((a, b) => a.localeCompare(b));
  const deptCategories = categoriesOf(ingredientDept);
  const filteredInventory = (inventory as any[]).filter(i => (ingredientCategory === "all" || (ingredientCategory === "none" ? !i.category : i.category === ingredientCategory)) && (!onlyUnlinked || unlinkedIds.has(i.id)) &&
    i.department === ingredientDept &&
    (!ingredientSearch.trim() || i.name.toLowerCase().includes(ingredientSearch.toLowerCase()))
  );
  const canWriteIngredient = ingredientDept === "kitchen" ? canWriteKitchen : canWriteDrink;

  const [equipmentSearch, setEquipmentSearch] = useState("");
  const filteredEquipment = equipment.filter((e: any) =>
    e.department === equipmentDept &&
    (!equipmentSearch.trim() || e.name.toLowerCase().includes(equipmentSearch.toLowerCase()))
  );
  const canWriteEquipment = equipmentDept === "kitchen" ? canWriteKitchen : canWriteDrink;

  const filteredWasteLogs = wasteLogs.filter((w: any) => w.department === wasteDept);
  useEffect(() => { if (logsLoaded === "waste") loadTab("waste", true); }, [wasteDept]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadMoreWaste = async () => {
    setWasteLoadingMore(true);
    try {
      const d = await APIJSON(`/waste?department=${wasteDept}&limit=${WASTE_PAGE}&offset=${wasteLogs.length}`);
      const next = Array.isArray(d) ? d : [];
      setWasteLogs(w => [...w, ...next.filter((n: any) => !w.some((x: any) => x.id === n.id))]);
      setWastePageFull(next.length === WASTE_PAGE);
    } catch { toast({ title: "Could not load more waste entries. Try again.", variant: "destructive" }); }
    finally { setWasteLoadingMore(false); }
  };
  // the exports hold every entry of the department, not only the pages on screen
  const exportWaste = async (fmt: "csv" | "excel" | "pdf") => {
    let rows: any[];
    try { const d = await APIJSON(`/waste?department=${wasteDept}&all=1`); rows = (Array.isArray(d) ? d : []).filter((w: any) => w.department === wasteDept); }
    catch { toast({ title: "Could not load the waste entries for the export. Try again.", variant: "destructive" }); return; }
    exportLogRange(rows, wasteExportFrom, wasteExportTo, ["Date", "Item", "Quantity", "Unit", "Reason", "Value"], (w: any) => [format(nepalWall(w.createdAt), "yyyy-MM-dd HH:mm"), w.itemName, w.quantity, w.unit, w.reason, w.wasteValue], "waste-log", fmt);
  };
  const canWriteWaste = wasteDept === "kitchen" ? canWriteKitchen : canWriteDrink;

  const deptIngredientsForLogFilter = (inventory as any[]).filter(i => i.department === logDept && (invLogCategoryFilter === "all" || (invLogCategoryFilter === "none" ? !i.category : i.category === invLogCategoryFilter)));
  const requestRowsForLog = stockRequests.filter((r: any) => r.department === logDept).map((r: any) => ({ ...r, _isRequest: true, createdAt: r.requestedAt }));
  const filteredInvLogs = [...invLogs, ...requestRowsForLog].sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).filter((log: any) => {
    if (log.department !== logDept) return false;
    if (invLogCategoryFilter !== "all") {
      const cat = (inventory as any[]).find((i: any) => i.id === log.inventoryItemId)?.category;
      if (invLogCategoryFilter === "none" ? !!cat : cat !== invLogCategoryFilter) return false;
    }
    if (invLogDateFilter && !log.createdAt.startsWith(invLogDateFilter)) return false;
    if (invLogIngredientFilter && log.ingredientName !== invLogIngredientFilter) return false;
    return true;
  });

  const eqActionColor: Record<string, string> = { added: "bg-green-100 text-green-800", restocked: "bg-green-100 text-green-800", restored: "bg-green-100 text-green-800", reduced: "bg-orange-100 text-orange-800", updated: "bg-blue-100 text-blue-800", damaged: "bg-red-100 text-red-700", removed: "bg-red-100 text-red-700" };
  const filteredEqLogs = eqLogs.filter((l: any) => {
    if ((l.department ?? eqLogDept) !== eqLogDept) return false;
    if (eqLogDateFilter && !String(l.createdAt).startsWith(eqLogDateFilter)) return false;
    if (eqLogActionFilter !== "all" && l.action !== eqLogActionFilter) return false;
    return true;
  });

  const noWritePermissionMsg = (dept: Dept) =>
    `Ask the admin for "${dept === "kitchen" ? "Kitchen" : "Drinks"} ingredients, waste and equipment: add and edit" (Users > Page access)`;

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-3xl font-serif font-bold">Inventory</h1>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={exportAllIngredients} disabled={ingExporting}>{ingExporting ? "Exporting…" : "Export All Ingredients"}</Button>
          <Button variant="outline" onClick={() => setUsageDialog(true)}>Daily Usage Report</Button>
        </div>
      </div>

      {["admin", "accountant", "supervisor", "head_chef", "head_barista"].includes(String(role)) && <SupplierGapsBanner />}
      <PackSetupCard refreshKey={isLoading ? undefined : inventory} canWrite={d => d === "kitchen" ? canWriteKitchen : canWriteDrink} onSetUp={id => { const it = (inventory as any[]).find(i => i.id === id); if (it) setIngDialog({ open: true, item: it }); }} />

      {lowStockItems.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
            <span className="text-sm text-red-800 font-medium">{lowStockItems.length} item{lowStockItems.length > 1 ? "s" : ""} below minimum stock</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => {
            const lines = lowStockItems.map(i => {
              const needed = parseFloat(String(i.minStockLevel)) - parseFloat(String(i.currentStock));
              return `${i.name}: need ~${needed.toFixed(1)} ${i.unit} (current ${parseFloat(String(i.currentStock)).toFixed(1)}, min ${parseFloat(String(i.minStockLevel)).toFixed(1)})`;
            });
            const text = `Shopping List — LHC Cafe\n${bsDay(nepalToday())} (${nepalToday()})\n\n${lines.join("\n")}`;
            const blob = new Blob([text], { type: "text/plain" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url; a.download = `shopping-list-${new Date().toISOString().slice(0,10)}.txt`;
            a.click();
            URL.revokeObjectURL(url);
          }}>Export Shopping List</Button>
        </div>
      )}

      <Tabs value={invTab} onValueChange={(t) => { if (t !== invTab) setLocation(`/inventory?tab=${t}`); if (["equipment", "waste", "inv-log", "eq-log"].includes(t)) loadTab(t); }}>
        <div className="overflow-x-auto -mx-1 px-1"><TabsList className="w-max">
          <TabsTrigger value="ingredients">Ingredients</TabsTrigger>
          <TabsTrigger value="equipment">Equipment</TabsTrigger>
          <TabsTrigger value="waste">Waste Log</TabsTrigger>
          <TabsTrigger value="inv-log">Stock Log</TabsTrigger>
          <TabsTrigger value="by-date">Stock by date</TabsTrigger>
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="counts">Counts</TabsTrigger>
          <TabsTrigger value="eq-log">Equipment Log</TabsTrigger>
        </TabsList></div>

        {/* ── Ingredients Tab ─────────────────────────────────────────────── */}
        <TabsContent value="ingredients" className="space-y-4 mt-4">
          <DeptToggle value={ingredientDept} onChange={(d) => { setIngredientDept(d); setIngredientCategory("all"); }} />
          {(() => {
            const n = (inventory as any[]).filter(i => i.department === ingredientDept && unlinkedIds.has(i.id)).length;
            return n > 0 || onlyUnlinked ? (
              <div className="flex items-center gap-2 flex-wrap text-sm bg-amber-50 text-amber-900 border border-amber-200 rounded-md px-3 py-2">
                <span>{n} ingredient{n === 1 ? "" : "s"} here {n === 1 ? "is" : "are"} not used in any dish.</span>
                <Button size="sm" variant={onlyUnlinked ? "default" : "outline"} className="h-7" onClick={() => setOnlyUnlinked(v => !v)}>{onlyUnlinked ? "Show all" : "Show only these"}</Button>
                <Button size="sm" variant="ghost" className="h-7" onClick={loadUnlinked}>Refresh</Button>
              </div>
            ) : null;
          })()}
          {deptCategories.length > 0 && (
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" variant={ingredientCategory === "all" ? "default" : "outline"} className="rounded-full h-8" onClick={() => setIngredientCategory("all")}>All</Button>
              {deptCategories.map(c => (
                <Button key={c} size="sm" variant={ingredientCategory === c ? "default" : "outline"} className="rounded-full h-8" onClick={() => setIngredientCategory(c)}>{c}</Button>
              ))}
              {(inventory as any[]).some(i => i.department === ingredientDept && !i.category) && (
                <Button size="sm" variant={ingredientCategory === "none" ? "default" : "outline"} className="rounded-full h-8" onClick={() => setIngredientCategory("none")}>Uncategorised</Button>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="relative max-w-sm flex-1 min-w-48">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search ingredients…"
                value={ingredientSearch}
                onChange={e => setIngredientSearch(e.target.value)}
                className="pl-9 h-9"
              />
              {ingredientSearch && (
                <button onClick={() => setIngredientSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {canDelete(ingredientDept) && <Button variant="outline" onClick={openHidden}>Hidden ingredients</Button>}
            <Button onClick={() => setIngDialog({ open: true })} disabled={!canWriteIngredient} className="gap-2">
              <Plus className="w-4 h-4" /> Add Ingredient
            </Button>
          </div>
          <Why className="text-right" text={!canWriteIngredient && `Your role cannot add or edit ingredients here. ${noWritePermissionMsg(ingredientDept)}.`} />
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
              {/* QA 2026-12-02: on a phone the name stays in view while the table scrolls to the buttons */}
              <table className="w-full text-sm text-left [&_td]:align-top">
                <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
                  <tr>
                    <th className="px-5 py-3 sticky left-0 z-10 bg-muted md:static md:bg-transparent">Name</th>
                    <th className="px-5 py-3">Current Stock</th>
                    <th className="px-5 py-3">Min Level</th>
                    <th className="px-5 py-3">Used In</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {isLoading ? (
                    <tr><td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">Loading...</td></tr>
                  ) : filteredInventory.map((item: any) => {
                    const isLow = item.minStockLevel && parseFloat(String(item.currentStock)) < parseFloat(String(item.minStockLevel));
                    return (
                      <tr key={item.id} className={`hover:bg-muted/20 ${isLow ? "bg-red-50/50" : ""}`}>
                        <td className={`px-4 md:px-5 py-3 sticky left-0 z-10 max-w-[9rem] md:max-w-none md:static ${isLow ? "bg-red-50 md:bg-transparent" : "bg-card md:bg-transparent"}`}>
                          <div className="font-medium">{item.name}{item.madeInHouse && <Badge variant="secondary" className="ml-1.5 h-5 px-1.5 text-[11px] bg-blue-50 text-blue-800">Made in-house</Badge>}{item.boughtWithoutBill && <Badge variant="secondary" className="ml-1.5 h-5 px-1.5 text-[11px]">No bill (market)</Badge>}{wasteSettingWords(item) && <span className="block text-xs font-normal text-muted-foreground">{wasteSettingWords(item)}</span>}</div>
                          {item.category && <span className="inline-block text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground mt-0.5">{item.category}</span>}
                          {unlinkedIds.has(item.id) && <div className="text-[10px] text-amber-700">Not used in any dish</div>}
                          {role === "admin" && (
                            item.costIncomplete
                              ? <div className="text-xs text-red-700">Cost incomplete: missing cost for {item.missingCostPart}</div>
                              : (compMap[item.id] ?? []).length > 0 || item.costCalculated
                              ? <div className="text-[10px] text-muted-foreground">{item.costPerUnit != null ? `Cost: Rs. ${parseFloat(String(item.costPerUnit))}/${item.unit}, from its recipe` : "Cost from components"}</div>
                              : item.costPerUnit != null
                                ? <div className="text-[10px] text-muted-foreground">Cost: Rs. {parseFloat(String(item.costPerUnit))}/{item.unit}</div>
                                : <div className="text-[10px] text-red-600">No cost set</div>
                          )}
                          {(compMap[item.id] ?? []).length > 0 && (
                            <div className="text-xs text-blue-700">Made of: {compMap[item.id].map((c: any) => `${parseFloat(String(c.quantity))} ${c.childUnit} ${c.childName}`).join(", ")}</div>
                          )}
                          {item.caloriesPerUnit && <div className="text-xs text-muted-foreground">{parseFloat(String(item.caloriesPerUnit)).toFixed(1)} kcal/{item.unit}</div>}
                        </td>
                        <td className="px-5 py-3">
                          <span className={`font-bold text-base ${isLow ? "text-red-600" : ""}`}>{parseFloat(String(item.currentStock)).toFixed(1)}</span>
                          <span className="text-muted-foreground ml-1 text-xs">{item.unit}</span>
                        </td>
                        <td className="px-5 py-3 text-muted-foreground text-sm">
                          {item.minStockLevel ? `${parseFloat(String(item.minStockLevel)).toFixed(1)} ${item.unit}` : "—"}
                        </td>
                        <td className="px-5 py-3 max-w-56">
                          {(usageMap[item.id] ?? []).length === 0 ? (
                            <span className="text-xs text-muted-foreground">—</span>
                          ) : (
                            <div className="flex flex-col gap-1">
                              {usageMap[item.id].map(mi => (
                                <button
                                  key={mi.id}
                                  onClick={() => toggleMenuItemAvailability(mi.id, mi.isAvailable)}
                                  className={`text-xs px-2 py-0.5 rounded-full border text-left transition-colors ${
                                    mi.isAvailable
                                      ? "border-green-200 bg-green-50 text-green-700 hover:bg-green-100"
                                      : "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                                  }`}
                                  title={isLow ? `${mi.name} — click to ${mi.isAvailable ? "mark unavailable" : "mark available"}` : mi.name}
                                >
                                  {mi.isAvailable ? "●" : "○"} {mi.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3">
                          {isLow ? (
                            <Badge variant="destructive" className="gap-1 bg-red-100 text-red-700 border-transparent"><AlertCircle className="w-3 h-3" /> Low Stock</Badge>
                          ) : (
                            <Badge variant="secondary" className="bg-green-100 text-green-800">OK</Badge>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="outline" size="sm" onClick={() => { setAdjustItem(item); setAdjustQty(""); setAdjustReason(""); }} className="gap-1.5">
                              <RefreshCw className="w-3 h-3" /> {directAdjust(item.department) ? "Adjust" : "Request change"}
                            </Button>
                            {(can("purchases", "add") || requestDepts.includes(item.department === "kitchen" ? "kitchen" : "drink")) && (compMap[item.id] ?? []).length === 0 && (
                              <Button aria-label="Buy more" variant="ghost" size="icon" onClick={() => setLocation(`/purchases/new?item=${item.id}`)} title="Enter a purchase bill"><ShoppingCart className="w-4 h-4 text-muted-foreground" /></Button>
                            )}
                            <Button aria-label="Ingredient components" variant="ghost" size="icon" onClick={() => setCompDialog({ open: true, item })} title="Components (what this ingredient is made of)"><Layers className="w-4 h-4 text-muted-foreground" /></Button>
                            {canWriteIngredient && <Button aria-label="Edit" title="Edit" variant="ghost" size="icon" onClick={() => setIngDialog({ open: true, item })}><Edit2 className="w-4 h-4 text-muted-foreground" /></Button>}
                            {canDelete(item.department) && <Button aria-label="Delete" title="Delete" variant="ghost" size="icon" onClick={() => handleDeleteIngredient(item.id, item.name)}><Trash2 className="w-4 h-4 text-destructive" /></Button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!isLoading && filteredInventory.length === 0 && (
                    <tr><td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">
                      {ingredientSearch ? "No ingredients match your search." : `No ${ingredientDept === "kitchen" ? "kitchen" : "drink/coffee"} ingredients added yet.`}
                    </td></tr>
                  )}
                </tbody>
              </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Equipment Tab ───────────────────────────────────────────────── */}
        <TabsContent value="equipment" className="space-y-4 mt-4">
          <DeptToggle value={equipmentDept} onChange={setEquipmentDept} />
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="relative max-w-sm flex-1 min-w-48">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input placeholder="Search equipment…" value={equipmentSearch} onChange={e => setEquipmentSearch(e.target.value)} className="pl-9 h-9" />
              {equipmentSearch && <button onClick={() => setEquipmentSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>}
            </div>
            <Button onClick={() => setEqDialog({ open: true })} disabled={!canWriteEquipment} className="gap-2"><Plus className="w-4 h-4" /> Add Equipment</Button>
          </div>
          <Why className="text-right" text={!canWriteEquipment && `Your role cannot add or edit equipment here. ${noWritePermissionMsg(equipmentDept)}.`} />
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
                  <tr>
                    <th className="px-5 py-3">Equipment</th>
                    <th className="px-5 py-3">Condition</th>
                    <th className="px-5 py-3">Qty</th>
                    <th className="px-5 py-3">Unit Price</th>
                    <th className="px-5 py-3">Total</th>
                    <th className="px-5 py-3">Purchase Date</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEquipment.length === 0 ? (
                    <tr><td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">{equipmentSearch ? "No equipment matches your search." : `No ${equipmentDept === "kitchen" ? "kitchen" : "drink/coffee"} equipment added yet.`}</td></tr>
                  ) : filteredEquipment.map((eq: any) => (
                    <tr key={eq.id} className="hover:bg-muted/20">
                      <td className="px-5 py-3">
                        <div className="font-medium">{eq.name}</div>
                        {eq.notes && <div className="text-xs text-muted-foreground truncate max-w-48">{eq.notes}</div>}
                      </td>
                      <td className="px-5 py-3">
                        <Badge variant="secondary" className={conditionColor[eq.condition] ?? ""}>{eq.condition}</Badge>
                      </td>
                      <td className="px-5 py-3 font-medium">{eq.quantity ?? 1}</td>
                      <td className="px-5 py-3 text-muted-foreground">{eq.unitPrice ? `Rs. ${parseFloat(String(eq.unitPrice)).toFixed(0)}` : "—"}</td>
                      <td className="px-5 py-3 font-bold text-primary-text">{eq.purchasePrice ? `Rs. ${parseFloat(String(eq.purchasePrice)).toFixed(0)}` : "—"}</td>
                      <td className="px-5 py-3 text-muted-foreground">{eq.purchaseDate || "—"}</td>
                      <td className="px-5 py-3 text-right">
                        <div className="flex justify-end gap-1">
                          {canWriteEquipment && <Button aria-label="Edit" title="Edit" variant="ghost" size="icon" onClick={() => setEqDialog({ open: true, eq })}><Edit2 className="w-4 h-4 text-muted-foreground" /></Button>}
                          {canDelete(eq.department) && <Button aria-label="Delete" title="Delete" variant="ghost" size="icon" onClick={() => handleDeleteEquipment(eq.id)}><Trash2 className="w-4 h-4 text-destructive" /></Button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Waste Log Tab ───────────────────────────────────────────────── */}
        <TabsContent value="waste" className="space-y-4 mt-4">
          <DeptToggle value={wasteDept} onChange={setWasteDept} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => loadTab("waste", true)} className="gap-2"><RefreshCw className="w-4 h-4" /> Refresh</Button>
            <Button variant="outline" size="sm" onClick={() => setWasteExportDialog(true)}>Export</Button>
            <Button onClick={() => setWasteDialog(true)} disabled={!canWriteWaste} className="gap-2"><PackageX className="w-4 h-4" /> Log Waste</Button>
          </div>
          <Why className="text-right" text={!canWriteWaste && `Your role cannot log waste here. ${noWritePermissionMsg(wasteDept)}.`} />

          {wasteReport.length > 0 && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {wasteReport.slice(0, 4).map(m => {
                const monthLabel = new Date(m.month + "-01T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
                const topReason = Object.entries(m.byReason).sort((a: any, b: any) => b[1] - a[1])[0];
                return (
                  <Card key={m.month} className="border-dashed">
                    <CardContent className="p-3">
                      <p className="text-xs font-semibold text-muted-foreground uppercase truncate">{monthLabel}</p>
                      <p className="text-lg font-bold mt-1 text-red-600">Rs. {m.totalValue.toFixed(0)}</p>
                      <p className="text-xs text-muted-foreground">{m.count} incidents (all departments)</p>
                      {topReason && <p className="text-xs text-muted-foreground mt-1 truncate">Top: {topReason[0]}</p>}
                      {m.receivedCount > 0 && <p className="text-sm text-muted-foreground mt-1">Not counted above: Rs. {Number(m.receivedValue).toFixed(0)} trimmed when received ({m.receivedCount}), already in the purchase cost</p>}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
                  <tr>
                    <th className="px-5 py-3">Time</th>
                    <th className="px-5 py-3">Item</th>
                    <th className="px-5 py-3">Quantity</th>
                    <th className="px-5 py-3">Reason</th>
                    <th className="px-5 py-3">Value</th>
                    <th className="px-5 py-3">By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredWasteLogs.length === 0 ? (
                    <tr><td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">No {wasteDept === "kitchen" ? "kitchen" : "drink/coffee"} waste recorded.</td></tr>
                  ) : filteredWasteLogs.map((w: any) => (
                    <tr key={w.id} className="hover:bg-muted/20">
                      <td className="px-5 py-3 text-xs text-muted-foreground">{format(nepalWall(w.createdAt), 'MMM d, h:mm a')}</td>
                      <td className="px-5 py-3 font-medium">{w.itemName}</td>
                      <td className="px-5 py-3">{parseFloat(String(w.quantity)).toFixed(2)} {w.unit}</td>
                      <td className="px-5 py-3 text-muted-foreground">
                        {w.kind === "received" && <Badge variant="secondary" className="mr-1.5 h-5 px-1.5 text-[11px]">{w.voidedAt ? "Received waste, bill voided" : "Received waste"}</Badge>}{w.reason}
                        {w.kind === "received" && <span className="block text-xs">Trimmed when bought: stock got what was left, and its cost is in the purchase price, so it is not an extra cost.</span>}
                      </td>
                      <td className={`px-5 py-3 ${w.kind === "received" ? "text-muted-foreground" : "text-red-700"}`}>{w.wasteValue ? `Rs. ${parseFloat(String(w.wasteValue)).toFixed(0)}` : "—"}</td>
                      <td className="px-5 py-3 text-muted-foreground">{w.changedBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </CardContent>
          </Card>
          {wastePageFull && (
            <div className="flex justify-center">
              <Button variant="outline" className="min-h-10" disabled={wasteLoadingMore} onClick={loadMoreWaste}>{wasteLoadingMore ? "Loading..." : `Load more (next ${WASTE_PAGE} entries)`}</Button>
            </div>
          )}
        </TabsContent>

        {/* ── Stock Log Tab ────────────────────────────────────────────────── */}
        <TabsContent value="by-date" className="mt-4"><StockByDate /></TabsContent>
        <TabsContent value="summary" className="mt-4"><StockSummary /></TabsContent>
        <TabsContent value="counts" className="mt-4"><StockCounts /></TabsContent>
        <TabsContent value="inv-log" className="space-y-4 mt-4">
          <DeptToggle value={logDept} onChange={setLogDept} />
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex gap-2 flex-wrap">
              <Input type="date" value={invLogDateFilter} onChange={e => setInvLogDateFilter(e.target.value)} className="h-9 w-40" />
              <Select value={invLogCategoryFilter} onValueChange={setInvLogCategoryFilter}>
                <SelectTrigger className="h-9 w-44"><SelectValue placeholder="All categories" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {categoriesOf(logDept).map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={invLogIngredientFilter || "all"} onValueChange={v => setInvLogIngredientFilter(v === "all" ? "" : v)}>
                <SelectTrigger className="h-9 w-48"><SelectValue placeholder="All ingredients" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Ingredients</SelectItem>
                  {deptIngredientsForLogFilter.map(i => <SelectItem key={i.id} value={i.name}>{i.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {(invLogDateFilter || invLogIngredientFilter || invLogCategoryFilter !== "all") && (
                <Button variant="ghost" size="sm" onClick={() => { setInvLogDateFilter(""); setInvLogIngredientFilter(""); setInvLogCategoryFilter("all"); }}>Clear</Button>
              )}
            </div>
            <Button variant="outline" size="sm" onClick={() => loadTab("inv-log", true)} className="gap-2"><RefreshCw className="w-4 h-4" /> Refresh</Button>
            <Button variant="outline" size="sm" onClick={() => setStockExportDialog(true)}>Export</Button>
          </div>
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
                  <tr>
                    <th className="px-5 py-3">Time</th>
                    <th className="px-5 py-3">Ingredient</th>
                    <th className="px-5 py-3">Change</th>
                    <th className="px-5 py-3">Before → After</th>
                    <th className="px-5 py-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredInvLogs.length === 0 ? (
                    <tr><td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">No log entries match the filter.</td></tr>
                  ) : filteredInvLogs.map((log: any) => {
                      if (log._isRequest) {
                      const q = parseFloat(String(log.quantity));
                      return (
                        <tr key={`req-${log.id}`} className={log.status === "pending" ? "bg-amber-50/60" : "bg-muted/30"}>
                          <td className="px-5 py-3 text-xs text-muted-foreground">{format(nepalWall(log.createdAt), 'MMM d, h:mm a')}</td>
                          <td className="px-5 py-3 font-medium">{log.ingredientName}</td>
                          <td className="px-5 py-3"><span className="font-semibold text-muted-foreground">{q >= 0 ? "+" : ""}{q.toFixed(2)}</span></td>
                          <td className="px-5 py-3 text-xs text-muted-foreground">not applied</td>
                          <td className="px-5 py-3 text-muted-foreground">
                            <Badge variant="secondary" className={log.status === "pending" ? "bg-amber-100 text-amber-800 mr-2" : log.status === "cancelled" ? "bg-gray-100 text-gray-700 mr-2" : "bg-red-100 text-red-700 mr-2"}>{log.status === "pending" ? "Requested" : log.status === "cancelled" ? "Cancelled" : "Rejected"}</Badge>
                            {log.status === "pending"
                              ? `${log.requestedBy} requested a change, awaiting admin approval. ${log.reason}`
                              : log.status === "cancelled" ? `${log.requestedBy} cancelled their own request. ${log.reason}` : `Requested by ${log.requestedBy}, rejected by ${log.resolvedBy}${log.resolutionNote ? ` (${log.resolutionNote})` : ""}. ${log.reason}`}
                            {log.status === "pending" && log.requestedBy === user?.username && (
                              <Button size="sm" variant="outline" className="ml-2 h-6 px-2 text-xs" onClick={() => cancelMyRequest(log.id)}>Cancel request</Button>
                            )}
                          </td>
                        </tr>
                      );
                    }
                    const change = parseFloat(String(log.changeAmount));
                    return (
                      <tr key={log.id} className="hover:bg-muted/20">
                        <td className="px-5 py-3 text-xs text-muted-foreground">{format(nepalWall(log.createdAt), 'MMM d, h:mm a')}</td>
                        <td className="px-5 py-3 font-medium">{log.ingredientName}</td>
                        <td className="px-5 py-3">
                          <span className={`font-semibold ${change >= 0 ? "text-green-700" : "text-red-600"}`}>
                            {change >= 0 ? "+" : ""}{change.toFixed(2)}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-muted-foreground text-xs">
                          {parseFloat(String(log.stockBefore)).toFixed(1)} → {parseFloat(String(log.stockAfter)).toFixed(1)}
                        </td>
                        <td className="px-5 py-3 text-muted-foreground">{log.reason}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        {/* ── Equipment Log Tab ───────────────────────────────────────────── */}
        <TabsContent value="eq-log" className="space-y-4 mt-4">
          <DeptToggle value={eqLogDept} onChange={setEqLogDept} />
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex gap-2 flex-wrap">
              <Input type="date" value={eqLogDateFilter} onChange={e => setEqLogDateFilter(e.target.value)} className="h-9 w-40" />
              <Select value={eqLogActionFilter} onValueChange={setEqLogActionFilter}>
                <SelectTrigger className="h-9 w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All actions</SelectItem>
                  <SelectItem value="added">Added</SelectItem>
                  <SelectItem value="restocked">Restocked</SelectItem>
                  <SelectItem value="reduced">Reduced</SelectItem>
                  <SelectItem value="updated">Updated</SelectItem>
                  <SelectItem value="damaged">Damaged</SelectItem>
                  <SelectItem value="restored">Restored</SelectItem>
                  <SelectItem value="removed">Removed</SelectItem>
                </SelectContent>
              </Select>
              {(eqLogDateFilter || eqLogActionFilter !== "all") && (
                <Button variant="ghost" size="sm" onClick={() => { setEqLogDateFilter(""); setEqLogActionFilter("all"); }}>Clear</Button>
              )}
            </div>
            <Button variant="outline" size="sm" onClick={() => loadTab("eq-log", true)} className="gap-2"><RefreshCw className="w-4 h-4" /> Refresh</Button>
          </div>
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
                  <tr>
                    <th className="px-5 py-3">Time</th>
                    <th className="px-5 py-3">Equipment</th>
                    <th className="px-5 py-3">Action</th>
                    <th className="px-5 py-3">Quantity</th>
                    <th className="px-5 py-3">Details</th>
                    <th className="px-5 py-3">By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEqLogs.length === 0 ? (
                    <tr><td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">No equipment activity recorded.</td></tr>
                  ) : filteredEqLogs.map((l: any) => (
                    <tr key={l.id} className="hover:bg-muted/20">
                      <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">{format(nepalWall(l.createdAt), 'MMM d, h:mm a')}</td>
                      <td className="px-5 py-3 font-medium">{l.equipmentName ?? "(deleted equipment)"}</td>
                      <td className="px-5 py-3"><Badge variant="secondary" className={`capitalize ${eqActionColor[l.action] ?? ""}`}>{l.action}</Badge></td>
                      <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">
                        {l.quantityBefore != null && l.quantityAfter != null ? `${l.quantityBefore} → ${l.quantityAfter}` : l.quantityAfter != null ? `→ ${l.quantityAfter}` : l.quantityBefore != null ? `was ${l.quantityBefore}` : "—"}
                      </td>
                      <td className="px-5 py-3 text-muted-foreground">{l.notes ?? "—"}{l.cost ? ` (Rs. ${parseFloat(String(l.cost)).toFixed(0)})` : ""}</td>
                      <td className="px-5 py-3 text-muted-foreground">{l.changedBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Adjust Stock Dialog */}
      <Dialog open={!!adjustItem} onOpenChange={(open) => !open && setAdjustItem(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Adjust Stock: {adjustItem?.name}</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="p-3 bg-muted/40 rounded-md text-center">
              <p className="text-sm text-muted-foreground">Current Stock</p>
              <p className="text-2xl font-bold">{parseFloat(String(adjustItem?.currentStock ?? 0)).toFixed(1)} <span className="text-sm font-normal text-muted-foreground">{adjustItem?.unit}</span></p>
            </div>
            {role !== "admin" && <p className="text-sm bg-amber-50 text-amber-800 border border-amber-200 rounded-md px-3 py-2">This sends a request to the admin. Stock only changes after the admin approves it.</p>}
            <div className="space-y-1"><Label>Quantity Change (+ to add, - to deduct)</Label><Input type="number" value={adjustQty} onChange={e => setAdjustQty(e.target.value)} placeholder="e.g. 500 or -100" /></div>
            <div className="space-y-1"><Label>Reason *</Label><Input value={adjustReason} onChange={e => setAdjustReason(e.target.value)} placeholder="Restock, Spoilage, Correction..." /></div>
            {adjustQty && adjustItem && (
              <div className="text-sm text-muted-foreground">New stock: {(parseFloat(String(adjustItem.currentStock)) + parseFloat(adjustQty || "0")).toFixed(1)} {adjustItem.unit}</div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjustItem(null)}>Cancel</Button>
            <Button onClick={handleAdjust} disabled={adjustSaving || !adjustQty || !adjustReason}>{adjustItem && directAdjust(adjustItem.department) ? "Confirm" : "Send request"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialogs */}
      <Dialog open={usageDialog} onOpenChange={setUsageDialog}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Ingredient Usage Report</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-1"><Label>Date</Label><Input type="date" value={usageDate} onChange={e => setUsageDate(e.target.value)} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label>From</Label><Input type="time" value={usageFrom} onChange={e => setUsageFrom(e.target.value)} /></div>
              <div className="space-y-1"><Label>To</Label><Input type="time" value={usageTo} onChange={e => setUsageTo(e.target.value)} /></div>
            </div>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setUsageTo(format(nepalWall(), "HH:mm"))}>Set "To" to right now</Button>
            <div className="space-y-1">
              <Label>Departments</Label>
              <Select value={usageDept} onValueChange={setUsageDept}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Kitchen + Drink</SelectItem>
                  <SelectItem value="kitchen">Kitchen only</SelectItem>
                  <SelectItem value="drink">Drink / Coffee only</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <p className="text-sm text-muted-foreground">Lists only ingredients used by orders in this window, with the stock at the start and end, plus the order number and menu item behind every deduction.</p>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setUsageDialog(false)}>Cancel</Button>
            <Button variant="outline" disabled={usageLoading} onClick={() => runUsageExport("csv")}>CSV</Button>
            <Button variant="outline" disabled={usageLoading} onClick={() => runUsageExport("excel")}>Excel</Button>
            <Button disabled={usageLoading} onClick={() => runUsageExport("pdf")}>{usageLoading ? "Building…" : "PDF"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ComponentsDialog item={compDialog.item} inventory={inventory as any[]} open={compDialog.open} canEdit={canWriteIngredient} onClose={() => setCompDialog({ open: false })} onSaved={() => { qc.invalidateQueries({ queryKey: getListInventoryQueryKey() }); refetch(); loadComponents(); }} />
      <Dialog open={!!blocked} onOpenChange={o => !o && setBlocked(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{blocked?.name} can't be deleted</DialogTitle></DialogHeader>
          <div className="space-y-2 text-sm">
            <p>{blocked?.message}</p>
            {blocked?.canHide && <p className="text-muted-foreground">Hide leaves it out of every pick-list, the counts and "No supplier linked". Old bills, reports and the Stock Log keep its name. Its stock stays as it is, and it can be shown again later.</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBlocked(null)}>Keep it</Button>
            {blocked?.canHide && <Button disabled={hideBusy === blocked.id} onClick={() => blocked && setHidden(blocked.id, true)}>{hideBusy === blocked.id ? "Hiding..." : "Hide ingredient"}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={hiddenOpen} onOpenChange={setHiddenOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Hidden {ingredientDept === "kitchen" ? "kitchen" : "drink / coffee"} ingredients</DialogTitle></DialogHeader>
          {hiddenList == null ? <p className="text-sm text-muted-foreground">Loading...</p>
            : hiddenList.length === 0 ? <p className="text-sm text-muted-foreground">No hidden ingredients. An ingredient that can't be deleted because it has history can be hidden from its Delete button.</p>
            : <ul className="divide-y text-sm">{hiddenList.map(h => <li key={h.id} className="flex items-center justify-between gap-2 py-2">
                <span>{h.name} <span className="text-xs text-muted-foreground">({parseFloat(String(h.currentStock))} {h.unit} in stock)</span></span>
                <Button variant="outline" disabled={hideBusy === h.id} onClick={() => setHidden(h.id, false)}>{hideBusy === h.id ? "Showing..." : "Show again"}</Button>
              </li>)}</ul>}
          <DialogFooter><Button variant="outline" onClick={() => setHiddenOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <IngredientDialog item={ingDialog.item} department={ingredientDept} categories={deptCategories} open={ingDialog.open} onClose={() => setIngDialog({ open: false })} onSaved={() => { qc.invalidateQueries({ queryKey: getListInventoryQueryKey() }); refetch(); }} />
      <EquipmentDialog eq={eqDialog.eq} department={equipmentDept} open={eqDialog.open} onClose={() => setEqDialog({ open: false })} onSaved={() => loadTab("equipment", true)} />
      <WasteDialog inventory={inventory as any[]} menuItems={menuItems as any[]} equipment={equipment} department={wasteDept} open={wasteDialog} onClose={() => setWasteDialog(false)} onSaved={() => { loadTab("waste", true); loadTab("equipment", true); }} />
    
      <Dialog open={stockExportDialog} onOpenChange={setStockExportDialog}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Export Stock Log ({logDept === "kitchen" ? "Kitchen" : "Drink/Coffee"})</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-1"><Label>From</Label><Input type="date" value={stockExportFrom} onChange={e => setStockExportFrom(e.target.value)} /></div>
            <div className="space-y-1"><Label>To</Label><Input type="date" value={stockExportTo} onChange={e => setStockExportTo(e.target.value)} /></div>
            <p className="text-sm text-muted-foreground">Leave blank for all records. Quick tip: for "this week", pick Monday as From and today as To.</p>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStockExportDialog(false)}>Cancel</Button>
            <Button variant="outline" onClick={() => exportLogRange(invLogs.filter(l => l.department === logDept), stockExportFrom, stockExportTo, ["Date", "Ingredient", "Change", "Before", "After", "Reason"], (l: any) => [format(nepalWall(l.createdAt), "yyyy-MM-dd HH:mm"), l.ingredientName, l.changeAmount, l.stockBefore, l.stockAfter, l.reason], "stock-log", "csv")}>CSV</Button>
            <Button variant="outline" onClick={() => exportLogRange(invLogs.filter(l => l.department === logDept), stockExportFrom, stockExportTo, ["Date", "Ingredient", "Change", "Before", "After", "Reason"], (l: any) => [format(nepalWall(l.createdAt), "yyyy-MM-dd HH:mm"), l.ingredientName, l.changeAmount, l.stockBefore, l.stockAfter, l.reason], "stock-log", "excel")}>Excel</Button>
            <Button onClick={() => exportLogRange(invLogs.filter(l => l.department === logDept), stockExportFrom, stockExportTo, ["Date", "Ingredient", "Change", "Before", "After", "Reason"], (l: any) => [format(nepalWall(l.createdAt), "yyyy-MM-dd HH:mm"), l.ingredientName, l.changeAmount, l.stockBefore, l.stockAfter, l.reason], "stock-log", "pdf")}>PDF</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={wasteExportDialog} onOpenChange={setWasteExportDialog}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Export Waste Log ({wasteDept === "kitchen" ? "Kitchen" : "Drink/Coffee"})</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-1"><Label>From</Label><Input type="date" value={wasteExportFrom} onChange={e => setWasteExportFrom(e.target.value)} /></div>
            <div className="space-y-1"><Label>To</Label><Input type="date" value={wasteExportTo} onChange={e => setWasteExportTo(e.target.value)} /></div>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setWasteExportDialog(false)}>Cancel</Button>
            <Button variant="outline" onClick={() => exportWaste("csv")}>CSV</Button>
            <Button variant="outline" onClick={() => exportWaste("excel")}>Excel</Button>
            <Button onClick={() => exportWaste("pdf")}>PDF</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}