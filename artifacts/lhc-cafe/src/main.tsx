import "@/lib/apiRoute"; // first: the optional café-network route (does nothing without VITE_LAN_API_BASE)
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { setBaseUrl } from "@workspace/api-client-react";

setBaseUrl(import.meta.env.VITE_API_BASE || "http://localhost:3000");

createRoot(document.getElementById("root")!).render(<App />);
