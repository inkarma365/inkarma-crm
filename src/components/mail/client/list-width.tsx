"use client";

/** The draggable edge of the list (wide screens). The width is remembered on this device. */
import { useRef, useSyncExternalStore } from "react";
import { useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";

export const LIST_WIDTH = { min: 320, max: 560, initial: 400 };
const KEY = "mail:list-width";
const STEP = 16;

const listeners = new Set<() => void>();
let current: number | null = null;

const clamp = (w: number) => Math.min(LIST_WIDTH.max, Math.max(LIST_WIDTH.min, Math.round(w)));

function read(): number {
  if (current === null) {
    let stored = NaN;
    try {
      stored = Number(window.localStorage.getItem(KEY) ?? NaN);
    } catch {
      // private mode: the default width
    }
    current = Number.isFinite(stored) && stored > 0 ? clamp(stored) : LIST_WIDTH.initial;
  }
  return current;
}

function write(width: number) {
  current = clamp(width);
  try {
    window.localStorage.setItem(KEY, String(current));
  } catch {
    // not remembered
  }
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useListWidth = (): number => useSyncExternalStore(subscribe, read, () => LIST_WIDTH.initial);

export function ListResizer({ width }: { width: number }) {
  const t = useT(mailClient);
  const drag = useRef<{ x: number; width: number } | null>(null);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("list.widthAria")}
      aria-valuenow={width}
      aria-valuemin={LIST_WIDTH.min}
      aria-valuemax={LIST_WIDTH.max}
      tabIndex={0}
      onKeyDown={(e) => {
        const next = {
          ArrowLeft: width - STEP,
          ArrowRight: width + STEP,
          Home: LIST_WIDTH.min,
          End: LIST_WIDTH.max,
        }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        write(next);
      }}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag.current) write(drag.current.width + e.clientX - drag.current.x);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onDoubleClick={() => write(LIST_WIDTH.initial)}
      className="relative z-[5] -ml-1 hidden w-1 shrink-0 cursor-col-resize touch-none outline-none hover:bg-border focus-visible:bg-ring md:@min-[1100px]/mail:block"
    />
  );
}
