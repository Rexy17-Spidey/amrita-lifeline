import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Loader2, Mail, Shield, UserCheck, UserMinus, UserPlus } from 'lucide-react'
import { Modal } from './Modal'
import { StatusAlert } from './StatusAlert'
import {
  addExistingCoordinator,
  deactivateCoordinator,
  fetchManagedCoordinators,
  inviteCoordinator,
  reactivateCoordinator,
} from '../lib/api'
import { formatDisplayDate, isValidEmail } from '../lib/validation'
import type {
  CoordinatorActivationStatus,
  ManagedCoordinatorView,
} from '../types/database'

interface ManageCoordinatorsPanelProps {
  currentUserId: string
}

const ACTIVATION_LABELS: Record<CoordinatorActivationStatus, string> = {
  active: 'Active',
  invited_pending: 'Invited (Pending)',
  deactivated: 'Deactivated',
}

const ACTIVATION_BADGE_CLASSES: Record<CoordinatorActivationStatus, string> = {
  active: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  invited_pending: 'border-amber-200 bg-amber-50 text-amber-800',
  deactivated: 'border-[#E8E8E8] bg-[#FAFAF8] text-[#6B7280]',
}

export function ManageCoordinatorsPanel({ currentUserId }: ManageCoordinatorsPanelProps) {
  const [coordinators, setCoordinators] = useState<ManagedCoordinatorView[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [addMode, setAddMode] = useState<'invite' | 'existing'>('invite')
  const [formErrors, setFormErrors] = useState<{ fullName?: string; email?: string }>({})
  const [submitting, setSubmitting] = useState(false)

  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const [targetToDeactivate, setTargetToDeactivate] = useState<ManagedCoordinatorView | null>(
    null,
  )
  const [rowActionLoading, setRowActionLoading] = useState(false)

  const loadCoordinators = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const list = await fetchManagedCoordinators()
      setCoordinators(list)
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load authorised coordinators.',
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadCoordinators()
  }, [loadCoordinators])

  const activeOwnerCount = coordinators.filter(
    (c) => c.role === 'owner' && c.is_active,
  ).length

  async function handleAddSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return

    setActionMessage(null)
    setActionError(null)

    const nextErrors: { fullName?: string; email?: string } = {}
    if (fullName.trim().length < 2 || fullName.trim().length > 120) {
      nextErrors.fullName = 'Please enter a full name (2 to 120 characters).'
    }
    if (!isValidEmail(email)) {
      nextErrors.email = 'Please enter a valid email address.'
    }
    setFormErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    setSubmitting(true)
    try {
      const res =
        addMode === 'invite'
          ? await inviteCoordinator(email.trim().toLowerCase(), fullName.trim())
          : await addExistingCoordinator(email.trim().toLowerCase(), fullName.trim())

      setActionMessage(res.message)
      setFullName('')
      setEmail('')
      await loadCoordinators()
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to add coordinator.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  async function confirmDeactivate() {
    if (!targetToDeactivate || rowActionLoading) return
    setRowActionLoading(true)
    setActionError(null)
    setActionMessage(null)
    try {
      const res = await deactivateCoordinator(targetToDeactivate.user_id)
      setActionMessage(res.message)
      setTargetToDeactivate(null)
      await loadCoordinators()
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to deactivate coordinator.',
      )
    } finally {
      setRowActionLoading(false)
    }
  }

  async function handleReactivate(coord: ManagedCoordinatorView) {
    if (rowActionLoading) return
    setRowActionLoading(true)
    setActionError(null)
    setActionMessage(null)
    try {
      const res = await reactivateCoordinator(coord.user_id)
      setActionMessage(res.message)
      await loadCoordinators()
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to reactivate coordinator.',
      )
    } finally {
      setRowActionLoading(false)
    }
  }

  return (
    <section aria-label="Manage coordinators" className="space-y-6">
      {actionMessage && <StatusAlert variant="success">{actionMessage}</StatusAlert>}
      {actionError && <StatusAlert variant="error">{actionError}</StatusAlert>}

      {/* Add Coordinator Form */}
      <form
        onSubmit={handleAddSubmit}
        noValidate
        className="card-surface space-y-5 rounded-2xl p-6 sm:p-8"
      >
        <div className="flex flex-col justify-between gap-3 border-b border-[#E8E8E8] pb-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-base font-semibold text-[#202124]">
              Add Coordinator
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">
              New coordinators are provisioned server-side with the <code>coordinator</code> role
              only. Passwords are never collected here.
            </p>
          </div>
          <div
            className="inline-flex rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-1 text-xs font-medium"
            role="radiogroup"
            aria-label="Provisioning method"
          >
            <button
              type="button"
              role="radio"
              aria-checked={addMode === 'invite'}
              onClick={() => setAddMode('invite')}
              className={[
                'rounded-lg px-3 py-1.5 transition-colors',
                addMode === 'invite'
                  ? 'bg-white text-[#842632] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#202124]',
              ].join(' ')}
            >
              Send Invitation
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={addMode === 'existing'}
              onClick={() => setAddMode('existing')}
              className={[
                'rounded-lg px-3 py-1.5 transition-colors',
                addMode === 'existing'
                  ? 'bg-white text-[#842632] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#202124]',
              ].join(' ')}
            >
              Add Existing Auth Account
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="coord-full-name"
              className="mb-1.5 block text-sm font-medium text-[#202124]"
            >
              Full name <span className="text-[#B52F3B]">*</span>
            </label>
            <input
              id="coord-full-name"
              type="text"
              required
              maxLength={120}
              placeholder="Enter coordinator's full name"
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value)
                if (formErrors.fullName)
                  setFormErrors((prev) => ({ ...prev, fullName: undefined }))
              }}
              className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
            />
            {formErrors.fullName && (
              <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                {formErrors.fullName}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="coord-email"
              className="mb-1.5 block text-sm font-medium text-[#202124]"
            >
              Email address <span className="text-[#B52F3B]">*</span>
            </label>
            <input
              id="coord-email"
              type="email"
              required
              maxLength={160}
              placeholder="coordinator@am.amrita.edu"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                if (formErrors.email) setFormErrors((prev) => ({ ...prev, email: undefined }))
              }}
              className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
            />
            {formErrors.email && (
              <p className="mt-1.5 text-xs font-medium text-[#B52F3B]" role="alert">
                {formErrors.email}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col items-start justify-between gap-3 pt-1 sm:flex-row sm:items-center">
          <p className="text-xs text-[#6B7280]">
            {addMode === 'invite'
              ? 'Sends a Supabase Auth invitation email so the coordinator can set their own password.'
              : 'Grants coordinator membership to an existing Supabase Auth user without creating a duplicate account.'}
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#B52F3B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#842632] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : addMode === 'invite' ? (
              <Mail className="h-4 w-4" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            {submitting
              ? 'Processing...'
              : addMode === 'invite'
                ? 'Send Invitation'
                : 'Add Existing Coordinator'}
          </button>
        </div>
      </form>

      {/* Authorised Coordinators List */}
      {loading ? (
        <div className="card-surface flex items-center justify-center rounded-2xl p-12 text-sm text-[#6B7280]">
          <Loader2 className="mr-2.5 h-4 w-4 animate-spin text-[#B52F3B]" />
          Loading coordinator memberships...
        </div>
      ) : loadError ? (
        <StatusAlert variant="error" title="Unable to load coordinators">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => void loadCoordinators()}
            className="mt-2 font-semibold underline"
          >
            Retry
          </button>
        </StatusAlert>
      ) : coordinators.length === 0 ? (
        <div className="card-surface rounded-2xl p-12 text-center">
          <p className="font-display text-base font-semibold text-[#202124]">
            No coordinator memberships found
          </p>
        </div>
      ) : (
        <div className="card-surface overflow-hidden rounded-2xl">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#E8E8E8] bg-[#FAFAF8] text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                  <th className="px-5 py-3.5">Coordinator</th>
                  <th className="px-4 py-3.5">Email</th>
                  <th className="px-4 py-3.5">Role</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Added</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E8E8] bg-white">
                {coordinators.map((coord) => {
                  const isLastActiveOwner =
                    coord.role === 'owner' && coord.is_active && activeOwnerCount <= 1
                  const isSelf = coord.user_id === currentUserId

                  return (
                    <tr key={coord.user_id} className="transition-colors hover:bg-[#FAFAF8]/70">
                      <td className="px-5 py-4 font-medium text-[#202124]">
                        <div className="flex items-center gap-2">
                          <span>{coord.full_name || 'Unnamed Coordinator'}</span>
                          {isSelf && (
                            <span className="rounded-full border border-[#E8E8E8] bg-[#FAFAF8] px-2 py-0.5 text-[11px] font-medium text-[#6B7280]">
                              You
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-[#202124]">{coord.email}</td>
                      <td className="px-4 py-4">
                        <span
                          className={[
                            'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold capitalize',
                            coord.role === 'owner'
                              ? 'bg-[#F8E9EA] text-[#842632]'
                              : 'border border-[#E8E8E8] bg-[#FAFAF8] text-[#202124]',
                          ].join(' ')}
                        >
                          <Shield className="h-3 w-3" />
                          {coord.role}
                        </span>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${ACTIVATION_BADGE_CLASSES[coord.activation_status]}`}
                        >
                          {ACTIVATION_LABELS[coord.activation_status]}
                        </span>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-[#6B7280]">
                        {formatDisplayDate(coord.created_at)}
                      </td>
                      <td className="px-5 py-4 text-right whitespace-nowrap">
                        {coord.is_active ? (
                          <button
                            type="button"
                            disabled={rowActionLoading || isLastActiveOwner}
                            title={
                              isLastActiveOwner
                                ? 'The last active owner cannot be deactivated.'
                                : `Deactivate ${coord.email}`
                            }
                            onClick={() => setTargetToDeactivate(coord)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E8E8] bg-white px-3 py-1.5 text-xs font-semibold text-[#6B7280] hover:border-[#E3B4B8] hover:bg-[#F8E9EA] hover:text-[#842632] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            Deactivate
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={rowActionLoading}
                            onClick={() => void handleReactivate(coord)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E8E8] bg-white px-3 py-1.5 text-xs font-semibold text-[#202124] hover:border-[#D9B7BA] hover:bg-[#FAFAF8] disabled:opacity-50"
                          >
                            <UserCheck className="h-3.5 w-3.5 text-emerald-700" />
                            Reactivate
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Confirm Deactivation Modal */}
      <Modal
        open={Boolean(targetToDeactivate)}
        title="Deactivate Coordinator?"
        onClose={() => !rowActionLoading && setTargetToDeactivate(null)}
      >
        {targetToDeactivate && (
          <div className="space-y-4 text-sm">
            <p className="text-[#6B7280]">
              Deactivating{' '}
              <span className="font-semibold text-[#202124]">
                {targetToDeactivate.full_name || targetToDeactivate.email}
              </span>{' '}
              ({targetToDeactivate.email}) immediately revokes their access to donor records, blood
              requests, and coordinator settings.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={rowActionLoading}
                onClick={() => setTargetToDeactivate(null)}
                className="rounded-xl border border-[#E8E8E8] bg-white px-4 py-2 text-xs font-semibold text-[#202124] hover:bg-[#FAFAF8]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rowActionLoading}
                onClick={() => void confirmDeactivate()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B52F3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#842632] disabled:opacity-60"
              >
                {rowActionLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Deactivate
              </button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  )
}
