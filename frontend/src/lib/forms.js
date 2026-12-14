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
