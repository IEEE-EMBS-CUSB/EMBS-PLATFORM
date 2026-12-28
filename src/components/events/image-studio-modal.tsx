"use client";

import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Crop,
  Eraser,
  Loader2,
  Pipette,
  RotateCw,
  Scissors,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ClientPortal } from "@/components/ui/client-portal";
import {
  isAiBgModelCached,
  removeBackgroundWithAi,
} from "@/lib/ai-background-removal";
import {
  ASPECT_PRESETS,
  autoSampleCornerColor,
  type BgRemovalMode,
  canvasHasTransparency,
  canvasToOptimizedFile,
  computeTrimRect,
  cropCanvas,
  type CropRectNorm,
  fitCropToAspect,
  hexToRgb,
  imageElementToCanvas,
  loadImageElementFromBlob,
  removeBackgroundSmart,
  rgbToHex,
  rotateCanvas90,
} from "@/lib/image-studio";
import { cn } from "@/lib/utils";

type StudioTab = "crop" | "bg";
type BgAppliedMode = "none" | "instant" | "ai";
type PreviewBackdrop = "checker" | "white" | "purple";

interface CanvasSnapshot {
  working: HTMLCanvasElement;
  bgSource: HTMLCanvasElement;
  bgApplied: BgAppliedMode;
}

function renderInstantBgRemoval(
  sourceCanvas: HTMLCanvasElement,
  options: {
    targetHex: string;
    tolerance: number;
    feather: number;
    mode: BgRemovalMode;
  }
): HTMLCanvasElement | null {
  const srcCtx = sourceCanvas.getContext("2d");
  if (!srcCtx) return null;
  const srcData = srcCtx.getImageData(
    0,
    0,
    sourceCanvas.width,
    sourceCanvas.height
  );
  const result = removeBackgroundSmart(srcData, {
    targetRgb: hexToRgb(options.targetHex),
    tolerance: options.tolerance,
    feather: options.feather,
    mode: options.mode,
  });
  const out = document.createElement("canvas");
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const outCtx = out.getContext("2d");
  if (!outCtx) return null;
  outCtx.putImageData(
    new ImageData(new Uint8ClampedArray(result.data), result.width, result.height),
    0,
    0
  );
  return out;
}

interface DragState {
  kind: "move" | "nw" | "ne" | "sw" | "se";
  startX: number;
  startY: number;
  startRect: CropRectNorm;
}

