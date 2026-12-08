/**
 * `i` and «Prepara risposta»: brings the draft panel into view and puts the cursor in the
 * instructions. It only ever presses the button marked `data-mail-prepare` («Prepara risposta»): never one that sends.
 */
export function focusAssistant(): void {
  const root = document.getElementById("bozza-assistente");
  if (!root) return;
  root.scrollIntoView({ block: "nearest" });
  const field = () => root.querySelector<HTMLElement>("[data-mail-instructions]") ?? root.querySelector<HTMLElement>("textarea");
  const found = field();
  if (found) return found.focus();
  const prepare = root.querySelector<HTMLElement>("button[data-mail-prepare]");
  if (!prepare) return root.focus();
  prepare.click();
  setTimeout(() => (field() ?? root).focus(), 50);
}
