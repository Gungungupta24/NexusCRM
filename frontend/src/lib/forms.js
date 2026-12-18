// Only the fields the user edited, for PATCH requests. Sending the whole form would
// overwrite changes a colleague made to other fields in the meantime.
export const pickDirty = (values, dirtyFields) =>
  Object.fromEntries(Object.entries(values).filter(([key]) => dirtyFields[key]))

// Validation errors are shown under their field; anything else goes in an alert above the form.
export const formErrorMessage = (error) => (error && error.code !== 'VALIDATION_ERROR' ? error.message : null)

// Maps backend validation details [{ path, message }] onto react-hook-form fields,
// so a server-side rule shows up under the right input. Returns true if anything matched.
// Also for other codes whose details name a field (e.g. DUPLICATE_EMAIL: [{ path: 'email' }]).
export function applyServerErrors(error, setError) {
  if (!Array.isArray(error?.details)) return false
  let matched = false
  for (const issue of error.details) {
    if (issue.path) {
      setError(issue.path, { type: 'server', message: issue.message })
      matched = true
    }
  }
  return matched
}

// A half-filled date input has the value '', exactly like an empty one, so a schema can't tell
// them apart and an optional date would be dropped silently. Only the browser knows the
// difference (validity.badInput). This wraps a resolver and reports such fields as errors.
export const rejectIncompleteDates = (resolver) => async (values, context, options) => {
  const result = await resolver(values, context, options)
  const incomplete = Object.entries(options.fields).filter(([, field]) => field.ref?.validity?.badInput)
  if (incomplete.length === 0) return result
  const errors = incomplete.map(([name, { ref }]) => {
    const message = ref.type === 'date' ? 'Fill in the whole date' : 'Fill in the whole date and time'
    return [name, { type: 'incomplete', message, ref }]
  })
  return { values: {}, errors: { ...result.errors, ...Object.fromEntries(errors) } }
}
