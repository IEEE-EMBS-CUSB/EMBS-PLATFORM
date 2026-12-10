"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import jsQR from "jsqr";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CameraOff,
  CheckCircle2,
  ExternalLink,
  Loader2,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Utensils,
} from "lucide-react";
import {
  quickScanCheckInAction,
  resetBookingAttendanceAction,
  resetRegistrationArrivalAction,
  setRegistrationCateringAction,
} from "@/app/events-admin/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCairoSlotTime } from "@/lib/events-slots";
import { formatDisplayDateTime } from "@/lib/format";
import { formatPhoneDisplay } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type { QuickScanCheckInResult } from "@/services/events/admin.service";

interface SessionOption {
  id: string;
  name: string;
  category: string;
  location: string | null;
}

interface QuickAttendeeLite {
  id: string;
  name: string;
  email: string;
  phone: string;
  nationalId: string | null;
  isApproved: boolean;
  isConfirmed: boolean;
}

interface QuickQrCheckInViewProps {
  campaignSlug: string;
  campaignTitle: string;
  hasSessions: boolean;
  hasCatering: boolean;
  canManageCatering: boolean;
  sessions: SessionOption[];
  attendees: QuickAttendeeLite[];
}

interface ScanHistoryEntry {
  key: string;
  scannedAt: string;
  result: QuickScanCheckInResult;
}

