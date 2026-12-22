const MARKS = /\p{M}/gu;

/** What was typed and what is saved, in one form: "belanger" finds Bélanger. */
export const fold = (value) => String(value ?? "").normalize("NFD").replace(MARKS, "").toLowerCase();

/**
 * A number saved as one run of digits, written the way it is read here. One
 * that was typed with its own spaces, or is from elsewhere, is left alone.
 */
export function formatPhone(value) {
  const [, area, exchange, line] = /^(?:\+?1)?([2-9]\d{2})(\d{3})(\d{4})$/.exec(String(value || "").trim()) || [];
  return area ? `(${area}) ${exchange}-${line}` : value;
}
