import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ClipboardList,
  Lock,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { BLOOD_GROUPS, CAMPUS_NAME, INSTITUTION_NAME, PILOT_SCHOOL } from '../lib/constants'

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Register your blood group',
    description:
      'Amritapuri students, faculty, and staff voluntarily submit their blood group, department, and institutional contact details.',
    Icon: UserPlus,
  },
  {
    step: '02',
    title: 'Submit a blood request when needed',
    description:
      'Anyone facing a medical requirement can submit hospital, unit, and urgency details through the public request form.',
    Icon: ClipboardList,
  },
  {
    step: '03',
    title: 'Authorised coordinator outreach',
    description:
      'An authorised campus coordinator privately reviews the request, searches the directory, and contacts potential donors directly.',
    Icon: UserCheck,
  },
] as const

const PILLARS = [
  {
    title: 'Campus Community Participation',
    description:
      'Built specifically for the Amritapuri campus community, starting with an initial pilot in the School of Biotechnology and open to other Amritapuri departments.',
    Icon: Users,
  },
  {
    title: 'Voluntary Registration',
    description:
      'Every donor record is submitted voluntarily with explicit consent. Registrants can ask a coordinator to update or withdraw their details at any time.',
    Icon: ShieldCheck,
  },
  {
    title: 'Privacy by Design',
    description:
      'There is no public donor directory. Names, phone numbers, and institutional emails remain hidden from public visitors and protected by database security rules.',
    Icon: Lock,
  },
] as const

