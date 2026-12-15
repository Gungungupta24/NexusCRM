// Only the fields the user edited, for PATCH requests. Sending the whole form would
// overwrite changes a colleague made to other fields in the meantime.
export const pickDirty = (values, dirtyFields) =>
  Object.fromEntries(Object.entries(values).filter(([key]) => dirtyFields[key]))

// Validation errors are shown under their field; anything else goes in an alert above the form.
export const formErrorMessage = (error) => (error && error.code !== 'VALIDATION_ERROR' ? error.message : null)

// Maps backend validation details [{ path, message }] onto react-hook-form fields,
// so a server-side rule shows up under the right input. Returns true if anything matched.
export function applyServerErrors(error, setError) {
  if (error?.code !== 'VALIDATION_ERROR' || !Array.isArray(error.details)) return false
  let matched = false
  for (const issue of error.details) {
    if (issue.path) {
      setError(issue.path, { type: 'server', message: issue.message })
      matched = true
    }
  }
  return matched
}
