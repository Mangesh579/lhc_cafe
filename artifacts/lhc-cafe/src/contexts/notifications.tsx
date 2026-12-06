import { useAccess } from "@/lib/access";
import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { useAuth } from "./auth";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const ORDER_POLL_INTERVAL = 5_000;
const REQUEST_POLL_INTERVAL = 5_000;

const NEW_ORDER_SOUND_URL = "https://res.cloudinary.com/hrehqahe/video/upload/Order_aayo_zatsrf.3gp";
const BILL_REQUEST_SOUND_URL = "https://res.cloudinary.com/hrehqahe/video/upload/Bill_magyo_qi4myj.3gp";
const WAITER_REQUEST_SOUND_URL = "https://res.cloudinary.com/hrehqahe/video/upload/Bolayo_g2qslr.3gp";

interface NotificationContextType {
  tableRequests: any[];
  refreshRequests: () => void;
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

  // Poll orders for new pending ones, regardless of which page is open
  const pollOrders = async () => {
    try {
      const r = await fetch(`${API_BASE}/api/orders-signal`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) return;
      const orders = await r.json();
      const currentKots = new Map<number, number>((orders as any[]).map((o: any) => [Number(o.id), Number(o.kot)] as [number, number]));
      if (knownOrderKots.current !== null) {
        const hasNew = [...currentKots].some(([id, kot]) => (knownOrderKots.current!.get(id) ?? 0) < kot);
        if (hasNew) enqueueSound(NEW_ORDER_SOUND_URL);
      }
      knownOrderKots.current = currentKots;
    } catch { /* non-critical */ }
  };

  // Poll table requests (Call Waiter / Request Bill), regardless of which page is open
  const pollRequests = async () => {
    try {
      const r = await fetch(`${API_BASE}/api/table-requests`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) return;
      const data = await r.json();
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
    } catch { /* non-critical */ }
  };

  // Only a login that may see the POS or the Order Log (the server's rule for both routes); reception and housekeeping
  // got a 403 every few seconds before (app scan 2026-12-06)
  const { can } = useAccess();
  const mayPoll = can("pos") || can("order_log");
  useEffect(() => {
    if (!token || !user || !mayPoll) return;
    pollOrders(); pollRequests();
    const orderInterval = setInterval(pollOrders, ORDER_POLL_INTERVAL);
    const requestInterval = setInterval(pollRequests, REQUEST_POLL_INTERVAL);
    return () => { clearInterval(orderInterval); clearInterval(requestInterval); };
  }, [token, user, mayPoll]);

  return (
    <NotificationContext.Provider value={{ tableRequests, refreshRequests: pollRequests }}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error("useNotifications must be used within NotificationProvider");
  return ctx;
}