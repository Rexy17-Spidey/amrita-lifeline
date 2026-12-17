import { BLOOD_GROUPS } from '../lib/constants'
import type { BloodGroup } from '../types/database'

interface BloodGroupSelectorProps {
  value: BloodGroup | ''
  onChange: (group: BloodGroup) => void
  error?: string
  label?: string
  required?: boolean
}

export function BloodGroupSelector({
  value,
  onChange,
  error,
  label = 'Blood Group',
  required = true,
}: BloodGroupSelectorProps) {
  return (
    <fieldset>
      <legend className="mb-2 block text-sm font-medium text-[#202124]">
        {label}
        {required && <span className="ml-1 text-[#B52F3B]">*</span>}
      </legend>
      <div
        className="grid grid-cols-4 gap-2.5 sm:gap-3"
        role="radiogroup"
        aria-label={label}
      >
        {BLOOD_GROUPS.map((group) => {
          const selected = value === group
          return (
            <button
              key={group}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(group)}
              className={[
                'flex h-12 items-center justify-center rounded-xl border text-sm font-semibold transition-all sm:h-13 sm:text-base',
                selected
                  ? 'border-[#B52F3B] bg-[#F8E9EA] text-[#842632] shadow-xs'
                  : 'border-[#E8E8E8] bg-white text-[#202124] hover:border-[#D9B7BA] hover:bg-[#FAFAF8]',
              ].join(' ')}
            >
              {group}
            </button>
          )
        })}
      </div>
      {error && (
        <p className="mt-2 text-xs font-medium text-[#B52F3B]" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}
