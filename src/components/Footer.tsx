import { Link } from 'react-router-dom'
import { Mail, ShieldCheck } from 'lucide-react'
import {
  CAMPUS_NAME,
  COORDINATOR_CONTACT_PLACEHOLDER,
  INSTITUTION_NAME,
  PILOT_SCHOOL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO_SUBJECT,
} from '../lib/constants'
import { BrandMark } from './BrandMark'

const SUPPORT_MAILTO_URL = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(SUPPORT_MAILTO_SUBJECT)}`

export function Footer() {
  return (
    <footer className="border-t border-[#E8E8E8] bg-white">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <BrandMark />
            <p className="mt-4 max-w-md text-sm leading-relaxed text-[#6B7280]">
              {INSTITUTION_NAME}, {CAMPUS_NAME}. Initial campus pilot initiated with the{' '}
              <span className="font-medium text-[#202124]">{PILOT_SCHOOL}</span>.
            </p>
            <div className="mt-4 inline-flex items-start gap-2.5 rounded-lg border border-[#E8E8E8] bg-[#FAFAF8] px-3.5 py-2.5 text-xs leading-relaxed text-[#6B7280]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#B52F3B]" />
              <span>
                Independent student project prototype. Not an officially endorsed university
                service unless institutional approval is formally granted.
              </span>
            </div>
          </div>

          <div className="md:col-span-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#202124]">
              Directory
            </h2>
            <ul className="mt-3 space-y-2.5 text-sm">
              <li>
                <Link to="/" className="text-[#6B7280] transition-colors hover:text-[#B52F3B]">
                  Home
                </Link>
              </li>
              <li>
                <Link to="/donate" className="text-[#6B7280] transition-colors hover:text-[#B52F3B]">
                  Become a Donor
                </Link>
              </li>
              <li>
                <Link to="/request" className="text-[#6B7280] transition-colors hover:text-[#B52F3B]">
                  Request Blood
                </Link>
              </li>
              <li>
                <Link
                  to="/notifications/opt-out"
                  className="text-[#6B7280] transition-colors hover:text-[#B52F3B]"
                >
                  Opt Out of Alerts
                </Link>
              </li>
              <li>
                <Link
                  to="/coordinator/login"
                  className="text-[#6B7280] transition-colors hover:text-[#B52F3B]"
                >
                  Coordinator Login
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#202124]">
              Privacy &amp; Medical Disclaimer
            </h2>
            <p className="mt-3 text-xs leading-relaxed text-[#6B7280]">
              Donor contact details and student roll numbers are strictly private and accessible
              only to authorised Amritapuri coordinators. No public donor directory is exposed.
            </p>
            <p className="mt-2.5 text-xs leading-relaxed text-[#6B7280]">
              Amrita Lifeline is an informational campus directory and does not replace medical
              advice, donor screening, compatibility testing, or standard blood-bank procedures. All
              clinical decisions rest with the treating hospital or licensed blood bank.
            </p>
            <p className="mt-3 text-xs text-[#6B7280]">
              <span className="font-medium text-[#202124]">Coordinator contact:</span>{' '}
              {COORDINATOR_CONTACT_PLACEHOLDER}
            </p>
          </div>
        </div>

        {/* Feedback & Technical Support */}
        <div className="mt-10 rounded-2xl border border-[#E8E8E8] bg-[#FAFAF8] p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#202124]">
                Feedback &amp; Technical Support
              </h2>
              <p className="text-xs leading-relaxed text-[#6B7280] sm:text-sm">
                Have a suggestion, technical issue or feedback? We&apos;d love to hear from you.
              </p>
              <p className="text-xs text-[#6B7280]">
                Email:{' '}
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="font-medium text-[#B52F3B] underline-offset-2 hover:text-[#842632] hover:underline"
                >
                  {SUPPORT_EMAIL}
                </a>
              </p>
            </div>
            <a
              href={SUPPORT_MAILTO_URL}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-xs font-semibold text-[#202124] shadow-xs transition-colors hover:border-[#D9B7BA] hover:bg-[#F8E9EA]/50 hover:text-[#842632]"
            >
              <Mail className="h-3.5 w-3.5 text-[#B52F3B]" />
              Contact Support
            </a>
          </div>
        </div>

        <div className="mt-8 flex flex-col items-start justify-between gap-3 border-t border-[#E8E8E8] pt-6 text-xs text-[#6B7280] sm:flex-row sm:items-center">
          <p>
            Amrita Lifeline &middot; {INSTITUTION_NAME}, {CAMPUS_NAME}
          </p>
          <p>Pilot scope: Amritapuri campus only</p>
        </div>
      </div>
    </footer>
  )
}
