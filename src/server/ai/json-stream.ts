/**
 * Reads one top-level string field out of a JSON object that arrives in pieces, so the text of a
 * draft can be shown while the model writes it. Text before the object (prose, code fence) is
 * ignored; escapes split across pieces are held until they are whole.
 */
const ESCAPES: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

export function jsonStringFieldStream(field: string): (chunk: string) => string {
  let depth = 0;
  let inString = false;
  let isKey = false;
  let expectKey = false;
  let capturing = false;
  let finished = false;
  let key = "";
  let lastKey = "";
  /** The escape being read, without its backslash; null = none. */
  let escape: string | null = null;
  let highSurrogate = "";

  return (chunk) => {
    let out = "";
    const emit = (c: string) => {
      if (isKey) key += c;
      else if (capturing) {
        // never hand out half of a surrogate pair
        if (c >= "\uD800" && c <= "\uDBFF") highSurrogate = c;
        else {
          out += highSurrogate + c;
          highSurrogate = "";
        }
      }
    };
    for (let i = 0; i < chunk.length && !finished; i++) {
      const c = chunk[i];
      if (inString) {
        if (escape !== null) {
          escape += c;
          if (escape[0] !== "u") {
            emit(ESCAPES[escape] ?? escape);
            escape = null;
          } else if (escape.length === 5) {
            const code = Number.parseInt(escape.slice(1), 16);
            if (!Number.isNaN(code)) emit(String.fromCharCode(code));
            escape = null;
          }
        } else if (c === "\\") {
          escape = "";
        } else if (c === '"') {
          inString = false;
          if (isKey) lastKey = key;
          if (capturing) finished = true;
          isKey = false;
        } else {
          emit(c);
        }
        continue;
      }
      if (c === "{" || c === "[") {
        depth++;
        expectKey = c === "{" && depth === 1;
      } else if (c === "}" || c === "]") {
        depth--;
      } else if (c === '"' && depth > 0) {
        inString = true;
        isKey = depth === 1 && expectKey;
        capturing = depth === 1 && !expectKey && lastKey === field;
        if (isKey) key = "";
      } else if (c === ":" && depth === 1) {
        expectKey = false;
      } else if (c === "," && depth === 1) {
        expectKey = true;
        lastKey = "";
      }
    }
    return out;
  };
}
