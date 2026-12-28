"use client";

import { type ReactNode, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const emptySubscribe = () => () => {};

interface ClientPortalProps {
  children: ReactNode;
}

export function ClientPortal({ children }: ClientPortalProps) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  if (!mounted || typeof document === "undefined") return null;
  return createPortal(children, document.body);
}
