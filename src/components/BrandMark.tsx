import { Link } from 'react-router-dom'

interface BrandMarkProps {
  compact?: boolean
}

/**
 * Replaceable brand mark component for Amrita Lifeline.
 * Swap the SVG emblem below when official institutional branding is approved.
 */
export function BrandMark({ compact = false }: BrandMarkProps) {
  return (
    <Link
      to="/"
      className="group inline-flex items-center gap-3 focus-visible:rounded-lg"
      aria-label="Amrita Lifeline Home"
    >
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E8E8E8] bg-white shadow-xs transition-colors group-hover:border-[#D9B7BA]">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="text-[#B52F3B]"
        >
          <path
            d="M12 2.75C12 2.75 6 9.4 6 14.1C6 17.41 8.69 20.1 12 20.1C15.31 20.1 18 17.41 18 14.1C18 9.4 12 2.75 12 2.75Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="#F8E9EA"
          />
          <path
            d="M12 11.25V16.25M9.5 13.75H14.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="flex flex-col">
        <span className="font-display text-base font-semibold tracking-tight text-[#202124] sm:text-[17px]">
          Amrita Lifeline
        </span>
        {!compact && (
          <span className="text-[11px] font-medium tracking-wide text-[#6B7280]">
            Amritapuri Campus Directory
          </span>
        )}
      </span>
    </Link>
  )
}