export function Home() {
  return (
    <PublicLayout>
      {/* Hero Section */}
      <section className="border-b border-[#E8E8E8] bg-white">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-12 lg:gap-10 lg:px-8 lg:py-24">
          <div className="lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#E8E8E8] bg-[#FAFAF8] px-3.5 py-1.5 text-xs font-medium text-[#6B7280]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#B52F3B]" aria-hidden="true" />
              <span>
                {INSTITUTION_NAME}, Amritapuri &middot; {PILOT_SCHOOL} Pilot
              </span>
            </div>

            <h1 className="mt-6 font-display text-3xl font-bold leading-[1.15] tracking-tight text-[#202124] sm:text-5xl">
              One campus. One community.{' '}
              <span className="text-[#B52F3B]">A lifeline when it matters.</span>
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-[#6B7280] sm:text-lg">
              Connecting people across Amritapuri through a simple, voluntary blood donor
              directory.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link
                to="/donate"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-6 py-3.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#842632]"
              >
                Become a Donor
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/request"
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#E8E8E8] bg-white px-6 py-3.5 text-sm font-semibold text-[#202124] transition-colors hover:border-[#D9B7BA] hover:bg-[#FAFAF8]"
              >
                Request Blood
              </Link>
            </div>

            <p className="mt-5 text-xs text-[#6B7280]">
              Voluntary directory for {CAMPUS_NAME} students, faculty, and staff. Donor records are
              never publicly listed.
            </p>
          </div>

          {/* Right-side abstract visual composition */}
          <div className="lg:col-span-5">
            <div className="relative rounded-2xl border border-[#E8E8E8] bg-[#FAFAF8] p-6 sm:p-8">
              <div className="flex items-center justify-between border-b border-[#E8E8E8] pb-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#842632]">
                    Amritapuri Directory Model
                  </p>
                  <p className="mt-0.5 text-sm font-medium text-[#202124]">
                    Private, coordinator-mediated connection
                  </p>
                </div>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F8E9EA] text-[#B52F3B]">
                  <Lock className="h-4 w-4" />
                </span>
              </div>

              {/* Abstract Campus Network & Blood Group Grid */}
              <div className="mt-6 space-y-4">
                <div className="grid grid-cols-4 gap-2.5">
                  {BLOOD_GROUPS.map((group, idx) => (
                    <div
                      key={group}
                      className={[
                        'flex h-12 items-center justify-center rounded-xl border text-sm font-semibold',
                        idx === 0 || idx === 6
                          ? 'border-[#D9B7BA] bg-[#F8E9EA] text-[#842632]'
                          : 'border-[#E8E8E8] bg-white text-[#202124]',
                      ].join(' ')}
                    >
                      {group}
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-[#E8E8E8] bg-white p-4">
                  <div className="flex items-center justify-between text-xs text-[#6B7280]">
                    <span>Public Intake</span>
                    <span className="h-px flex-1 mx-3 bg-[#E8E8E8]" />
                    <span>Protected Database</span>
                    <span className="h-px flex-1 mx-3 bg-[#E8E8E8]" />
                    <span>Coordinator</span>
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-[#6B7280]">
                    Registrations and blood requests are stored securely. Only authorised campus
                    coordinators can search donor records and initiate manual outreach.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Blood Group Section */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#B52F3B]">
            Directory Coverage
          </p>
          <h2 className="mt-2 font-display text-2xl font-bold text-[#202124] sm:text-3xl">
            All eight blood groups
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#6B7280] sm:text-base">
            Eligible Amritapuri community members from every ABO and Rh group can register their
            details in the campus directory.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-2 gap-3.5 sm:grid-cols-4 sm:gap-4">
          {BLOOD_GROUPS.map((group) => (
            <div
              key={group}
              className="card-surface card-interactive flex flex-col justify-between rounded-2xl p-5"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#F8E9EA] text-xs font-semibold text-[#842632]">
                  {group.endsWith('+') ? 'Rh+' : 'Rh−'}
                </span>
                <span
                  className="h-2 w-2 rounded-full bg-[#B52F3B]/35"
                  aria-hidden="true"
                />
              </div>
              <div className="mt-5">
                <p className="font-display text-2xl font-bold tracking-tight text-[#202124] sm:text-3xl">
                  {group}
                </p>
                <p className="mt-1 text-xs text-[#6B7280]">Blood Group</p>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-5 text-xs leading-relaxed text-[#6B7280]">
          Note: Displaying blood groups does not establish medical compatibility. All donor
          eligibility screening, cross-matching, and transfusion decisions are performed
          exclusively by qualified hospital or blood-bank staff.
        </p>
      </section>

      {/* How It Works */}
      <section className="border-y border-[#E8E8E8] bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#B52F3B]">
              Process
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#202124] sm:text-3xl">
              How Amrita Lifeline works
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#6B7280] sm:text-base">
              A straightforward three-step workflow designed around simplicity and privacy.
            </p>
          </div>

          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {HOW_IT_WORKS_STEPS.map(({ step, title, description, Icon }) => (
              <div
                key={step}
                className="flex flex-col justify-between rounded-2xl border border-[#E8E8E8] bg-[#FAFAF8] p-6"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E8E8E8] bg-white text-[#B52F3B]">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="font-display text-xs font-semibold tracking-wider text-[#6B7280]">
                      STEP {step}
                    </span>
                  </div>
                  <h3 className="mt-6 font-display text-lg font-semibold text-[#202124]">
                    {title}
                  </h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#6B7280]">{description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Why Amrita Lifeline */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#B52F3B]">
            Principles
          </p>
          <h2 className="mt-2 font-display text-2xl font-bold text-[#202124] sm:text-3xl">
            Why Amrita Lifeline
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#6B7280] sm:text-base">
            Designed as a focused campus directory that puts community trust and data protection
            first.
          </p>
        </div>

        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {PILLARS.map(({ title, description, Icon }) => (
            <div key={title} className="card-surface rounded-2xl p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F8E9EA] text-[#842632]">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="mt-5 font-display text-lg font-semibold text-[#202124]">{title}</h3>
              <p className="mt-2.5 text-sm leading-relaxed text-[#6B7280]">{description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Call to Action Section */}
      <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-[#E8E8E8] bg-white p-8 shadow-xs sm:p-12">
          <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-center">
            <div className="max-w-2xl">
              <span className="inline-block rounded-full bg-[#F8E9EA] px-3 py-1 text-xs font-semibold text-[#842632]">
                Amritapuri Campus Community
              </span>
              <h2 className="mt-4 font-display text-2xl font-bold text-[#202124] sm:text-3xl">
                Ready to add your name to the campus directory?
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#6B7280] sm:text-base">
                Students, faculty, and staff across Amritapuri—starting with the School of
                Biotechnology pilot—can register voluntarily in under two minutes.
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row lg:shrink-0">
              <Link
                to="/donate"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#B52F3B] px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#842632]"
              >
                Become a Donor
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/request"
                className="inline-flex items-center justify-center rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] px-6 py-3.5 text-sm font-semibold text-[#202124] transition-colors hover:border-[#D9B7BA] hover:bg-white"
              >
                Request Blood
              </Link>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  )
}
