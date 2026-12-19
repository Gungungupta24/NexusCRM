import { Check, Circle, X } from 'lucide-react'
import { fitsBcrypt, PASSWORD_RULES } from './schemas.js'

// Live list of the new-password rules, ticked off while typing.
export function PasswordChecklist({ value = '', id }) {
  const tooLong = !fitsBcrypt(value)
  return (
    <ul id={id} className="mt-2 space-y-1 text-sm">
      {PASSWORD_RULES.map((rule) => {
        const met = rule.test(value)
        return (
          <li key={rule.label} className={`flex items-center gap-2 ${met ? 'text-emerald-700' : 'text-slate-500'}`}>
            {met ? <Check aria-hidden="true" className="size-4" /> : <Circle aria-hidden="true" className="size-3.5" />}
            {rule.label}
            <span className="sr-only">{met ? '(done)' : '(not yet)'}</span>
          </li>
        )
      })}
      {tooLong && (
        <li className="flex items-center gap-2 text-red-600">
          <X aria-hidden="true" className="size-4" />
          Too long (at most 72 bytes)
        </li>
      )}
    </ul>
  )
}
