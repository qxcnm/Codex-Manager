import { createContext } from "react";

// The preview has its own compact error UI and must never start a service.
export const TrayStartupError = createContext<{
  message: string;
  retry: () => void;
} | null>(null);
