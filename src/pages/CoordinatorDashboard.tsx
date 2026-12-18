import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bell,
  BellOff,
  CheckCircle2,
  ClipboardList,
  Eye,
  FlaskConical,
  Loader2,
  LogOut,
  Mail,
  Play,
  RotateCcw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react'
import { BrandMark } from '../components/BrandMark'
import { ManageCoordinatorsPanel } from '../components/ManageCoordinatorsPanel'
import { Modal } from '../components/Modal'
import { StatusAlert } from '../components/StatusAlert'
import { useCoordinatorAuth } from '../hooks/useCoordinatorAuth'
import {
  createEmptyDemoState,
  DEMO_DONOR_ID,
  DEMO_REQUEST_ID,
  runIsolatedDemo,
  type DemoState,
} from '../lib/demoEngine'
import {
  deleteBloodRequest,
  deleteDonor,
  fetchBloodRequests,
  fetchDonors,
  fetchNotificationDeliveries,
  fetchNotificationSettings,
  fetchTestNotificationDeliveries,
  triggerManualDonorNotifications,
  triggerTestDonorNotification,
  updateBloodRequestStatus,
  updateDonorApproval,
  updateDonorNotificationConsent,
  updateNotificationSettings,
} from '../lib/api'
import {
  BLOOD_GROUPS,
  NOTIFICATION_MODE_META,
  REQUEST_STATUS_LABELS,
} from '../lib/constants'
import { formatDisplayDate } from '../lib/validation'
import type {
  BloodRequestRecord,
  DonorRecord,
  NotificationDeliveryRecord,
  NotificationMode,
  NotificationSettingsRecord,
  RequestStatus,
} from '../types/database'

type DashboardTab = 'donors' | 'requests' | 'settings' | 'coordinators'

const STATUS_BADGE_CLASSES: Record<RequestStatus, string> = {
  pending_verification: 'bg-amber-50 text-amber-800 border-amber-200',
  verified: 'bg-sky-50 text-sky-800 border-sky-200',
  notifications_sent: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  closed: 'bg-[#FAFAF8] text-[#6B7280] border-[#E8E8E8]',
  rejected: 'bg-[#F8E9EA] text-[#842632] border-[#E3B4B8]',
}