export interface ImageStudioModalProps {
  open: boolean;
  kind: "header" | "logo";
  source: File | string | null;
  originalSource?: string | null;
  onClose: () => void;
  onApply: (result: { file: File; width: number; height: number }) => Promise<void>;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatProgressLabel(key: string, current: number, total: number): string {
  const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  if (key.includes("fetch")) {
    return `Downloading AI model once (cached across dashboard)… ${pct}%`;
  }
  return `Removing background with AI… ${pct}%`;
}

export function ImageStudioModal({
  open,
  kind,
  source,
  originalSource,
  onClose,
  onApply,
}: ImageStudioModalProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>(
    kind === "logo" ? "bg" : "crop"
  );
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>(
    kind === "logo" ? "checker" : "purple"
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [originalCanvas, setOriginalCanvas] = useState<HTMLCanvasElement | null>(
    null
  );
  const [bgSourceCanvas, setBgSourceCanvas] = useState<HTMLCanvasElement | null>(
    null
  );
  const [workingCanvas, setWorkingCanvas] = useState<HTMLCanvasElement | null>(
    null
  );
  const [bgApplied, setBgApplied] = useState<BgAppliedMode>("none");
  const [history, setHistory] = useState<CanvasSnapshot[]>([]);
  const [fileBaseName, setFileBaseName] = useState("event-image");
  const hasSavedOriginal =
    Boolean(originalSource) &&
    typeof source === "string" &&
    originalSource !== source;

  const previewDataUrl = useMemo(
    () => (workingCanvas ? workingCanvas.toDataURL("image/png") : null),
    [workingCanvas]
  );

  const [aspectId, setAspectId] = useState<string>("free");
  const [cropRect, setCropRect] = useState<CropRectNorm>({
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });
  const cropStageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const [bgMode, setBgMode] = useState<BgRemovalMode>("edge");
  const [targetHex, setTargetHex] = useState("#ffffff");
  const [tolerance, setTolerance] = useState(18);
  const [feather, setFeather] = useState(4);
  const [eyedropperActive, setEyedropperActive] = useState(false);
  const [aiCached, setAiCached] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiProgress, setAiProgress] = useState<string | null>(null);

  const activeAspectRatio = useMemo(
    () => ASPECT_PRESETS.find((p) => p.id === aspectId)?.ratio ?? null,
    [aspectId]
  );

  useEffect(() => {
    if (!open || !source) return;
    let cancelled = false;

    void isAiBgModelCached().then((cached) => {
      if (!cancelled) setAiCached(cached);
    });

    (async () => {
      if (cancelled) return;
      setActiveTab(kind === "logo" ? "bg" : "crop");
      setBackdrop(kind === "logo" ? "checker" : "purple");
      setError(null);
      setEyedropperActive(false);
      setLoading(true);
      try {
        let blob: Blob;
        if (source instanceof File) {
          blob = source;
          setFileBaseName(source.name.replace(/\.[^/.]+$/, "") || `event-${kind}`);
        } else {
          const res = await fetch(source);
          if (!res.ok) throw new Error(`Could not load image (HTTP ${res.status}).`);
          blob = await res.blob();
          setFileBaseName(`event-${kind}`);
        }
        const img = await loadImageElementFromBlob(blob);
        if (cancelled) return;
        const currentCanvas = imageElementToCanvas(img);

        let savedOriginalCanvas: HTMLCanvasElement | null = null;
        if (
          originalSource &&
          typeof source === "string" &&
          originalSource !== source
        ) {
          try {
            const origRes = await fetch(originalSource);
            if (origRes.ok) {
              const origBlob = await origRes.blob();
              const origImg = await loadImageElementFromBlob(origBlob);
              if (!cancelled) {
                savedOriginalCanvas = imageElementToCanvas(origImg);
              }
            }
          } catch {
            savedOriginalCanvas = null;
          }
        }
        if (cancelled) return;

        const trueOriginal = savedOriginalCanvas ?? currentCanvas;
        const useSavedAsBgSource =
          Boolean(savedOriginalCanvas) && canvasHasTransparency(currentCanvas);
        const initialBgSource = useSavedAsBgSource
          ? savedOriginalCanvas!
          : currentCanvas;

        const ctx = initialBgSource.getContext("2d");
        if (ctx) {
          const sampled = autoSampleCornerColor(
            ctx.getImageData(0, 0, initialBgSource.width, initialBgSource.height)
          );
          setTargetHex(rgbToHex(sampled));
        }
        setOriginalCanvas(trueOriginal);
        setBgSourceCanvas(initialBgSource);
        setWorkingCanvas(currentCanvas);
        setBgApplied("none");
        setHistory([]);
        setAspectId("free");
        setCropRect({ x: 0, y: 0, width: 1, height: 1 });
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not load image for editing."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, source, originalSource, kind]);

  useEffect(() => {
    if (!open || bgApplied !== "instant" || !bgSourceCanvas) return;
    const timer = window.setTimeout(() => {
      const out = renderInstantBgRemoval(bgSourceCanvas, {
        targetHex,
        tolerance,
        feather,
        mode: bgMode,
      });
      if (out) setWorkingCanvas(out);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, bgApplied, bgSourceCanvas, bgMode, targetHex, tolerance, feather]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving && !aiBusy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, saving, aiBusy, onClose]);

  if (!open) return null;

  const pushSnapshot = (
    nextWorking: HTMLCanvasElement,
    nextBgSource: HTMLCanvasElement,
    nextBgApplied: BgAppliedMode
  ) => {
    if (workingCanvas && bgSourceCanvas) {
      setHistory((prev) => [
        ...prev.slice(-9),
        { working: workingCanvas, bgSource: bgSourceCanvas, bgApplied },
      ]);
    }
    setWorkingCanvas(nextWorking);
    setBgSourceCanvas(nextBgSource);
    setBgApplied(nextBgApplied);
    setCropRect({ x: 0, y: 0, width: 1, height: 1 });
  };

  const handleUndo = () => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setWorkingCanvas(previous.working);
      setBgSourceCanvas(previous.bgSource);
      setBgApplied(previous.bgApplied);
      setCropRect({ x: 0, y: 0, width: 1, height: 1 });
      return prev.slice(0, -1);
    });
  };

  const handleReset = () => {
    if (!originalCanvas) return;
    setWorkingCanvas(originalCanvas);
    setBgSourceCanvas(originalCanvas);
    setBgApplied("none");
    setHistory([]);
    setAspectId("free");
    setCropRect({ x: 0, y: 0, width: 1, height: 1 });
    setError(null);
  };

  const handleSelectAspect = (nextId: string) => {
    setAspectId(nextId);
    if (!workingCanvas) return;
    const preset = ASPECT_PRESETS.find((p) => p.id === nextId);
    setCropRect(
      fitCropToAspect(
        workingCanvas.width,
        workingCanvas.height,
        preset?.ratio ?? null
      )
    );
  };

  const handleRotate = () => {
    if (!workingCanvas || !bgSourceCanvas) return;
    const rotatedWorking = rotateCanvas90(workingCanvas);
    const rotatedSource =
      bgSourceCanvas === workingCanvas
        ? rotatedWorking
        : rotateCanvas90(bgSourceCanvas);
    pushSnapshot(rotatedWorking, rotatedSource, bgApplied);
    if (activeAspectRatio) {
      setCropRect(
        fitCropToAspect(
          rotatedWorking.width,
          rotatedWorking.height,
          activeAspectRatio
        )
      );
    }
  };

  const handleApplyCrop = () => {
    if (!workingCanvas || !bgSourceCanvas) return;
    const croppedWorking = cropCanvas(workingCanvas, cropRect);
    const croppedSource =
      bgSourceCanvas === workingCanvas
        ? croppedWorking
        : cropCanvas(bgSourceCanvas, cropRect);
    pushSnapshot(croppedWorking, croppedSource, bgApplied);
    setAspectId("free");
  };

  const handleSampleCorners = () => {
    const sampleCanvas = bgSourceCanvas ?? workingCanvas;
    if (!sampleCanvas) return;
    const ctx = sampleCanvas.getContext("2d");
    if (!ctx) return;
    const rgb = autoSampleCornerColor(
      ctx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height)
    );
    setTargetHex(rgbToHex(rgb));
  };

  const handleEyedropperClick = (event: ReactMouseEvent<HTMLImageElement>) => {
    const sampleCanvas = bgSourceCanvas ?? workingCanvas;
    if (!eyedropperActive || !sampleCanvas) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((event.clientY - rect.top) / rect.height, 0, 1);
    const px = Math.min(
      sampleCanvas.width - 1,
      Math.floor(nx * sampleCanvas.width)
    );
    const py = Math.min(
      sampleCanvas.height - 1,
      Math.floor(ny * sampleCanvas.height)
    );
    const ctx = sampleCanvas.getContext("2d");
    if (!ctx) return;
    const pixel = ctx.getImageData(px, py, 1, 1).data;
    setTargetHex(rgbToHex({ r: pixel[0], g: pixel[1], b: pixel[2] }));
    setEyedropperActive(false);
  };

  const handleInstantRemoveBg = () => {
    if (!bgSourceCanvas || !workingCanvas) return;
    const out = renderInstantBgRemoval(bgSourceCanvas, {
      targetHex,
      tolerance,
      feather,
      mode: bgMode,
    });
    if (!out) return;
    if (bgApplied !== "instant") {
      pushSnapshot(out, bgSourceCanvas, "instant");
    } else {
      setWorkingCanvas(out);
    }
  };

  const handleRestoreBg = () => {
    if (!bgSourceCanvas || bgApplied === "none") return;
    pushSnapshot(bgSourceCanvas, bgSourceCanvas, "none");
  };

  const handleTrim = () => {
    if (!workingCanvas || !bgSourceCanvas) return;
    const trimRect = computeTrimRect(workingCanvas, 8);
    if (!trimRect) return;
    const trimmedWorking = cropCanvas(workingCanvas, trimRect);
    const trimmedSource =
      bgSourceCanvas === workingCanvas
        ? trimmedWorking
        : cropCanvas(bgSourceCanvas, trimRect);
    pushSnapshot(trimmedWorking, trimmedSource, bgApplied);
  };

  const handleAiCutout = async () => {
    if (!bgSourceCanvas || aiBusy || bgApplied === "ai") return;
    setAiBusy(true);
    setError(null);
    setAiProgress(
      aiCached
        ? "Removing background with cached AI model…"
        : "Preparing AI model (downloads once, cached across dashboard)…"
    );
    try {
      const inputBlob = await new Promise<Blob>((resolve, reject) => {
        bgSourceCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Canvas export failed."))),
          "image/png"
        );
      });
      const resultBlob = await removeBackgroundWithAi(
        inputBlob,
        ({ key, current, total }) => {
          setAiProgress(formatProgressLabel(key, current, total));
        }
      );
      const img = await loadImageElementFromBlob(resultBlob);
      pushSnapshot(imageElementToCanvas(img), bgSourceCanvas, "ai");
      setAiCached(true);
      setAiProgress(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "AI background removal failed. Try the instant remover instead."
      );
      setAiProgress(null);
    } finally {
      setAiBusy(false);
    }
  };

  const startCropDrag = (
    dragKind: DragState["kind"],
    event: ReactPointerEvent<HTMLElement>
  ) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      kind: dragKind,
      startX: event.clientX,
      startY: event.clientY,
      startRect: cropRect,
    };
  };

