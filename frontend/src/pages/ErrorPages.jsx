import { isRouteErrorResponse, Link, useRouteError } from 'react-router'

function Message({ title, text }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <p className="text-sm font-semibold text-indigo-600">NexusCRM</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-slate-600">{text}</p>
      <Link to="/" className="mt-6 text-sm font-medium text-indigo-600 hover:text-indigo-700">
        Back to home
      </Link>
    </main>
  )
}

export function NotFoundPage() {
  return <Message title="Page not found" text="The page you are looking for does not exist." />
}

// Shown when a page throws while rendering (a bug), instead of a blank screen.
export function RouteErrorPage() {
  const error = useRouteError()
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />
  console.error(error)
  return <Message title="Something went wrong" text="An unexpected error occurred. Reload the page and try again." />
}
