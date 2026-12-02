"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { APP_UPDATED, APP_UPDATED_EVENT, isStaleDeployment } from "@/lib/app-updated";

/** On every page: when a request fails because TestMaker was redeployed, ask to reload. */
export function UpdateBanner() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const onUpdated = () => setShow(true);
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isStaleDeployment(e.reason)) {
        e.preventDefault();
        setShow(true);
      }
    };
    const onError = (e: ErrorEvent) => {
      if (isStaleDeployment(e.error ?? e.message)) setShow(true);
    };
    window.addEventListener(APP_UPDATED_EVENT, onUpdated);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener(APP_UPDATED_EVENT, onUpdated);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);

  if (!show) return null;
  return (
    <div role="alert" className="fixed inset-x-0 top-0 z-[100] bg-amber-100 border-b border-amber-300 text-amber-900 text-sm" data-testid="app-updated">
      <div className="container mx-auto px-4 py-2 flex flex-wrap items-center justify-center gap-3">
        <span>{APP_UPDATED}</span>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center gap-1 rounded-md bg-amber-900 text-white px-3 py-1 text-xs font-semibold"
        >
          <RefreshCw className="h-3 w-3" /> Reload
        </button>
      </div>
    </div>
  );
}