  const moveCropDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    const stage = cropStageRef.current;
    if (!drag || !stage || !workingCanvas) return;

    const bounds = stage.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    const dx = (event.clientX - drag.startX) / bounds.width;
    const dy = (event.clientY - drag.startY) / bounds.height;
    const sr = drag.startRect;
    const minSize = 0.08;

    if (drag.kind === "move") {
      setCropRect({
        ...sr,
        x: clamp(sr.x + dx, 0, 1 - sr.width),
        y: clamp(sr.y + dy, 0, 1 - sr.height),
      });
      return;
    }

    let left = sr.x;
    let top = sr.y;
    let right = sr.x + sr.width;
    let bottom = sr.y + sr.height;

    if (drag.kind.includes("w")) left = clamp(sr.x + dx, 0, right - minSize);
    if (drag.kind.includes("e"))
      right = clamp(sr.x + sr.width + dx, left + minSize, 1);
    if (drag.kind.includes("n")) top = clamp(sr.y + dy, 0, bottom - minSize);
    if (drag.kind.includes("s"))
      bottom = clamp(sr.y + sr.height + dy, top + minSize, 1);

    let width = right - left;
    let height = bottom - top;

    if (activeAspectRatio) {
      const imgAspect = workingCanvas.width / workingCanvas.height;
      const normAspect = activeAspectRatio / imgAspect;
      height = width / normAspect;
      if (top + height > 1) {
        height = 1 - top;
        width = height * normAspect;
      }
      if (left + width > 1) {
        width = 1 - left;
        height = width / normAspect;
      }
      if (width < minSize) {
        width = minSize;
        height = width / normAspect;
      }
    }

