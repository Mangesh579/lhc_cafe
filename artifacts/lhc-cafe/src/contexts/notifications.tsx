import { useAccess } from "@/lib/access";
import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { useAuth } from "./auth";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
// both chimes in one call every 5 s, never slowed or paused while hidden (owner, 2026-12-23: kitchen and waiter devices
// in the background must still sound); an API without /live-signal (older than fix-speed-2) gets the two old calls
const POLL_INTERVAL = 5_000;
const OLD_API_RETRY_MS = 5 * 60_000;

const NEW_ORDER_SOUND_URL = "https://res.cloudinary.com/hrehqahe/video/upload/Order_aayo_zatsrf.3gp";
const BILL_REQUEST_SOUND_URL = "https://res.cloudinary.com/hrehqahe/video/upload/Bill_magyo_qi4myj.3gp";
const WAITER_REQUEST_SOUND_URL = "https://res.cloudinary.com/hrehqahe/video/upload/Bolayo_g2qslr.3gp";

interface NotificationContextType {
  tableRequests: any[];
  refreshRequests: () => void;
  // the fingerprint of the active-orders list while a page watches it (null: no fingerprint, e.g. an older API)
  ordersSignal: string | null;
  watchOrders: () => () => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const [tableRequests, setTableRequests] = useState<any[]>([]);
  const knownOrderKots = useRef<Map<number, number> | null>(null);
  const knownRequestIds = useRef<Set<number> | null>(null);
  const soundQueueRef = useRef<string[]>([]);
  const isPlayingRef = useRef(false);

  const playNextInQueue = () => {
    if (isPlayingRef.current || soundQueueRef.current.length === 0) return;
    const url = soundQueueRef.current.shift()!;
    isPlayingRef.current = true;
    try {
      const audio = new Audio(url);
      audio.volume = 0.7;
      audio.onended = () => { isPlayingRef.current = false; playNextInQueue(); };
      audio.onerror = () => { isPlayingRef.current = false; playNextInQueue(); };
      audio.play().catch(() => { isPlayingRef.current = false; playNextInQueue(); });
    } catch { isPlayingRef.current = false; playNextInQueue(); }
  };

  const enqueueSound = (url: string) => {
    soundQueueRef.current.push(url);
    playNextInQueue();
  };

  // new KOTs on pending orders: the new-order chime
  const takeKots = (orders: any[]) => {
    const currentKots = new Map<number, number>(orders.map((o: any) => [Number(o.id), Number(o.kot)] as [number, number]));
    if (knownOrderKots.current !== null) {
      const hasNew = [...currentKots].some(([id, kot]) => (knownOrderKots.current!.get(id) ?? 0) < kot);
      if (hasNew) enqueueSound(NEW_ORDER_SOUND_URL);
    }
    knownOrderKots.current = currentKots;
  };

  // table requests (Call Waiter / Request Bill): their chimes
  const takeRequests = (data: any[]) => {
    setTableRequests(data);
    const currentIds = new Set(data.map((req: any) => req.id));
    if (knownRequestIds.current !== null) {
      data.forEach((req: any) => {
        if (!knownRequestIds.current!.has(req.id)) {
          if (req.requestType === "waiter") enqueueSound(WAITER_REQUEST_SOUND_URL);
          else if (req.requestType === "bill") enqueueSound(BILL_REQUEST_SOUND_URL);
        }
      });
    }
    knownRequestIds.current = currentIds as Set<number>;
  };

  const [ordersSignal, setOrdersSignal] = useState<string | null>(null);
  const watchers = useRef(0);
  const oldApiUntil = useRef(0);
  const auth = () => ({ headers: { Authorization: `Bearer ${token}` } });

  // one poll, regardless of which page is open
  const poll = async () => {
    try {
      if (Date.now() >= oldApiUntil.current) {
        const r = await fetch(`${API_BASE}/api/live-signal${watchers.current > 0 ? "?orders=1" : ""}`, auth());
        if (r.ok) {
          const d = await r.json();
          takeKots(d.kots ?? []); takeRequests(d.tableRequests ?? []);
          setOrdersSignal(typeof d.activeOrders === "string" ? d.activeOrders : null);
          return;
        }
        if (r.status !== 404) return; // busy or refused: the next poll tries again
        oldApiUntil.current = Date.now() + OLD_API_RETRY_MS;
      }
      setOrdersSignal(null);
      const [o, q] = await Promise.all([fetch(`${API_BASE}/api/orders-signal`, auth()), fetch(`${API_BASE}/api/table-requests`, auth())]);
      if (o.ok) takeKots(await o.json());
      if (q.ok) takeRequests(await q.json());
    } catch { /* non-critical */ }
  };
  const pollRef = useRef(poll);
  pollRef.current = poll;

  // a page that shows the active orders (the Orders page) asks for their fingerprint while it is open
  const watchOrders = useCallback(() => {
    watchers.current += 1;
    if (watchers.current === 1) pollRef.current();
    return () => { watchers.current -= 1; if (watchers.current === 0) setOrdersSignal(null); };
  }, []);

  // Only a login that may see the POS or the Order Log (the server's rule for both routes); reception and housekeeping
  // got a 403 every few seconds before (app scan 2026-12-06)
  const { can } = useAccess();
  const mayPoll = can("pos") || can("order_log");
  useEffect(() => {
    if (!token || !user || !mayPoll) return;
    pollRef.current();
    const t = setInterval(() => pollRef.current(), POLL_INTERVAL);
    return () => clearInterval(t);
  }, [token, user, mayPoll]);

  return (
    <NotificationContext.Provider value={{ tableRequests, refreshRequests: () => { pollRef.current(); }, ordersSignal, watchOrders }}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error("useNotifications must be used within NotificationProvider");
  return ctx;
}