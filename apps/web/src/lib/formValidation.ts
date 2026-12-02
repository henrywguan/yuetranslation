export type FieldValidityState = {
  dirty: boolean
  touched: boolean
  invalid: boolean
}

export function createFieldValidity(): FieldValidityState {
  return { dirty: false, touched: false, invalid: false }
}

/**
 * Mirrors native `:user-invalid`: editing alone never marks a field invalid
 * prematurely, while blur-after-edit or failed submit validation activates
 * `aria-invalid="true"` and keeps it synchronized live until fixed.
 */
export function markFieldChange(state: FieldValidityState, isValid: boolean): FieldValidityState {
  if (state.touched) {
    return { dirty: true, touched: true, invalid: !isValid }
  }
  if (state.dirty && !state.invalid) return state
  return { dirty: true, touched: false, invalid: false }
}

export function markFieldBlur(state: FieldValidityState, isValid: boolean): FieldValidityState {
  if (!state.dirty && !state.touched) return state
  return { dirty: state.dirty, touched: true, invalid: !isValid }
}

export function markFieldInvalid(state: FieldValidityState): FieldValidityState {
  return { dirty: state.dirty, touched: true, invalid: true }
}

export function toAriaInvalid(state: FieldValidityState): true | undefined {
  return state.touched && state.invalid ? true : undefined
}