export function CoordinatorDashboard() {
  const navigate = useNavigate()
  const { coordinator, signOut } = useCoordinatorAuth()
  const isOwner = coordinator?.role === 'owner'

  const [activeTab, setActiveTab] = useState<DashboardTab>('donors')

  // Donors state
  const [donors, setDonors] = useState<DonorRecord[]>([])
  const [donorsLoading, setDonorsLoading] = useState(true)
  const [donorsError, setDonorsError] = useState<string | null>(null)
  const [nameQuery, setNameQuery] = useState('')
  const [bloodFilter, setBloodFilter] = useState('')
  const [deptFilter, setDeptFilter] = useState('')
  const [selectedDonor, setSelectedDonor] = useState<DonorRecord | null>(null)
  const [donorToDelete, setDonorToDelete] = useState<DonorRecord | null>(null)
  const [donorActionLoading, setDonorActionLoading] = useState(false)

  // Requests & deliveries state
  const [requests, setRequests] = useState<BloodRequestRecord[]>([])
  const [deliveries, setDeliveries] = useState<NotificationDeliveryRecord[]>([])
  const [testDeliveries, setTestDeliveries] = useState<NotificationDeliveryRecord[]>([])
  const [requestsLoading, setRequestsLoading] = useState(true)
  const [requestsError, setRequestsError] = useState<string | null>(null)
  const [selectedRequest, setSelectedRequest] = useState<BloodRequestRecord | null>(null)
  const [requestToDelete, setRequestToDelete] = useState<BloodRequestRecord | null>(null)
  const [requestActionLoading, setRequestActionLoading] = useState(false)

  // Notification settings state
  const [settings, setSettings] = useState<NotificationSettingsRecord | null>(null)
  const [settingsMode, setSettingsMode] = useState<NotificationMode>('manual')
  const [coordinatorNotice, setCoordinatorNotice] = useState('')
  const [settingsLoading, setSettingsLoading] = useState(true)
  const [settingsSaving, setSettingsSaving] = useState(false)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null)

  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  // Isolated presentation demo state (never persisted to Supabase)
  const [demoState, setDemoState] = useState<DemoState>(() => createEmptyDemoState())
  const [demoRunning, setDemoRunning] = useState(false)

  const isDemoDonor = (id: string) => id === DEMO_DONOR_ID
  const isDemoRequest = (id: string) => id === DEMO_REQUEST_ID

  const loadDonors = useCallback(async () => {
    setDonorsLoading(true)
    setDonorsError(null)
    try {
      const data = await fetchDonors()
      setDonors(data)
    } catch (err) {
      setDonorsError(err instanceof Error ? err.message : 'Unable to load donors.')
    } finally {
      setDonorsLoading(false)
    }
  }, [])

  const loadRequestsAndDeliveries = useCallback(async () => {
    setRequestsLoading(true)
    setRequestsError(null)
    try {
      const [reqs, logs, testLogs] = await Promise.all([
        fetchBloodRequests(),
        fetchNotificationDeliveries().catch(() => [] as NotificationDeliveryRecord[]),
        fetchTestNotificationDeliveries().catch(() => [] as NotificationDeliveryRecord[]),
      ])
      setRequests(reqs)
      setDeliveries(logs)
      setTestDeliveries(testLogs)
    } catch (err) {
      setRequestsError(err instanceof Error ? err.message : 'Unable to load blood requests.')
    } finally {
      setRequestsLoading(false)
    }
  }, [])

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true)
    setSettingsError(null)
    try {
      const data = await fetchNotificationSettings()
      setSettings(data)
      setSettingsMode(data.mode)
      setCoordinatorNotice(data.coordinator_contact_notice)
    } catch (err) {
      setSettingsError(
        err instanceof Error ? err.message : 'Unable to load notification settings.',
      )
    } finally {
      setSettingsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDonors()
    void loadRequestsAndDeliveries()
    void loadSettings()
  }, [loadDonors, loadRequestsAndDeliveries, loadSettings])

  const allDonors = useMemo(
    () => (demoState.active ? [...demoState.donors, ...donors] : donors),
    [demoState.active, demoState.donors, donors],
  )

  const allRequests = useMemo(
    () => (demoState.active ? [...demoState.requests, ...requests] : requests),
    [demoState.active, demoState.requests, requests],
  )

  const departmentOptions = useMemo(() => {
    const set = new Set<string>()
    for (const donor of allDonors) {
      if (donor.department) set.add(donor.department)
      if (donor.other_department) set.add(donor.other_department)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [allDonors])

  const filteredDonors = useMemo(() => {
    const q = nameQuery.trim().toLowerCase()
    return allDonors.filter((donor) => {
      if (q && !donor.full_name.toLowerCase().includes(q)) return false
      if (bloodFilter && donor.blood_group !== bloodFilter) return false
      if (deptFilter) {
        const matchesPrimary = donor.department === deptFilter
        const matchesOther = donor.other_department === deptFilter
        if (!matchesPrimary && !matchesOther) return false
      }
      return true
    })
  }, [allDonors, nameQuery, bloodFilter, deptFilter])

  const deliverySummaryByRequest = useMemo(() => {
    const map = new Map<string, { sent: number; failed: number }>()
    for (const row of deliveries) {
      const entry = map.get(row.request_id) ?? { sent: 0, failed: 0 }
      if (row.status === 'sent') entry.sent += 1
      if (row.status === 'failed') entry.failed += 1
      map.set(row.request_id, entry)
    }
    if (demoState.active) {
      for (const row of demoState.deliveries) {
        const entry = map.get(row.requestId) ?? { sent: 0, failed: 0 }
        if (row.status === 'sent') entry.sent += 1
        if (row.status === 'failed') entry.failed += 1
        map.set(row.requestId, entry)
      }
    }
    return map
  }, [deliveries, demoState.active, demoState.deliveries])

  async function handleRunDemo() {
    if (demoRunning) return
    setDemoRunning(true)
    setActionError(null)
    setActionMessage(null)
    try {
      const next = await runIsolatedDemo(demoState, window.location.origin)
      setDemoState(next)
      if (next.lastRunResult) {
        setActionMessage(`DEMO DATA: ${next.lastRunResult.message}`)
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to run demo.')
    } finally {
      setDemoRunning(false)
    }
  }

  function handleClearDemoData() {
    setDemoState(createEmptyDemoState())
    if (selectedDonor && isDemoDonor(selectedDonor.id)) setSelectedDonor(null)
    if (selectedRequest && isDemoRequest(selectedRequest.id)) setSelectedRequest(null)
    if (donorToDelete && isDemoDonor(donorToDelete.id)) setDonorToDelete(null)
    if (requestToDelete && isDemoRequest(requestToDelete.id)) setRequestToDelete(null)
    setActionError(null)
    setActionMessage('Demo data cleared. Dashboard returned to normal state.')
  }

  async function handleLogout() {
    await signOut()
    navigate('/coordinator/login', { replace: true })
  }

  async function handleToggleDonorApproval(donor: DonorRecord) {
    const nextStatus = donor.approval_status === 'approved' ? 'pending' : 'approved'
    setDonorActionLoading(true)
    setActionError(null)
    setActionMessage(null)
    try {
      await updateDonorApproval(donor.id, nextStatus)
      setDonors((prev) =>
        prev.map((d) => (d.id === donor.id ? { ...d, approval_status: nextStatus } : d)),
      )
      setSelectedDonor((prev) =>
        prev && prev.id === donor.id ? { ...prev, approval_status: nextStatus } : prev,
      )
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update verification status.')
    } finally {
      setDonorActionLoading(false)
    }
  }

  async function handleToggleDonorAlertConsent(donor: DonorRecord) {
    const nextConsent = !donor.notification_consent
    setDonorActionLoading(true)
    setActionError(null)
    try {
      await updateDonorNotificationConsent(donor.id, nextConsent)
      const nowIso = new Date().toISOString()
      setDonors((prev) =>
        prev.map((d) =>
          d.id === donor.id
            ? {
                ...d,
                notification_consent: nextConsent,
                notification_consent_at: nextConsent ? nowIso : null,
                notification_opt_out_at: nextConsent ? null : nowIso,
              }
            : d,
        ),
      )
      setSelectedDonor((prev) =>
        prev && prev.id === donor.id
          ? {
              ...prev,
              notification_consent: nextConsent,
              notification_consent_at: nextConsent ? nowIso : null,
              notification_opt_out_at: nextConsent ? null : nowIso,
            }
          : prev,
      )
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to update donor notification consent.',
      )
    } finally {
      setDonorActionLoading(false)
    }
  }

  async function confirmDeleteDonor() {
    if (!donorToDelete) return
    setDonorActionLoading(true)
    setActionError(null)
    try {
      await deleteDonor(donorToDelete.id)
      setDonors((prev) => prev.filter((d) => d.id !== donorToDelete.id))
      if (selectedDonor?.id === donorToDelete.id) setSelectedDonor(null)
      setDonorToDelete(null)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to remove donor registration.')
    } finally {
      setDonorActionLoading(false)
    }
  }

  async function handleVerifyRequest(req: BloodRequestRecord) {
    setRequestActionLoading(true)
    setActionError(null)
    setActionMessage(null)
    const nowIso = new Date().toISOString()
    try {
      await updateBloodRequestStatus(req.id, {
        status: 'verified',
        contact_verified: true,
        phone_verified: true,
        phone_verified_at: nowIso,
        verification_method: 'coordinator',
        contact_verified_at: nowIso,
      })
      const updated: BloodRequestRecord = {
        ...req,
        status: 'verified',
        contact_verified: true,
        phone_verified: true,
        phone_verified_at: nowIso,
        verification_method: 'coordinator',
        contact_verified_at: nowIso,
      }
      setRequests((prev) => prev.map((r) => (r.id === req.id ? updated : r)))
      setSelectedRequest((prev) => (prev && prev.id === req.id ? updated : prev))
      setActionMessage(`Request and phone contact from ${req.requester_name} marked as Verified.`)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to verify blood request.')
    } finally {
      setRequestActionLoading(false)
    }
  }

  async function handleSetRequestStatus(req: BloodRequestRecord, status: 'closed' | 'rejected') {
    setRequestActionLoading(true)
    setActionError(null)
    setActionMessage(null)
    try {
      await updateBloodRequestStatus(req.id, { status })
      setRequests((prev) => prev.map((r) => (r.id === req.id ? { ...r, status } : r)))
      setSelectedRequest((prev) => (prev && prev.id === req.id ? { ...prev, status } : prev))
      setActionMessage(
        `Request from ${req.requester_name} updated to ${REQUEST_STATUS_LABELS[status]}.`,
      )
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update request status.')
    } finally {
      setRequestActionLoading(false)
    }
  }

  async function handleSendDonorNotifications(req: BloodRequestRecord) {
    setRequestActionLoading(true)
    setActionError(null)
    setActionMessage(null)
    try {
      const summary = await triggerManualDonorNotifications(req.id)
      await loadRequestsAndDeliveries()
      if (summary.sentCount > 0) {
        setActionMessage(summary.message)
      } else if (summary.failedCount > 0) {
        setActionError(summary.message)
      } else {
        setActionMessage(summary.message)
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to send donor notifications.',
      )
    } finally {
      setRequestActionLoading(false)
    }
  }

  async function handleSendTestEmail(req: BloodRequestRecord) {
    setRequestActionLoading(true)
    setActionError(null)
    setActionMessage(null)
    try {
      const summary = await triggerTestDonorNotification(req.id)
      await loadRequestsAndDeliveries()
      if (summary.sentCount > 0) {
        setActionMessage(`TEST EMAIL - restricted to configured test recipient: ${summary.message}`)
      } else if (summary.failedCount > 0) {
        setActionError(`TEST EMAIL - restricted to configured test recipient: ${summary.message}`)
      } else {
        setActionError(`TEST EMAIL - restricted to configured test recipient: ${summary.message}`)
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `TEST EMAIL failed: ${err.message}`
          : 'Unable to send restricted test email.',
      )
    } finally {
      setRequestActionLoading(false)
    }
  }

  async function confirmDeleteRequest() {
    if (!requestToDelete) return
    setRequestActionLoading(true)
    setActionError(null)
    try {
      await deleteBloodRequest(requestToDelete.id)
      setRequests((prev) => prev.filter((r) => r.id !== requestToDelete.id))
      if (selectedRequest?.id === requestToDelete.id) setSelectedRequest(null)
      setRequestToDelete(null)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to remove blood request.')
    } finally {
      setRequestActionLoading(false)
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault()
    if (settingsSaving) return
    setSettingsSaving(true)
    setSettingsError(null)
    setSettingsSavedMsg(null)
    try {
      const updated = await updateNotificationSettings(settingsMode, coordinatorNotice)
      setSettings(updated)
      setSettingsSavedMsg(
        `Notification mode updated to ${NOTIFICATION_MODE_META[updated.mode].title}.`,
      )
    } catch (err) {
      setSettingsError(
        err instanceof Error ? err.message : 'Unable to save notification settings.',
      )
    } finally {
      setSettingsSaving(false)
    }
  }

  const activeModeLabel = settings ? NOTIFICATION_MODE_META[settings.mode].title : null

  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#202124]">
      {/* Top Coordinator Header */}
      <header className="sticky top-0 z-30 border-b border-[#E8E8E8] bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <BrandMark compact />
            <span className="hidden rounded-md border border-[#E8E8E8] bg-[#FAFAF8] px-2.5 py-1 text-xs font-medium text-[#6B7280] sm:inline-block">
              Coordinator Portal
            </span>
          </div>

          <nav className="flex items-center gap-1 sm:gap-2" aria-label="Coordinator sections">
            <button
              type="button"
              onClick={() => {
                setActiveTab('donors')
                setActionError(null)
                setActionMessage(null)
              }}
              className={[
                'inline-flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors sm:px-3',
                activeTab === 'donors'
                  ? 'bg-[#F8E9EA] text-[#842632]'
                  : 'text-[#6B7280] hover:bg-[#FAFAF8] hover:text-[#202124]',
              ].join(' ')}
            >
              <Users className="h-4 w-4" />
              <span>Donors</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('requests')
                setActionError(null)
                setActionMessage(null)
              }}
              className={[
                'inline-flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors sm:px-3',
                activeTab === 'requests'
                  ? 'bg-[#F8E9EA] text-[#842632]'
                  : 'text-[#6B7280] hover:bg-[#FAFAF8] hover:text-[#202124]',
              ].join(' ')}
            >
              <ClipboardList className="h-4 w-4" />
              <span className="hidden sm:inline">Blood Requests</span>
              <span className="sm:hidden">Requests</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('settings')
                setActionError(null)
                setActionMessage(null)
              }}
              className={[
                'inline-flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors sm:px-3',
                activeTab === 'settings'
                  ? 'bg-[#F8E9EA] text-[#842632]'
                  : 'text-[#6B7280] hover:bg-[#FAFAF8] hover:text-[#202124]',
              ].join(' ')}
            >
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline">Notification Settings</span>
              <span className="sm:hidden">Settings</span>
            </button>

            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('coordinators')
                  setActionError(null)
                  setActionMessage(null)
                }}
                className={[
                  'inline-flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors sm:px-3',
                  activeTab === 'coordinators'
                    ? 'bg-[#F8E9EA] text-[#842632]'
                    : 'text-[#6B7280] hover:bg-[#FAFAF8] hover:text-[#202124]',
                ].join(' ')}
              >
                <Shield className="h-4 w-4" />
                <span className="hidden sm:inline">Manage Coordinators</span>
                <span className="sm:hidden">Team</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleLogout}
              className="ml-1 inline-flex items-center gap-1.5 rounded-lg border border-[#E8E8E8] bg-white px-2.5 py-2 text-sm font-medium text-[#202124] transition-colors hover:border-[#D9B7BA] hover:bg-[#FAFAF8] sm:px-3"
            >
              <LogOut className="h-4 w-4 text-[#6B7280]" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold text-[#202124]">
                {activeTab === 'donors'
                  ? 'Registered Donors'
                  : activeTab === 'requests'
                    ? 'Submitted Blood Requests'
                    : activeTab === 'coordinators' && isOwner
                      ? 'Manage Coordinators'
                      : 'Notification Settings'}
              </h1>
              {demoState.active && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E3B4B8] bg-[#F8E9EA] px-2.5 py-0.5 text-xs font-semibold text-[#842632]">
                  <FlaskConical className="h-3.5 w-3.5" />
                  Demo Mode
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-[#6B7280]">
              Signed in as{' '}
              <span className="font-medium text-[#202124]">
                {coordinator?.full_name
                  ? `${coordinator.full_name} (${coordinator.email})`
                  : coordinator?.email}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={demoRunning}
              onClick={() => void handleRunDemo()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E8E8] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#202124] transition-colors hover:border-[#D9B7BA] hover:bg-[#FAFAF8] disabled:opacity-60"
            >
              {demoRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#B52F3B]" />
              ) : (
                <Play className="h-3.5 w-3.5 text-[#B52F3B]" />
              )}
              Run Demo
            </button>
            <button
              type="button"
              disabled={!demoState.active || demoRunning}
              onClick={handleClearDemoData}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E8E8] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#6B7280] transition-colors hover:border-[#E3B4B8] hover:text-[#842632] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear Demo Data
            </button>
            {activeModeLabel && (
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="inline-flex items-center gap-2 rounded-full border border-[#E8E8E8] bg-white px-3.5 py-1.5 text-xs font-medium text-[#202124] hover:border-[#D9B7BA]"
              >
                {settings?.mode === 'paused' ? (
                  <BellOff className="h-3.5 w-3.5 text-[#B52F3B]" />
                ) : (
                  <Bell className="h-3.5 w-3.5 text-[#B52F3B]" />
                )}
                <span>Alert Mode: {activeModeLabel}</span>
              </button>
            )}
          </div>
        </div>

        {/* Simulated Demo Inbox (shown only when Demo Mode is active and messages exist) */}
        {demoState.active && demoState.inbox.length > 0 && (
          <section
            aria-label="Demo notification inbox"
            className="card-surface mb-6 rounded-2xl border-[#E3B4B8] p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E8E8] pb-3">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-[#B52F3B]" />
                <h2 className="font-display text-sm font-semibold text-[#202124]">
                  Demo Inbox (Simulated Notification — No Real Email Sent)
                </h2>
              </div>
              <span className="rounded-full bg-[#F8E9EA] px-2.5 py-0.5 text-[11px] font-semibold text-[#842632]">
                DEMO DATA
              </span>
            </div>
            <div className="mt-4 space-y-3">
              {demoState.inbox.map((msg) => (
                <div
                  key={msg.id}
                  className="rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[#6B7280]">
                    <span>
                      <strong className="text-[#202124]">To:</strong> {msg.toLabel} ({msg.toEmail})
                    </span>
                    <span>{formatDisplayDate(msg.createdAt)}</span>
                  </div>
                  <p className="mt-1.5 font-semibold text-[#202124]">{msg.subject}</p>
                  <pre className="mt-2.5 whitespace-pre-wrap font-sans leading-relaxed text-[#202124]">
                    {msg.text}
                  </pre>
                </div>
              ))}
            </div>
          </section>
        )}

        {actionMessage && (
          <div className="mb-6">
            <StatusAlert variant="success">{actionMessage}</StatusAlert>
          </div>
        )}
        {actionError && (
          <div className="mb-6">
            <StatusAlert variant="error">{actionError}</StatusAlert>
          </div>
        )}

        {/* DONORS SECTION */}
        {activeTab === 'donors' && (
          <section aria-label="Registered donors">
            <div className="card-surface mb-6 grid gap-3 rounded-2xl p-4 sm:grid-cols-12">
              <div className="relative sm:col-span-5">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                <input
                  type="search"
                  aria-label="Search donors by name"
                  placeholder="Search by donor name..."
                  value={nameQuery}
                  onChange={(e) => setNameQuery(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E8E8] bg-white py-2.5 pr-4 pl-10 text-sm text-[#202124] placeholder:text-[#9CA3AF] focus:border-[#B52F3B] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3">
                <select
                  aria-label="Filter by blood group"
                  value={bloodFilter}
                  onChange={(e) => setBloodFilter(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E8E8] bg-white px-3.5 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                >
                  <option value="">All blood groups</option>
                  {BLOOD_GROUPS.map((group) => (
                    <option key={group} value={group}>
                      {group}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <select
                  aria-label="Filter by department"
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E8E8] bg-white px-3.5 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                >
                  <option value="">All departments</option>
                  {departmentOptions.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {donorsLoading ? (
              <div className="card-surface flex items-center justify-center rounded-2xl p-12 text-sm text-[#6B7280]">
                <Loader2 className="mr-2.5 h-4 w-4 animate-spin text-[#B52F3B]" />
                Loading donor directory...
              </div>
            ) : donorsError ? (
              <StatusAlert variant="error" title="Unable to load donors">
                <p>{donorsError}</p>
                <button
                  type="button"
                  onClick={() => void loadDonors()}
                  className="mt-2 font-semibold underline"
                >
                  Retry
                </button>
              </StatusAlert>
            ) : allDonors.length === 0 ? (
              <div className="card-surface rounded-2xl p-12 text-center">
                <p className="font-display text-base font-semibold text-[#202124]">
                  No donor registrations yet
                </p>
                <p className="mt-1.5 text-sm text-[#6B7280]">
                  Voluntary registrations submitted through Become a Donor will appear here.
                </p>
              </div>
            ) : filteredDonors.length === 0 ? (
              <div className="card-surface rounded-2xl p-12 text-center">
                <p className="font-display text-base font-semibold text-[#202124]">
                  No matching donors found
                </p>
                <p className="mt-1.5 text-sm text-[#6B7280]">
                  Try adjusting the name search or blood group and department filters.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setNameQuery('')
                    setBloodFilter('')
                    setDeptFilter('')
                  }}
                  className="mt-4 rounded-xl border border-[#E8E8E8] bg-white px-4 py-2 text-sm font-medium text-[#202124] hover:bg-[#FAFAF8]"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="card-surface overflow-hidden rounded-2xl">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[960px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E8E8E8] bg-[#FAFAF8] text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                        <th className="px-5 py-3.5">Name</th>
                        <th className="px-4 py-3.5">Blood Group</th>
                        <th className="px-4 py-3.5">Roll Number</th>
                        <th className="px-4 py-3.5">Department</th>
                        <th className="px-4 py-3.5">Year</th>
                        <th className="px-4 py-3.5">Affiliation</th>
                        <th className="px-4 py-3.5">Contact</th>
                        <th className="px-4 py-3.5">Institutional Email</th>
                        <th className="px-5 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E8E8] bg-white">
                      {filteredDonors.map((donor) => {
                        const displayDept = donor.other_department
                          ? donor.department === donor.other_department
                            ? donor.other_department
                            : `${donor.department} (${donor.other_department})`
                          : donor.department

                        return (
                          <tr key={donor.id} className="transition-colors hover:bg-[#FAFAF8]/70">
                            <td className="px-5 py-4 font-medium text-[#202124]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span>{donor.full_name}</span>
                                {isDemoDonor(donor.id) && (
                                  <span className="inline-flex items-center rounded-full border border-[#E3B4B8] bg-[#F8E9EA] px-2 py-0.5 text-[11px] font-semibold text-[#842632]">
                                    DEMO DATA
                                  </span>
                                )}
                                {donor.approval_status === 'approved' && !isDemoDonor(donor.id) && (
                                  <span
                                    title="Coordinator reviewed"
                                    className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                                  >
                                    Reviewed
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-4">
                              <span className="inline-flex rounded-lg bg-[#F8E9EA] px-2.5 py-1 text-xs font-semibold text-[#842632]">
                                {donor.blood_group}
                              </span>
                            </td>
                            <td className="px-4 py-4 font-mono text-xs text-[#202124]">
                              {donor.roll_number || '—'}
                            </td>
                            <td className="px-4 py-4 text-[#202124]">{displayDept}</td>
                            <td className="px-4 py-4 text-[#6B7280]">
                              {donor.year_of_study || '—'}
                            </td>
                            <td className="px-4 py-4 text-[#6B7280]">{donor.affiliation}</td>
                            <td className="px-4 py-4 whitespace-nowrap text-[#202124]">
                              {donor.phone}
                            </td>
                            <td className="px-4 py-4 text-[#6B7280]">
                              {donor.institutional_email}
                            </td>
                            <td className="px-5 py-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedDonor(donor)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#E8E8E8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#FAFAF8]"
                                >
                                  <Eye className="h-3.5 w-3.5 text-[#6B7280]" />
                                  Details
                                </button>
                                {!isDemoDonor(donor.id) && (
                                  <button
                                    type="button"
                                    onClick={() => setDonorToDelete(donor)}
                                    className="inline-flex items-center justify-center rounded-lg border border-[#E8E8E8] bg-white p-1.5 text-[#6B7280] hover:border-[#E3B4B8] hover:bg-[#F8E9EA] hover:text-[#B52F3B]"
                                    aria-label={`Remove ${donor.full_name}`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* BLOOD REQUESTS SECTION */}
        {activeTab === 'requests' && (
          <section aria-label="Submitted blood requests" className="space-y-4">
            {requestsLoading ? (
              <div className="card-surface flex items-center justify-center rounded-2xl p-12 text-sm text-[#6B7280]">
                <Loader2 className="mr-2.5 h-4 w-4 animate-spin text-[#B52F3B]" />
                Loading blood requests...
              </div>
            ) : requestsError ? (
              <StatusAlert variant="error" title="Unable to load blood requests">
                <p>{requestsError}</p>
                <button
                  type="button"
                  onClick={() => void loadRequestsAndDeliveries()}
                  className="mt-2 font-semibold underline"
                >
                  Retry
                </button>
              </StatusAlert>
            ) : allRequests.length === 0 ? (
              <div className="card-surface rounded-2xl p-12 text-center">
                <p className="font-display text-base font-semibold text-[#202124]">
                  No blood requests submitted
                </p>
                <p className="mt-1.5 text-sm text-[#6B7280]">
                  Requests submitted through the public Request Blood page will appear here.
                </p>
              </div>
            ) : (
              <div className="card-surface overflow-hidden rounded-2xl">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[960px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E8E8E8] bg-[#FAFAF8] text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                        <th className="px-5 py-3.5">Requester</th>
                        <th className="px-4 py-3.5">Blood Group</th>
                        <th className="px-4 py-3.5">Units</th>
                        <th className="px-4 py-3.5">Hospital</th>
                        <th className="px-4 py-3.5">Required Date</th>
                        <th className="px-4 py-3.5">Status</th>
                        <th className="px-4 py-3.5">Contact</th>
                        <th className="px-5 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E8E8] bg-white">
                      {allRequests.map((req) => {
                        const counts = deliverySummaryByRequest.get(req.id)
                        const isDemo = isDemoRequest(req.id)
                        const canSendAlerts =
                          !isDemo &&
                          req.contact_verified &&
                          (req.status === 'verified' ||
                            (req.status === 'notifications_sent' && (counts?.failed ?? 0) > 0)) &&
                          settings?.mode !== 'paused'

                        return (
                          <tr key={req.id} className="transition-colors hover:bg-[#FAFAF8]/70">
                            <td className="px-5 py-4 font-medium text-[#202124]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span>{req.requester_name}</span>
                                {isDemo && (
                                  <span className="inline-flex items-center rounded-full border border-[#E3B4B8] bg-[#F8E9EA] px-2 py-0.5 text-[11px] font-semibold text-[#842632]">
                                    DEMO DATA
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-normal text-[#6B7280]">
                                Submitted {formatDisplayDate(req.created_at)}
                              </div>
                            </td>
                            <td className="px-4 py-4">
                              <span className="inline-flex rounded-lg bg-[#F8E9EA] px-2.5 py-1 text-xs font-semibold text-[#842632]">
                                {req.blood_group}
                              </span>
                            </td>
                            <td className="px-4 py-4 text-[#202124]">{req.units_required}</td>
                            <td className="px-4 py-4 text-[#202124]">{req.hospital_name}</td>
                            <td className="px-4 py-4 whitespace-nowrap text-[#202124]">
                              {formatDisplayDate(req.required_date)}
                            </td>
                            <td className="px-4 py-4 whitespace-nowrap">
                              <span
                                className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASSES[req.status]}`}
                              >
                                {REQUEST_STATUS_LABELS[req.status]}
                              </span>
                              {counts && (counts.sent > 0 || counts.failed > 0) && (
                                <div className="mt-1 text-[11px] text-[#6B7280]">
                                  {counts.sent} sent
                                  {counts.failed > 0 ? `, ${counts.failed} failed` : ''}
                                </div>
                              )}
                              {!isDemo &&
                                testDeliveries
                                  .filter((td) => td.request_id === req.id)
                                  .slice(0, 1)
                                  .map((td) => (
                                    <div
                                      key={td.id}
                                      className="mt-1 text-[11px] font-medium text-[#842632]"
                                    >
                                      Test email: {td.status}
                                    </div>
                                  ))}
                            </td>
                            <td className="px-4 py-4 whitespace-nowrap text-[#202124]">
                              <div>{req.requester_phone}</div>
                              <div className="text-[11px] text-[#6B7280]">
                                {req.contact_consent ? 'Consent to share' : 'Coordinator contact only'}
                              </div>
                            </td>
                            <td className="px-5 py-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {req.status === 'pending_verification' && (
                                  <button
                                    type="button"
                                    disabled={requestActionLoading}
                                    onClick={() => void handleVerifyRequest(req)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
                                  >
                                    <ShieldCheck className="h-3.5 w-3.5" />
                                    Verify
                                  </button>
                                )}
                                {canSendAlerts && (
                                  <button
                                    type="button"
                                    disabled={requestActionLoading}
                                    onClick={() => void handleSendDonorNotifications(req)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#B52F3B] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#842632] disabled:opacity-50"
                                  >
                                    <Send className="h-3 w-3" />
                                    Send Donor Notifications
                                  </button>
                                )}
                                {!isDemo &&
                                  req.contact_verified &&
                                  (req.status === 'verified' ||
                                    req.status === 'notifications_sent') && (
                                    <button
                                      type="button"
                                      disabled={requestActionLoading}
                                      title="TEST EMAIL - restricted to configured test recipient"
                                      onClick={() => void handleSendTestEmail(req)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-[#E3B4B8] bg-[#F8E9EA]/70 px-2.5 py-1.5 text-xs font-semibold text-[#842632] hover:bg-[#F8E9EA] disabled:opacity-50"
                                    >
                                      <Mail className="h-3 w-3" />
                                      Send Test Email
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => setSelectedRequest(req)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#E8E8E8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#FAFAF8]"
                                >
                                  <Eye className="h-3.5 w-3.5 text-[#6B7280]" />
                                  Inspect
                                </button>
                                {!isDemo && (
                                  <button
                                    type="button"
                                    onClick={() => setRequestToDelete(req)}
                                    className="inline-flex items-center justify-center rounded-lg border border-[#E8E8E8] bg-white p-1.5 text-[#6B7280] hover:border-[#E3B4B8] hover:bg-[#F8E9EA] hover:text-[#B52F3B]"
                                    aria-label={`Remove request from ${req.requester_name}`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* NOTIFICATION SETTINGS SECTION */}
        {activeTab === 'settings' && (
          <section aria-label="Notification settings" className="max-w-2xl">
            {settingsLoading ? (
              <div className="card-surface flex items-center justify-center rounded-2xl p-12 text-sm text-[#6B7280]">
                <Loader2 className="mr-2.5 h-4 w-4 animate-spin text-[#B52F3B]" />
                Loading notification settings...
              </div>
            ) : settingsError && !settings ? (
              <StatusAlert variant="error" title="Unable to load settings">
                <p>{settingsError}</p>
                <button
                  type="button"
                  onClick={() => void loadSettings()}
                  className="mt-2 font-semibold underline"
                >
                  Retry
                </button>
              </StatusAlert>
            ) : (
              <form
                onSubmit={handleSaveSettings}
                className="card-surface space-y-6 rounded-2xl p-6 sm:p-8"
              >
                <div>
                  <h2 className="font-display text-base font-semibold text-[#202124]">
                    Automated Donor Alert Mode
                  </h2>
                  <p className="mt-1 text-sm text-[#6B7280]">
                    Choose how Amrita Lifeline sends email alerts to potentially matching registered
                    donors who opted in.
                  </p>
                </div>

                <div className="space-y-3" role="radiogroup" aria-label="Notification mode">
                  {(['automatic', 'manual', 'paused'] as const).map((modeKey) => {
                    const meta = NOTIFICATION_MODE_META[modeKey]
                    const selected = settingsMode === modeKey
                    return (
                      <button
                        key={modeKey}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setSettingsMode(modeKey)
                          setSettingsSavedMsg(null)
                        }}
                        className={[
                          'flex w-full items-start gap-3.5 rounded-xl border p-4 text-left transition-colors',
                          selected
                            ? 'border-[#B52F3B] bg-[#F8E9EA]/55'
                            : 'border-[#E8E8E8] bg-white hover:border-[#D9B7BA] hover:bg-[#FAFAF8]',
                        ].join(' ')}
                      >
                        <span
                          className={[
                            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            selected ? 'border-[#B52F3B]' : 'border-[#9CA3AF]',
                          ].join(' ')}
                        >
                          {selected && <span className="h-2 w-2 rounded-full bg-[#B52F3B]" />}
                        </span>
                        <span>
                          <span className="block text-sm font-semibold text-[#202124]">
                            {meta.title}
                          </span>
                          <span className="mt-1 block text-xs leading-relaxed text-[#6B7280]">
                            {meta.description}
                          </span>
                        </span>
                      </button>
                    )
                  })}
                </div>

                <div>
                  <label
                    htmlFor="coordinator-contact-notice"
                    className="mb-1.5 block text-sm font-medium text-[#202124]"
                  >
                    Coordinator-mediated contact text
                  </label>
                  <textarea
                    id="coordinator-contact-notice"
                    rows={2}
                    maxLength={280}
                    value={coordinatorNotice}
                    onChange={(e) => {
                      setCoordinatorNotice(e.target.value)
                      setSettingsSavedMsg(null)
                    }}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm text-[#202124] focus:border-[#B52F3B] focus:outline-none"
                  />
                  <p className="mt-1.5 text-xs text-[#6B7280]">
                    Shown in alert emails when a requester chooses not to share their personal phone
                    number directly with donors.
                  </p>
                </div>

                {settingsSavedMsg && <StatusAlert variant="success">{settingsSavedMsg}</StatusAlert>}
                {settingsError && <StatusAlert variant="error">{settingsError}</StatusAlert>}

                <div className="flex justify-end border-t border-[#E8E8E8] pt-5">
                  <button
                    type="submit"
                    disabled={settingsSaving}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#B52F3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#842632] disabled:opacity-60"
                  >
                    {settingsSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                    {settingsSaving ? 'Saving...' : 'Save Settings'}
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        {/* MANAGE COORDINATORS SECTION (Active Owners Only) */}
        {activeTab === 'coordinators' && isOwner && coordinator && (
          <ManageCoordinatorsPanel currentUserId={coordinator.user_id} />
        )}
      </main>

      {/* Donor Detail Modal */}
      <Modal
        open={Boolean(selectedDonor)}
        title="Donor Registration Details"
        onClose={() => setSelectedDonor(null)}
      >
        {selectedDonor && (
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-4">
              <div>
                <p className="font-display text-base font-semibold text-[#202124]">
                  {selectedDonor.full_name}
                </p>
                <p className="text-xs text-[#6B7280]">
                  {selectedDonor.affiliation}
                  {selectedDonor.year_of_study ? ` · ${selectedDonor.year_of_study}` : ''}
                </p>
              </div>
              <span className="rounded-xl bg-[#F8E9EA] px-3 py-1.5 text-sm font-bold text-[#842632]">
                {selectedDonor.blood_group}
              </span>
            </div>

            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-[#6B7280]">Institutional Email</dt>
                <dd className="mt-0.5 font-medium break-all text-[#202124]">
                  {selectedDonor.institutional_email}
                </dd>
                <span
                  className={[
                    'mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium',
                    selectedDonor.email_verified_at
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-800',
                  ].join(' ')}
                >
                  {selectedDonor.email_verified_at ? 'Email verified' : 'Email unverified'}
                </span>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280]">Mobile Number</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">{selectedDonor.phone}</dd>
              </div>
              {selectedDonor.affiliation === 'Student' && (
                <div>
                  <dt className="text-xs text-[#6B7280]">University Roll Number</dt>
                  <dd className="mt-0.5 font-mono text-xs font-semibold text-[#202124]">
                    {selectedDonor.roll_number || 'Not recorded'}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-[#6B7280]">Department</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">{selectedDonor.department}</dd>
              </div>
              {selectedDonor.other_department && (
                <div>
                  <dt className="text-xs text-[#6B7280]">Other Department Entry</dt>
                  <dd className="mt-0.5 font-medium text-[#202124]">
                    {selectedDonor.other_department}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-[#6B7280]">Automated Request Alerts</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {selectedDonor.notification_consent
                    ? `Opted in${selectedDonor.notification_consent_at ? ` (${formatDisplayDate(selectedDonor.notification_consent_at)})` : ''}`
                    : selectedDonor.notification_opt_out_at
                      ? `Opted out (${formatDisplayDate(selectedDonor.notification_opt_out_at)})`
                      : 'Not opted in'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280]">Coordinator Review</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {selectedDonor.approval_status === 'approved' ? 'Reviewed' : 'Pending review'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280]">Registered On</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {formatDisplayDate(selectedDonor.created_at)}
                </dd>
              </div>
            </dl>

            {!isDemoDonor(selectedDonor.id) ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E8E8E8] pt-4">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={donorActionLoading}
                    onClick={() => void handleToggleDonorApproval(selectedDonor)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E8E8] bg-white px-3.5 py-2 text-xs font-semibold text-[#202124] hover:bg-[#FAFAF8] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                    {selectedDonor.approval_status === 'approved'
                      ? 'Mark Pending'
                      : 'Mark Reviewed'}
                  </button>
                  <button
                    type="button"
                    disabled={donorActionLoading}
                    onClick={() => void handleToggleDonorAlertConsent(selectedDonor)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E8E8] bg-white px-3.5 py-2 text-xs font-semibold text-[#202124] hover:bg-[#FAFAF8] disabled:opacity-50"
                  >
                    <BellOff className="h-3.5 w-3.5 text-[#6B7280]" />
                    {selectedDonor.notification_consent ? 'Withdraw Alerts' : 'Enable Alerts'}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={donorActionLoading}
                  onClick={() => setDonorToDelete(selectedDonor)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#F8E9EA] px-3.5 py-2 text-xs font-semibold text-[#842632] hover:bg-[#f2d6d8] disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              </div>
            ) : (
              <p className="border-t border-[#E8E8E8] pt-4 text-xs text-[#6B7280]">
                Isolated DEMO DATA record. Use <strong>Clear Demo Data</strong> in the dashboard
                header to remove it.
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* Blood Request Detail Modal */}
      <Modal
        open={Boolean(selectedRequest)}
        title="Blood Request Details"
        onClose={() => setSelectedRequest(null)}
      >
        {selectedRequest && (
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-4">
              <div>
                <p className="font-display text-base font-semibold text-[#202124]">
                  {selectedRequest.requester_name}
                </p>
                <p className="text-xs text-[#6B7280]">
                  {selectedRequest.units_required}{' '}
                  {selectedRequest.units_required === 1 ? 'unit' : 'units'} required by{' '}
                  {formatDisplayDate(selectedRequest.required_date)}
                </p>
              </div>
              <span className="rounded-xl bg-[#F8E9EA] px-3 py-1.5 text-sm font-bold text-[#842632]">
                {selectedRequest.blood_group}
              </span>
            </div>

            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-[#6B7280]">Status</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {REQUEST_STATUS_LABELS[selectedRequest.status]}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280]">Contact Verification</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {selectedRequest.phone_verified && selectedRequest.email_verified
                    ? 'Phone & Email verified'
                    : selectedRequest.phone_verified
                      ? 'Phone verified (Coordinator)'
                      : selectedRequest.email_verified
                        ? 'Email verified only (Phone unverified)'
                        : 'Not verified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280]">Contact Number</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {selectedRequest.requester_phone}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280]">Contact Sharing Consent</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {selectedRequest.contact_consent
                    ? 'Agreed to share number with alerted donors'
                    : 'Coordinator-mediated contact only'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280]">Hospital Name</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {selectedRequest.hospital_name}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#6B7280]">Hospital Location</dt>
                <dd className="mt-0.5 font-medium text-[#202124]">
                  {selectedRequest.hospital_location}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-[#6B7280]">Additional Information</dt>
                <dd className="mt-0.5 rounded-xl border border-[#E8E8E8] bg-[#FAFAF8] p-3 text-[#202124]">
                  {selectedRequest.additional_information || 'None provided.'}
                </dd>
              </div>
            </dl>

            {!isDemoRequest(selectedRequest.id) && (
              <div className="rounded-xl border border-[#E3B4B8] bg-[#F8E9EA]/40 p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#842632]">
                    TEST EMAIL - restricted to configured test recipient
                  </span>
                  {selectedRequest.contact_verified &&
                    (selectedRequest.status === 'verified' ||
                      selectedRequest.status === 'notifications_sent') && (
                      <button
                        type="button"
                        disabled={requestActionLoading}
                        onClick={() => void handleSendTestEmail(selectedRequest)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3B4B8] bg-white px-3 py-1.5 font-semibold text-[#842632] hover:bg-[#F8E9EA] disabled:opacity-50"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        Send Test Email
                      </button>
                    )}
                </div>
                {testDeliveries.filter((td) => td.request_id === selectedRequest.id).length > 0 ? (
                  <ul className="mt-2.5 space-y-1.5 text-[#202124]">
                    {testDeliveries
                      .filter((td) => td.request_id === selectedRequest.id)
                      .map((td) => (
                        <li key={td.id} className="rounded-lg border border-[#E8E8E8] bg-white p-2">
                          <span className="font-semibold capitalize">{td.status}</span>
                          {td.sent_at ? ` · ${formatDisplayDate(td.sent_at)}` : ''}
                          {td.provider_message_id ? ` · ID: ${td.provider_message_id}` : ''}
                          {td.error_message ? (
                            <span className="block text-[#B52F3B]">{td.error_message}</span>
                          ) : null}
                        </li>
                      ))}
                  </ul>
                ) : (
                  <p className="mt-1.5 text-[#6B7280]">
                    No test email dispatched for this request yet. Requires verified requester
                    contact and a verified, opted-in matching donor for the server-configured test
                    address.
                  </p>
                )}
              </div>
            )}

            {!isDemoRequest(selectedRequest.id) ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E8E8E8] pt-4">
                <div className="flex flex-wrap gap-2">
                  {selectedRequest.status === 'pending_verification' && (
                    <button
                      type="button"
                      disabled={requestActionLoading}
                      onClick={() => void handleVerifyRequest(selectedRequest)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Verify Contact
                    </button>
                  )}
                  {selectedRequest.contact_verified &&
                    (selectedRequest.status === 'verified' ||
                      selectedRequest.status === 'notifications_sent') &&
                    settings?.mode !== 'paused' && (
                      <button
                        type="button"
                        disabled={requestActionLoading}
                        onClick={() => void handleSendDonorNotifications(selectedRequest)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#B52F3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#842632] disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Send Donor Notifications
                      </button>
                    )}
                  {selectedRequest.status !== 'closed' && selectedRequest.status !== 'rejected' && (
                    <>
                      <button
                        type="button"
                        disabled={requestActionLoading}
                        onClick={() => void handleSetRequestStatus(selectedRequest, 'closed')}
                        className="rounded-xl border border-[#E8E8E8] bg-white px-3 py-2 text-xs font-semibold text-[#202124] hover:bg-[#FAFAF8] disabled:opacity-50"
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        disabled={requestActionLoading}
                        onClick={() => void handleSetRequestStatus(selectedRequest, 'rejected')}
                        className="rounded-xl border border-[#E8E8E8] bg-white px-3 py-2 text-xs font-semibold text-[#6B7280] hover:bg-[#FAFAF8] disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  disabled={requestActionLoading}
                  onClick={() => setRequestToDelete(selectedRequest)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#F8E9EA] px-3.5 py-2 text-xs font-semibold text-[#842632] hover:bg-[#f2d6d8] disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              </div>
            ) : (
              <p className="border-t border-[#E8E8E8] pt-4 text-xs text-[#6B7280]">
                Isolated DEMO DATA request. Use <strong>Clear Demo Data</strong> in the dashboard
                header to remove it.
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* Confirm Delete Donor Modal */}
      <Modal
        open={Boolean(donorToDelete)}
        title="Remove Donor Registration?"
        onClose={() => !donorActionLoading && setDonorToDelete(null)}
      >
        {donorToDelete && (
          <div className="space-y-4 text-sm">
            <p className="text-[#6B7280]">
              Are you sure you want to permanently remove{' '}
              <span className="font-semibold text-[#202124]">{donorToDelete.full_name}</span> (
              {donorToDelete.blood_group}) from the Amrita Lifeline directory?
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={donorActionLoading}
                onClick={() => setDonorToDelete(null)}
                className="rounded-xl border border-[#E8E8E8] bg-white px-4 py-2 text-xs font-semibold text-[#202124] hover:bg-[#FAFAF8]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={donorActionLoading}
                onClick={() => void confirmDeleteDonor()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B52F3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#842632] disabled:opacity-60"
              >
                {donorActionLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Remove
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Confirm Delete Request Modal */}
      <Modal
        open={Boolean(requestToDelete)}
        title="Remove Blood Request?"
        onClose={() => !requestActionLoading && setRequestToDelete(null)}
      >
        {requestToDelete && (
          <div className="space-y-4 text-sm">
            <p className="text-[#6B7280]">
              Are you sure you want to remove the blood request submitted by{' '}
              <span className="font-semibold text-[#202124]">
                {requestToDelete.requester_name}
              </span>{' '}
              ({requestToDelete.blood_group})?
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={requestActionLoading}
                onClick={() => setRequestToDelete(null)}
                className="rounded-xl border border-[#E8E8E8] bg-white px-4 py-2 text-xs font-semibold text-[#202124] hover:bg-[#FAFAF8]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={requestActionLoading}
                onClick={() => void confirmDeleteRequest()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B52F3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#842632] disabled:opacity-60"
              >
                {requestActionLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Remove
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
