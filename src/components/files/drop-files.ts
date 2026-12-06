/** Is a drag carrying files (and not, say, a selected piece of text)? */
export function dragHasFiles(dt: DataTransfer | null | undefined): boolean {
  return Array.from(dt?.types ?? []).includes("Files");
}

/**
 * The files of a drop, and how many folders were left out: a dropped folder reaches the page as an
 * empty pseudo-file that can't be read, so it is detected (webkitGetAsEntry) and skipped.
 * Must be called synchronously inside the drop handler: the items are cleared afterwards.
 */
export function extractDroppedFiles(dt: DataTransfer): { files: File[]; folders: number } {
  const files: File[] = [];
  let folders = 0;
  const items = Array.from(dt.items ?? []);
  if (items.length === 0) return { files: Array.from(dt.files ?? []), folders };
  for (const it of items) {
    if (it.kind !== "file") continue;
    if (it.webkitGetAsEntry?.()?.isDirectory) folders++;
    else {
      const f = it.getAsFile();
      if (f) files.push(f);
    }
  }
  return { files, folders };
}

export function foldersSkippedMessage(folders: number): { title: string; description: string } {
  return {
    title: folders === 1 ? "Una cartella non è stata caricata" : `${folders} cartelle non sono state caricate`,
    description: "Crea la cartella e carica dentro i file, uno alla volta o tutti insieme.",
  };
}
