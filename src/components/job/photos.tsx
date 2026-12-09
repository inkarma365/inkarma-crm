"use client";

import { Camera, ImagePlus, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useHydrated } from "@/hooks/use-hydrated";
import { photoThumbnail, resizePhoto } from "@/lib/image-resize";
import { uploadPhotoAction } from "@/app/(app)/progetti/[id]/actions";
import { useFormat, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import jobsDetail from "@/i18n/messages/jobs-detail";
import type { Translator } from "@/i18n/translate";

const MAX_BYTES = 8 * 1024 * 1024;
const DIRECT_MIMES = ["image/webp", "image/jpeg", "image/png"];

type Photo = { id: string; createdAt: Date | string };

type PhotoT = Translator<typeof jobsDetail.it>;

/** Turns a picked file into an uploadable blob, or an error message for the operator. */
async function prepare(file: File, t: PhotoT): Promise<Blob | string> {
  if (!file.type.startsWith("image/") && file.type !== "") return t("photos.notImage", { name: file.name });
  try {
    const out = await resizePhoto(file);
    return out.size > MAX_BYTES ? t("photos.tooLarge", { name: file.name }) : out;
  } catch {
    // not decodable here (e.g. HEIC on desktop Chrome): send it as-is only if the server accepts it
    if (!DIRECT_MIMES.includes(file.type)) return t("photos.badFormat", { name: file.name });
    return file.size > MAX_BYTES ? t("photos.tooLarge", { name: file.name }) : file;
  }
}

export function PhotosCard({ jobId, code, photos }: { jobId: string; code: string; photos: Photo[] }) {
  const hydrated = useHydrated();
  const t = useT(jobsDetail);
  const tc = useT(common);
  const format = useFormat();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const current = open === null ? null : photos[open];

  async function upload(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    setPending(files.length);
    for (const f of files) {
      const blob = await prepare(f, t);
      if (typeof blob === "string") {
        toast.error(blob);
      } else {
        const fd = new FormData();
        fd.append("file", blob, f.name);
        // the grid shows a ~360 px copy instead of the 1600 px photo (no server image library)
        const thumb = await photoThumbnail(blob).catch(() => null);
        if (thumb && thumb.type === blob.type) fd.append("thumb", thumb, `thumb-${f.name}`);
        try {
          const r = await uploadPhotoAction(jobId, fd);
          if (!r.ok) toast.error(t("photos.failed", { name: f.name, error: r.error }));
        } catch {
          toast.error(t("photos.uploadFailed", { name: f.name }));
        }
      }
      setPending((n) => n - 1);
    }
    setPending(0);
  }

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    void upload(list).finally(() => {
      e.target.value = ""; // allow picking the same file again
    });
  };

  return (
    <section aria-label={t("photos.aria")} className="space-y-3" data-hydrated={hydrated}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t("photos.title")}</h2>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 md:hidden"
            disabled={!hydrated || pending > 0}
            onClick={() => galleryRef.current?.click()}
          >
            <ImagePlus aria-hidden />
            {t("photos.gallery")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 md:h-9"
            disabled={!hydrated || pending > 0}
            onClick={() => cameraRef.current?.click()}
          >
            {pending > 0 ? <Loader2 className="animate-spin" aria-hidden /> : <Camera aria-hidden />}
            {pending > 0 ? tc("loading") : t("photos.add")}
          </Button>
        </div>
        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={onChange}
        />
        <input
          ref={galleryRef}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={onChange}
        />
      </div>
      {photos.length === 0 && pending === 0 ? (
        <p className="text-sm text-muted-foreground">{t("photos.empty")}</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {photos.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                className="block aspect-square w-full overflow-hidden rounded-md border bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                onClick={() => setOpen(i)}
                aria-label={t("photos.open", { n: i + 1 })}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- authenticated stream, no optimizer */}
                <img
                  src={`/api/files/${p.id}?v=thumb`}
                  alt={t("photos.alt", { n: i + 1, when: format.dateTime(p.createdAt) })}
                  width={360}
                  height={360}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover"
                />
              </button>
            </li>
          ))}
          {Array.from({ length: pending }, (_, i) => (
            <li key={`pending-${i}`}>
              <Skeleton className="aspect-square w-full rounded-md" />
            </li>
          ))}
        </ul>
      )}
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        {/* pt-12: room for the 44 px close button on phones */}
        <DialogContent className="max-w-[calc(100vw-1rem)] p-2 pt-12 sm:max-w-3xl md:pt-2">
          <DialogTitle className="sr-only">{open === null ? t("photos.dialogTitle") : t("photos.dialogTitleOf", { n: open + 1, code })}</DialogTitle>
          <DialogDescription className="sr-only">{current ? format.dateTime(current.createdAt) : ""}</DialogDescription>
          {current && open !== null && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/files/${current.id}`}
              alt={t("photos.dialogTitleOf", { n: open + 1, code })}
              className="max-h-[80dvh] w-full rounded-md object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
