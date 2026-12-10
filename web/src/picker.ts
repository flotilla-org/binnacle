// The Subject Picker's request and its ends: what the picker's keys do, and
// how a pick fills the form's field or leaves it as it was. The dialog
// that shows the picker is `pickerdialog.ts`.

/**
 * A request to fill parameter `param` of Row Action `action` from the
 * Subject Picker, as `GridOptions.onPickSubject` gets it: rows of address
 * kind `kind` from table `view` (else the kind's root table), narrowed by
 * the `where` clause with `row.subject` bound to `subject`, the invoking
 * row's address when the form has one target.
 */
export interface SubjectPick {
  action: string;
  param: string;
  kind: string;
  view: string | null;
  where: string | null;
  subject: string | null;
}

/** The modifier and key of a key press, as `pickerKey` reads it. */
export interface PickerKey {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** What a key on the picker's grid does: Enter picks the focused row, Esc cancels; `null` leaves it to the grid. */
export function pickerKey(e: PickerKey): "pick" | "cancel" | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === "Enter" && !e.shiftKey) return "pick";
  if (e.key === "Escape") return "cancel";
  return null;
}

/** The part of the wasm Grid a pending pick is ended through. */
export interface PickingGrid {
  row_form(): unknown;
  fill_param(index: number, text: string): void;
  pick_cancelled(): void;
}

/** Ends the pending pick of `form`: fills the field it is for with `address`, or, with `null`, leaves it as it was. */
export function endPick(form: PickingGrid, address: string | null): void {
  const open = form.row_form() as { field?: unknown } | null;
  if (address !== null && typeof open?.field === "number") form.fill_param(open.field, address);
  else form.pick_cancelled();
}
