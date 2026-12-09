"use client";

/**
 * The HTML of an email, in the sandboxed frame served by `/api/posta/messaggi/<id>/corpo`. Scripts
 * never run there; `allow-same-origin` only lets this page measure the document to size the frame.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";

const SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 30_000;

export const bodyUrl = (messageId: string, images?: boolean): string =>
  `/api/posta/messaggi/${encodeURIComponent(messageId)}/corpo${images === undefined ? "" : `?immagini=${images ? 1 : 0}`}`;

export function MessageFrame({
  messageId,
  images,
  title,
  onBlocked,
}: {
  messageId: string;
  /** Undefined: what the preference for the sender says. */
  images?: boolean;
  title: string;
  /** How many external images the server left out. */
  onBlocked: (count: number) => void;
}) {
  const t = useT(mailClient);
  const src = bodyUrl(messageId, images);
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [height, setHeight] = useState(MIN_HEIGHT);
  const [loaded, setLoaded] = useState<{ src: string; ok: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => () => observer.current?.disconnect(), []);

  const onLoad = useCallback(() => {
    const doc = frame.current?.contentDocument;
    const body = doc?.body;
    // an error answer is not a page of ours: never show it
    if (!doc || !body || body.dataset.immaginiBloccate === undefined) {
      setLoaded({ src, ok: false });
      return;
    }
    setLoaded({ src, ok: true });
    onBlocked(Number(body.dataset.immaginiBloccate) || 0);
    const measure = () => {
      // the body, not the root: the root follows the frame and would only ever grow
      const content = Math.max(body.scrollHeight, Math.ceil(body.getBoundingClientRect().height));
      const root = doc.documentElement;
      const scrollbar = root.scrollWidth > root.clientWidth ? 16 : 0;
      setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, content + scrollbar)));
    };
    observer.current?.disconnect();
    observer.current = new ResizeObserver(measure);
    observer.current.observe(body);
    measure();
  }, [onBlocked, src]);

  const failed = loaded?.src === src && !loaded.ok;

  return (
    <div className="overflow-hidden rounded-lg border bg-white">
      {failed ? (
        <div role="alert" className="space-y-3 p-6 text-center text-sm text-neutral-700">
          <p>{t("frame.failed")}</p>
          <Button
            variant="outline"
            size="sm"
            className="border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-100 hover:text-neutral-900"
            onClick={() => {
              setLoaded(null);
              setAttempt((n) => n + 1);
            }}
          >
            {t("retry")}
          </Button>
        </div>
      ) : (
        <>
          {loaded?.src !== src && (
            <div aria-hidden className="space-y-2 p-4">
              <Skeleton className="h-3 w-3/4 bg-neutral-200" />
              <Skeleton className="h-3 w-1/2 bg-neutral-200" />
            </div>
          )}
          <iframe
            key={`${src}:${attempt}`}
            ref={frame}
            title={title}
            src={src}
            sandbox={SANDBOX}
            onLoad={onLoad}
            className="block w-full border-0 bg-white"
            style={{ height: loaded?.src === src ? height : 0 }}
          />
        </>
      )}
    </div>
  );
}