export function QuickQrCheckInView({
  campaignSlug,
  campaignTitle,
  hasSessions,
  hasCatering,
  canManageCatering,
  sessions,
  attendees,
}: QuickQrCheckInViewProps) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanRef = useRef<{ value: string; at: number }>({ value: "", at: 0 });
  const processingRef = useRef(false);

  const [mode, setMode] = useState<"arrival" | "session">("arrival");
  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    sessions[0]?.id ?? ""
  );
  const [facingMode, setFacingMode] = useState<"environment" | "user">(
    "environment"
  );
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [processing, setProcessing] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [latestResult, setLatestResult] = useState<QuickScanCheckInResult | null>(
    null
  );
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);

  const [manualInput, setManualInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const handleScanValue = useCallback(
    async (rawValue: string) => {
      const cleaned = rawValue.trim();
      if (!cleaned || processingRef.current) return;

      const now = Date.now();
      if (
        lastScanRef.current.value === cleaned &&
        now - lastScanRef.current.at < 2500
      ) {
        return;
      }
      lastScanRef.current = { value: cleaned, at: now };

      processingRef.current = true;
      setProcessing(true);
      setScanError(null);

      try {
        const res = await quickScanCheckInAction(campaignSlug, {
          scannedValue: cleaned,
          mode,
          sessionId: mode === "session" ? selectedSessionId : null,
        });

        if (!res.ok) {
          setScanError(res.error || "Unable to process QR code.");
          return;
        }

        setLatestResult(res);
        setHistory((prev) => [
          {
            key: `${res.attendee.id}-${Date.now()}`,
            scannedAt: new Date().toISOString(),
            result: res,
          },
          ...prev.slice(0, 9),
        ]);
        router.refresh();
      } catch {
        setScanError("Network error while processing check-in.");
      } finally {
        processingRef.current = false;
        setProcessing(false);
      }
    },
    [campaignSlug, mode, selectedSessionId, router]
  );

  const startCamera = useCallback(
    async (facing: "environment" | "user" = facingMode) => {
      stopCamera();
      setCameraError(null);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setCameraError(
          "Camera access is unavailable in this browser (HTTPS or localhost required). Use manual search below."
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraActive(true);
      } catch {
        setCameraError(
          "Camera permission was denied or no camera was detected. Allow camera access or use manual search below."
        );
      }
    },
    [facingMode, stopCamera]
  );

  // Frame decoding loop via jsQR
  useEffect(() => {
    if (!cameraActive) return;

    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (
        video &&
        canvas &&
        video.readyState === video.HAVE_ENOUGH_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        if (
          canvas.width !== video.videoWidth ||
          canvas.height !== video.videoHeight
        ) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = jsQR(
            imageData.data,
            imageData.width,
            imageData.height,
            { inversionAttempts: "dontInvert" }
          );
          if (decoded?.data) {
            void handleScanValue(decoded.data);
          }
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [cameraActive, handleScanValue]);

  // Clean up camera stream on unmount
  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  async function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    if (!manualInput.trim()) return;
    await handleScanValue(manualInput.trim());
    setManualInput("");
  }

  async function handleUndoLatest() {
    if (!latestResult) return;
    setBusyAction("undo");
    try {
      if (latestResult.sessionBooking) {
        const res = await resetBookingAttendanceAction(
          campaignSlug,
          latestResult.sessionBooking.bookingId,
          latestResult.attendee.id
        );
        if (res.ok) {
          setLatestResult(null);
          router.refresh();
        }
      } else {
        const res = await resetRegistrationArrivalAction(
          campaignSlug,
          latestResult.attendee.id
        );
        if (res.ok) {
          setLatestResult(null);
          router.refresh();
        }
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleCateringLatest() {
    if (!latestResult) return;
    setBusyAction("catering");
    try {
      const next = !latestResult.attendee.isCateringReceived;
      const res = await setRegistrationCateringAction(
        campaignSlug,
        latestResult.attendee.id,
        next
      );
      if (res.ok) {
        setLatestResult((prev) =>
          prev
            ? {
                ...prev,
                attendee: {
                  ...prev.attendee,
                  isCateringReceived: next,
                },
              }
            : null
        );
        router.refresh();
      }
    } finally {
      setBusyAction(null);
    }
  }

  const trimmedSearch = searchQuery.trim().toLowerCase();
  const searchMatches =
    trimmedSearch.length >= 2
      ? attendees
          .filter(
            (a) =>
              a.name.toLowerCase().includes(trimmedSearch) ||
              a.email.toLowerCase().includes(trimmedSearch) ||
              a.phone.toLowerCase().includes(trimmedSearch) ||
              (a.nationalId ?? "").toLowerCase().includes(trimmedSearch)
          )
          .slice(0, 8)
      : [];

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <Link
            href={`/events-admin/${encodeURIComponent(campaignSlug)}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00629b] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to {campaignTitle}
          </Link>
          <h1 className="mt-1 flex items-center gap-2 font-heading text-xl font-bold text-[#002855] sm:text-2xl">
            <QrCode className="h-6 w-6 shrink-0 text-[#772583]" aria-hidden="true" />
            <span>Quick QR Check-In Reader</span>
          </h1>
        </div>
      </div>

      {/* Mode Switcher: Arrival vs Session */}
      <div className="space-y-3 rounded-xl border border-border bg-white p-4 shadow-xs">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setMode("arrival");
              setScanError(null);
            }}
            className={cn(
              "rounded-lg border px-3 py-2.5 text-xs font-bold transition-colors sm:text-sm",
              mode === "arrival"
                ? "border-[#772583] bg-[#772583] text-white"
                : "border-border bg-white text-[#002855] hover:bg-[#f5edf7]"
            )}
          >
            Event Arrival Gate
          </button>
          <button
            type="button"
            disabled={!hasSessions || sessions.length === 0}
            onClick={() => {
              setMode("session");
              setScanError(null);
            }}
            className={cn(
              "rounded-lg border px-3 py-2.5 text-xs font-bold transition-colors disabled:opacity-50 sm:text-sm",
              mode === "session"
                ? "border-[#772583] bg-[#772583] text-white"
                : "border-border bg-white text-[#002855] hover:bg-[#f5edf7]"
            )}
          >
            Session Attendance
          </button>
        </div>

        {mode === "session" && sessions.length > 0 && (
          <div className="space-y-1">
            <label
              htmlFor="scan-session-select"
              className="block text-xs font-semibold text-[#002855]"
            >
              Active Session to Check Into
            </label>
            <select
              id="scan-session-select"
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-medium"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  [{s.category}] {s.name}
                  {s.location ? ` · ${s.location}` : ""}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Live Camera Scanner Card */}
      <div className="space-y-3 rounded-xl border border-border bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[#5a1b63]">
            Camera QR Scanner
          </p>
          <div className="flex flex-wrap gap-2">
            {cameraActive && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const next = facingMode === "environment" ? "user" : "environment";
                  setFacingMode(next);
                  void startCamera(next);
                }}
                className="h-9 gap-1.5 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Flip Camera
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => (cameraActive ? stopCamera() : void startCamera())}
              className={cn(
                "h-9 gap-1.5 text-xs font-semibold",
                cameraActive
                  ? "bg-[#ba0c2f] text-white hover:bg-[#990a26]"
                  : "bg-[#772583] text-white hover:bg-[#5a1b63]"
              )}
            >
              {cameraActive ? (
                <>
                  <CameraOff className="h-4 w-4" />
                  Stop Camera
                </>
              ) : (
                <>
                  <Camera className="h-4 w-4" />
                  Start Camera Scanner
                </>
              )}
            </Button>
          </div>
        </div>

        {cameraError && (
          <div
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-900"
          >
            {cameraError}
          </div>
        )}

        <div className="relative overflow-hidden rounded-xl border border-border bg-[#0f172a]">
          <video
            ref={videoRef}
            playsInline
            muted
            className={cn(
              "aspect-[4/3] w-full object-cover sm:aspect-video",
              !cameraActive && "hidden"
            )}
          />
          <canvas ref={canvasRef} className="hidden" />

          {cameraActive ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-48 w-48 rounded-xl border-4 border-[#ffc627] shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] sm:h-56 sm:w-56" />
              {processing && (
                <div className="absolute bottom-3 rounded-full bg-black/75 px-3 py-1 text-xs font-semibold text-white">
                  Checking in...
                </div>
              )}
            </div>
          ) : (
            <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 p-6 text-center text-white/80 sm:aspect-[16/7]">
              <QrCode className="h-10 w-10 text-[#ffc627]" aria-hidden="true" />
              <p className="text-sm font-semibold text-white">
                Tap &ldquo;Start Camera Scanner&rdquo; to scan attendee QR tickets
              </p>
              <p className="max-w-sm text-xs text-white/70">
                Point the rear camera at an attendee&apos;s QR code — check-in runs automatically on detection.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Scan Error Banner */}
      {scanError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#ba0c2f]/35 bg-[#ba0c2f]/10 p-4 text-sm font-semibold text-[#ba0c2f]"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{scanError}</span>
        </div>
      )}

      {/* Latest Scan Result Card */}
      {latestResult && (
        <div
          role="status"
          className={cn(
            "space-y-3 rounded-xl border-2 p-4 shadow-xs sm:p-5",
            latestResult.outcome === "checked_in_now"
              ? "border-[#78be20] bg-[#78be20]/10"
              : latestResult.outcome === "already_checked_in"
                ? "border-[#00629b] bg-[#ebf3f8]"
                : "border-[#ba0c2f] bg-[#ba0c2f]/10"
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p
                className={cn(
                  "flex items-center gap-1.5 text-sm font-bold",
                  latestResult.outcome === "checked_in_now"
                    ? "text-[#1e6b0a]"
                    : latestResult.outcome === "already_checked_in"
                      ? "text-[#00629b]"
                      : "text-[#ba0c2f]"
                )}
              >
                {latestResult.outcome === "checked_in_now" ||
                latestResult.outcome === "already_checked_in" ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0" />
                ) : (
                  <AlertTriangle className="h-5 w-5 shrink-0" />
                )}
                <span>{latestResult.message}</span>
              </p>
              <p className="mt-1 font-heading text-lg font-bold text-[#002855]">
                {latestResult.attendee.name}
              </p>
              <p className="text-xs text-muted-foreground">
                {latestResult.attendee.email} ·{" "}
                {formatPhoneDisplay(latestResult.attendee.phone)} ·{" "}
                {latestResult.attendee.university}
              </p>
              {latestResult.sessionBooking?.slotStart && (
                <p className="mt-1 text-xs font-bold text-[#5a1b63]">
                  Slot Time:{" "}
                  {formatCairoSlotTime(
                    new Date(latestResult.sessionBooking.slotStart)
                  )}
                </p>
              )}
            </div>

            <Link
              href={`/events-admin/${encodeURIComponent(campaignSlug)}/attendees/${encodeURIComponent(latestResult.attendee.id)}`}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-[#00629b] hover:bg-muted"
            >
              Full Card <ExternalLink className="h-3 w-3" />
            </Link>
          </div>

          {(latestResult.outcome === "checked_in_now" ||
            latestResult.outcome === "already_checked_in") && (
            <div className="flex flex-wrap gap-2 pt-1">
              {hasCatering && canManageCatering && (
                <Button
                  type="button"
                  size="sm"
                  disabled={busyAction === "catering"}
                  variant={
                    latestResult.attendee.isCateringReceived
                      ? "outline"
                      : "default"
                  }
                  onClick={handleToggleCateringLatest}
                  className={cn(
                    "h-9 gap-1.5 text-xs font-semibold",
                    !latestResult.attendee.isCateringReceived &&
                      "bg-[#00629b] text-white hover:bg-[#004e7c]"
                  )}
                >
                  {busyAction === "catering" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Utensils className="h-3.5 w-3.5" />
                  )}
                  {latestResult.attendee.isCateringReceived
                    ? "Catering Received (Reset)"
                    : "Mark Catering Received"}
                </Button>
              )}

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busyAction === "undo"}
                onClick={handleUndoLatest}
                className="h-9 gap-1.5 bg-white text-xs font-semibold text-[#002855]"
              >
                {busyAction === "undo" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                Undo / Reset Check-In
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Manual Search & Paste QR Fallback */}
      <div className="space-y-4 rounded-xl border border-border bg-white p-4 shadow-xs sm:p-5">
        <div className="space-y-2">
          <label
            htmlFor="quick-search-attendee"
            className="block text-xs font-bold uppercase tracking-wider text-[#002855]"
          >
            Instant Name / Phone / Email Check-In (Fallback)
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="quick-search-attendee"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Type 2+ characters of name, email, phone, or National ID..."
              className="pl-9"
            />
          </div>

          {searchMatches.length > 0 && (
            <div className="divide-y divide-border rounded-lg border border-border">
              {searchMatches.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#002855]">
                      {a.name}
                    </p>
                    <p className="truncate text-muted-foreground">
                      {a.email} · {formatPhoneDisplay(a.phone)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={processing}
                    onClick={() => {
                      void handleScanValue(a.id);
                      setSearchQuery("");
                    }}
                    className="h-8 bg-[#772583] px-3 text-xs text-white hover:bg-[#5a1b63]"
                  >
                    {mode === "session" ? "Check Into Session" : "Check In"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <form
          onSubmit={handleManualSubmit}
          className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row"
        >
          <Input
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="Or paste scanned QR URL / attendee UUID..."
            className="flex-1 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={processing || !manualInput.trim()}
            className="h-9 px-4 text-xs font-semibold"
          >
            {processing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              "Process QR"
            )}
          </Button>
        </form>
      </div>

      {/* Recent Scans Feed */}
      {history.length > 0 && (
        <div className="rounded-xl border border-border bg-white p-4 shadow-xs">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Recent Scans ({history.length})
          </h2>
          <ul className="divide-y divide-border text-xs">
            {history.map((item) => (
              <li
                key={item.key}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-[#002855]">
                    {item.result.attendee.name}
                  </span>{" "}
                  <span className="text-muted-foreground">
                    — {item.result.message}
                  </span>
                </div>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {formatDisplayDateTime(item.scannedAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
