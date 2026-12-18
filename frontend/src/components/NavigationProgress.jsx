// A thin bar at the top of the window while the next page's code is downloading (lazy routes).
// Shown only after 150 ms, so fast navigations don't flash it.
import { useEffect, useState } from 'react'
import { useNavigation } from 'react-router'

export function NavigationProgress() {
  const loading = useNavigation().state === 'loading'
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!loading) return undefined
    const timer = setTimeout(() => setVisible(true), 150)
    return () => {
      clearTimeout(timer)
      setVisible(false)
    }
  }, [loading])

  if (!visible) return null
  return (
    <div role="progressbar" aria-label="Loading page" className="fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-indigo-100">
      <div className="nav-progress-bar h-full w-1/3 animate-[nav-progress_1s_ease-in-out_infinite] bg-indigo-600" />
    </div>
  )
}
