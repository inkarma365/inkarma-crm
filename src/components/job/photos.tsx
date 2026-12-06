"use client";

import { Camera, ImagePlus, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime } from "@/lib/format";
import { photoThumbnail, resizePhoto } from "@/lib/image-resize";
import { uploadPhotoAction } from "@/app/(app)/progetti/[id]/actions";

const MAX_BYTES = 8 * 1024 * 1024;
const DIRECT_MIMES = ["image/webp", "image/jpeg", "image/png"];

type Photo = { id: string; createdAt: Date | string };

/** Turns a picked file into an uploadable blob, or an Italian error message. */
async function prepare(file: File): Promise<Blob | string> {
  if (!file.type.startsWith("image/") && file.type !== "") return `«${file.name}»: formato non supportato (serve un'immagine)`;
  try {
    const out = await resizePhoto(file);
    return out.size > MAX_BYTES ? `«${file.name}»: file troppo grande (massimo 8 MB)` : out;
  } catch {
    // not decodable here (e.g. HEIC on desktop Chrome): send it as-is only if the server accepts it
    if (!DIRECT_MIMES.includes(file.type)) return `«${file.name}»: formato non supportato, usa JPG, PNG o WebP`;
    return file.size > MAX_BYTES ? `«${file.name}»: file troppo grande (massimo 8 MB)` : file;
  }
}

export function PhotosCard({ jobId, code, photos }: { jobId: string; code: string; photos: Photo[] }) {
  const hydrated = useHydrated();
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
      const blob = await prepare(f);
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
          if (!r.ok) toast.error(`«${f.name}»: ${r.error}`);
        } catch {
          toast.error(`«${f.name}»: caricamento non riuscito`);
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
    <section aria-label="Allegati" className="space-y-3" data-hydrated={hydrated}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Allegati</h2>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 md:hidden"
            disabled={!hydrated || pending > 0}
            onClick={() => galleryRef.current?.click()}
          >
            <ImagePlus aria-hidden />
            Galleria
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 md:h-9"
            disabled={!hydrated || pending > 0}
            onClick={() => cameraRef.current?.click()}
          >
            {pending > 0 ? <Loader2 className="animate-spin" aria-hidden /> : <Camera aria-hidden />}
            {pending > 0 ? "Caricamento…" : "Aggiungi immagine"}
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
        <p className="text-sm text-muted-foreground">Nessun allegato. Aggiungi screenshot, bozze o immagini di riferimento.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {photos.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                className="block aspect-square w-full overflow-hidden rounded-md border bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                onClick={() => setOpen(i)}
                aria-label={`Apri allegato ${i + 1}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- authenticated stream, no optimizer */}
                <img
                  src={`/api/files/${p.id}?v=thumb`}
                  alt={`Allegato ${i + 1} del ${formatDateTime(p.createdAt)}`}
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
          <DialogTitle className="sr-only">{open === null ? "Allegato" : `Allegato ${open + 1} del progetto ${code}`}</DialogTitle>
          <DialogDescription className="sr-only">{current ? formatDateTime(current.createdAt) : ""}</DialogDescription>
          {current && open !== null && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/files/${current.id}`}
              alt={`Allegato ${open + 1} del progetto ${code}`}
              className="max-h-[80dvh] w-full rounded-md object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