    setCropRect({
      x: clamp(left, 0, 1 - width),
      y: clamp(top, 0, 1 - height),
      width: clamp(width, minSize, 1),
      height: clamp(height, minSize, 1),
    });
  };

  const endCropDrag = () => {
    dragRef.current = null;
  };

  const handleSave = async () => {
    if (!workingCanvas || saving) return;
    setSaving(true);
    setError(null);
    try {
      const isCropped =
        cropRect.x > 0.002 ||
        cropRect.y > 0.002 ||
        cropRect.width < 0.998 ||
        cropRect.height < 0.998;
      const finalCanvas = isCropped
        ? cropCanvas(workingCanvas, cropRect)
        : workingCanvas;
      const optimized = await canvasToOptimizedFile(finalCanvas, fileBaseName);
      await onApply(optimized);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to upload edited image."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <ClientPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Image and logo studio"
        onClick={() => !saving && !aiBusy && onClose()}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-white text-[#002855] shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div>
            <h3 className="font-heading text-base font-bold">
              {kind === "logo" ? "Logo Studio" : "Poster & Banner Studio"}
            </h3>
            <p className="text-xs text-muted-foreground">
              {workingCanvas
                ? `${workingCanvas.width}×${workingCanvas.height}px`
                : "Loading image…"}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close image studio"
            disabled={saving || aiBusy}
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-[#002855] hover:bg-[#f5edf7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 overflow-auto lg:grid-cols-[minmax(0,1fr)_280px]">
          <div
            style={
              backdrop === "checker"
                ? {
                    backgroundColor: "#f3f4f6",
                    backgroundImage:
                      'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2716%27 height=%2716%27 viewBox=%270 0 16 16%27%3E%3Crect width=%278%27 height=%278%27 fill=%27%23e5e7eb%27/%3E%3Crect x=%278%27 y=%278%27 width=%278%27 height=%278%27 fill=%27%23e5e7eb%27/%3E%3C/svg%3E")',
                    backgroundSize: "16px 16px",
                  }
                : undefined
            }
            className={cn(
              "relative flex min-h-[340px] flex-col items-center justify-center gap-3 overflow-hidden p-5",
              backdrop === "white" && "bg-white",
              backdrop === "purple" && "bg-[#772583]"
            )}
          >
            {loading ? (
              <div className="flex items-center gap-2 text-sm text-[#002855]">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading image…
              </div>
            ) : previewDataUrl && workingCanvas ? (
              <div
                ref={cropStageRef}
                className="relative inline-block max-h-[58vh] max-w-full select-none touch-none leading-none"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewDataUrl}
                  alt="Image studio preview"
                  draggable={false}
                  onClick={handleEyedropperClick}
                  className={cn(
                    "block max-h-[58vh] max-w-full",
                    eyedropperActive ? "cursor-crosshair" : "cursor-default"
                  )}
                />
                {activeTab === "crop" && (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 overflow-hidden"
                    >
                      <div
                        style={{
                          left: `${cropRect.x * 100}%`,
                          top: `${cropRect.y * 100}%`,
                          width: `${cropRect.width * 100}%`,
                          height: `${cropRect.height * 100}%`,
                          boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
                        }}
                        className="absolute"
                      />
                    </div>
                    <div
                      onPointerDown={(e) => startCropDrag("move", e)}
                      onPointerMove={moveCropDrag}
                      onPointerUp={endCropDrag}
                      onPointerCancel={endCropDrag}
                      style={{
                        left: `${cropRect.x * 100}%`,
                        top: `${cropRect.y * 100}%`,
                        width: `${cropRect.width * 100}%`,
                        height: `${cropRect.height * 100}%`,
                      }}
                      className="absolute box-border cursor-move border-2 border-[#ffc627]"
                    >
                      {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                        <span
                          key={corner}
                          onPointerDown={(e) => startCropDrag(corner, e)}
                          onPointerMove={moveCropDrag}
                          onPointerUp={endCropDrag}
                          onPointerCancel={endCropDrag}
                          className={cn(
                            "absolute h-3.5 w-3.5 rounded-full border-2 border-[#002855] bg-[#ffc627]",
                            corner.includes("n") && "-top-1.5",
                            corner.includes("s") && "-bottom-1.5",
                            corner.includes("w") && "-left-1.5",
                            corner.includes("e") && "-right-1.5",
                            corner === "nw" || corner === "se"
                              ? "cursor-nwse-resize"
                              : "cursor-nesw-resize"
                          )}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No image loaded.</p>
            )}

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["checker", "Gray Check"],
                  ["white", "White"],
                  ["purple", "EMBS Purple"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setBackdrop(id)}
                  className={cn(
                    "h-7 rounded-full border bg-white px-3 text-[11px] font-semibold text-[#002855]",
                    backdrop === id
                      ? "border-2 border-[#772583]"
                      : "border-border"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative z-10 flex flex-col gap-3.5 border-t border-border bg-white p-4 lg:border-t-0 lg:border-l">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab("crop")}
                className={cn(
                  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-semibold",
                  activeTab === "crop"
                    ? "bg-[#772583] text-white"
                    : "border border-border bg-white text-[#002855]"
                )}
              >
                <Crop className="h-3.5 w-3.5" /> Crop
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("bg")}
                className={cn(
                  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-semibold",
                  activeTab === "bg"
                    ? "bg-[#772583] text-white"
                    : "border border-border bg-white text-[#002855]"
                )}
              >
                <Eraser className="h-3.5 w-3.5" /> Remove BG
              </button>
            </div>

            {activeTab === "crop" ? (
              <div className="space-y-2">
                <p className="text-xs font-bold">Aspect Ratio</p>
                <div className="flex flex-col gap-1.5">
                  {ASPECT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectAspect(preset.id)}
                      className={cn(
                        "rounded-md border px-2.5 py-1.5 text-left text-xs",
                        aspectId === preset.id
                          ? "border-2 border-[#772583] font-bold text-[#772583]"
                          : "border-border font-medium text-[#002855]"
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleRotate}
                    className="h-8 flex-1 gap-1 text-xs"
                  >
                    <RotateCw className="h-3.5 w-3.5" /> Rotate
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleApplyCrop}
                    className="h-8 flex-1 bg-[#002855] text-xs text-white hover:bg-[#001d3d]"
                  >
                    Apply Crop
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-2 border-b border-border pb-3">
                  <p className="text-xs font-bold">Instant Logo Remover</p>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label="Target background color"
                      value={targetHex}
                      onChange={(e) => setTargetHex(e.target.value)}
                      className="h-8 w-9 cursor-pointer rounded border border-border p-0"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleSampleCorners}
                      className="h-8 flex-1 text-[11px]"
                    >
                      Auto Corners
                    </Button>
                    <button
                      type="button"
                      title="Pick background color from image"
                      onClick={() => setEyedropperActive((prev) => !prev)}
                      className={cn(
                        "inline-flex h-8 w-8 items-center justify-center rounded-md border",
                        eyedropperActive
                          ? "border-2 border-[#772583] text-[#772583]"
                          : "border-border text-[#002855]"
                      )}
                    >
                      <Pipette className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ["edge", "Edges only"],
                        ["global", "All matching"],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setBgMode(mode)}
                        className={cn(
                          "h-7 rounded-md border text-[11px] font-semibold",
                          bgMode === mode
                            ? "border-2 border-[#772583] text-[#772583]"
                            : "border-border text-[#002855]"
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <label className="block text-[11px]">
                    Tolerance: {tolerance}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={tolerance}
                      onChange={(e) => setTolerance(Number(e.target.value))}
                      className="mt-0.5 w-full"
                    />
                  </label>

                  <label className="block text-[11px]">
                    Edge softness: {feather}
                    <input
                      type="range"
                      min={0}
                      max={30}
                      value={feather}
                      onChange={(e) => setFeather(Number(e.target.value))}
                      className="mt-0.5 w-full"
                    />
                  </label>

                  {bgApplied !== "none" && (
                    <div className="flex items-center justify-between gap-2 rounded-md bg-[#f5edf7] px-2.5 py-1.5 text-[11px] font-semibold text-[#5a1b63]">
                      <span>
                        {bgApplied === "instant"
                          ? "Applied from original · sliders update live"
                          : "AI cutout applied from original"}
                      </span>
                      <button
                        type="button"
                        onClick={handleRestoreBg}
                        className="shrink-0 font-bold text-[#772583] underline"
                      >
                        Restore BG
                      </button>
                    </div>
                  )}

                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleInstantRemoveBg}
                      className="h-8 flex-1 bg-[#002855] text-xs text-white hover:bg-[#001d3d]"
                    >
                      {bgApplied === "instant" ? "Re-run from Original" : "Remove BG"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleTrim}
                      className="h-8 gap-1 text-[11px]"
                    >
                      <Scissors className="h-3 w-3" /> Trim
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">AI Cutout</span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-bold",
                        aiCached
                          ? "bg-[#ebf3f8] text-[#00629b]"
                          : "bg-[#f5edf7] text-[#772583]"
                      )}
                    >
                      {aiCached ? "Model Cached" : "~40 MB once"}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={aiBusy || !bgSourceCanvas || bgApplied === "ai"}
                    onClick={() => void handleAiCutout()}
                    className={cn(
                      "h-8 w-full gap-1.5 text-xs text-white",
                      bgApplied === "ai"
                        ? "bg-[#00629b] opacity-80"
                        : "bg-[#772583] hover:bg-[#5a1b63]"
                    )}
                  >
                    {aiBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {aiBusy
                      ? "Processing…"
                      : bgApplied === "ai"
                        ? "AI Cutout Applied"
                        : "Run AI Cutout"}
                  </Button>
                  {aiProgress && (
                    <p className="text-[11px] text-muted-foreground">{aiProgress}</p>
                  )}
                </div>
              </div>
            )}

            <div className="mt-auto flex gap-1.5 pt-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={history.length === 0}
                onClick={handleUndo}
                className="h-8 flex-1 gap-1 text-xs"
              >
                <Undo2 className="h-3.5 w-3.5" /> Undo
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleReset}
                className="h-8 flex-1 text-xs"
              >
                {hasSavedOriginal ? "Reset to Original" : "Reset"}
              </Button>
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-md bg-[#ba0c2f]/10 p-2 text-[11px] font-medium text-[#ba0c2f]"
              >
                {error}
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving || aiBusy}
            onClick={onClose}
            className="h-9 text-xs"
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || aiBusy || !workingCanvas}
            onClick={() => void handleSave()}
            className="h-9 gap-1.5 bg-[#772583] text-xs font-semibold text-white hover:bg-[#5a1b63]"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {saving ? "Uploading…" : "Apply & Upload"}
          </Button>
        </div>
      </div>
      </div>
    </ClientPortal>
  );
}
