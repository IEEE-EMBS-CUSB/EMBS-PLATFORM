"use client";

import { useState } from "react";
import {
  type PortalBannerLayoutMode,
  resolvePortalBannerLayout,
} from "@/lib/image-studio";
import { cn } from "@/lib/utils";

interface AdaptivePortalHeroProps {
  headerImageUrl: string;
  headerImageWidth?: number;
  headerImageHeight?: number;
  headerImageLayout?: PortalBannerLayoutMode;
  title: string;
  accentColor: string;
  children: React.ReactNode;
}

export function AdaptivePortalHero({
  headerImageUrl,
  headerImageWidth,
  headerImageHeight,
  headerImageLayout,
  title,
  accentColor,
  children,
}: AdaptivePortalHeroProps) {
  const [detected, setDetected] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);

  const detectedDims =
    detected && detected.url === headerImageUrl ? detected : null;
  const width = headerImageWidth ?? detectedDims?.width;
  const height = headerImageHeight ?? detectedDims?.height;
  const layout = resolvePortalBannerLayout({
    layout: headerImageLayout,
    width,
    height,
  });

  const handleImageLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    if (headerImageWidth && headerImageHeight) return;
    const img = event.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setDetected({
        url: headerImageUrl,
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
    }
  };

  if (layout === "poster") {
    return (
      <div
        data-slot="portal-event-hero"
        data-layout="poster"
        className="group mb-6 overflow-hidden rounded-xl border border-border bg-white shadow-xs"
      >
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:gap-6 sm:p-6">
          <div className="mx-auto w-[152px] shrink-0 overflow-hidden rounded-lg shadow-xs ring-1 ring-[#002855]/10 sm:mx-0 sm:w-[164px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={headerImageUrl}
              alt={title}
              onLoad={handleImageLoad}
              className="block h-auto max-h-[225px] w-full object-contain"
            />
          </div>
          <div className="min-w-0 flex-1">{children}</div>
        </div>
        <div
          className="h-1 w-full"
          style={{ backgroundColor: accentColor }}
          aria-hidden="true"
        />
      </div>
    );
  }

  return (
    <div
      data-slot="portal-event-hero"
      data-layout="wide"
      className="group mb-6 overflow-hidden rounded-xl border border-border bg-white shadow-xs"
    >
      <div
        className={cn(
          "relative w-full overflow-hidden bg-[#772583]",
          width && height && width / height >= 2.2
            ? "aspect-[3/1]"
            : "max-h-[340px] aspect-[16/9]"
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={headerImageUrl}
          alt={title}
          onLoad={handleImageLoad}
          className="h-full w-full object-cover"
        />
      </div>
      <div
        className="h-1 w-full"
        style={{ backgroundColor: accentColor }}
        aria-hidden="true"
      />
      {children}
    </div>
  );
}
