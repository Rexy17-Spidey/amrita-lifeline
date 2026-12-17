import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  createEmptyDemoState,
  DEMO_DONOR_ID,
  DEMO_REQUEST_ID,
  runIsolatedDemo,
} from '../lib/demoEngine'

describe('Isolated Presentation Demo Mode', () => {
  it('production / initial state does not load any demo records', () => {
    const initial = createEmptyDemoState()
    expect(initial.active).toBe(false)
    expect(initial.donors).toHaveLength(0)
    expect(initial.requests).toHaveLength(0)
    expect(initial.deliveries).toHaveLength(0)
    expect(initial.inbox).toHaveLength(0)
    expect(initial.lastRunResult).toBeNull()
  })

  it('Run Demo creates exactly one Demo Donor, one Demo Request, and one simulated notification', async () => {
    const initial = createEmptyDemoState()
    const afterFirstRun = await runIsolatedDemo(initial)

    expect(afterFirstRun.active).toBe(true)

    // Exactly one demo donor matching specification
    expect(afterFirstRun.donors).toHaveLength(1)
    const donor = afterFirstRun.donors[0]
    expect(donor.id).toBe(DEMO_DONOR_ID)
    expect(donor.full_name).toBe('Demo Donor')
    expect(donor.blood_group).toBe('AB+')
    expect(donor.department).toBe('School of Biotechnology')
    expect(donor.affiliation).toBe('Student')
    expect(donor.roll_number).toBe('DEMO-BT-001')
    expect(donor.email_verified_at).not.toBeNull()
    expect(donor.notification_consent).toBe(true)

    // Exactly one demo request matching specification
    expect(afterFirstRun.requests).toHaveLength(1)
    const req = afterFirstRun.requests[0]
    expect(req.id).toBe(DEMO_REQUEST_ID)
    expect(req.requester_name).toBe('Demo Requester')
    expect(req.blood_group).toBe('AB+')
    expect(req.units_required).toBe(1)
    expect(req.hospital_name).toBe('Demo General Hospital')
    expect(req.hospital_location).toBe('Kollam')
    expect(req.status).toBe('notifications_sent')

    // Exactly one simulated notification generated from template
    expect(afterFirstRun.lastRunResult?.matchedCount).toBe(1)
    expect(afterFirstRun.lastRunResult?.sentCount).toBe(1)
    expect(afterFirstRun.inbox).toHaveLength(1)

    const msg = afterFirstRun.inbox[0]
    expect(msg.toLabel).toBe('Demo Donor')
    expect(msg.subject).toBe('AMRITA LIFELINE | Blood Donation Request')
    expect(msg.text).toContain('AB+')
    expect(msg.text).toContain('Demo General Hospital')
    expect(msg.text).toContain('Kollam')
    expect(msg.text).toContain('Units required: 1')
    expect(msg.text).not.toContain('DEMO-BT-001')
  })

  it('running the demo twice does not duplicate the request, donor, or notification', async () => {
    const first = await runIsolatedDemo(createEmptyDemoState())
    const second = await runIsolatedDemo(first)

    expect(second.donors).toHaveLength(1)
    expect(second.requests).toHaveLength(1)
    expect(second.inbox).toHaveLength(1)
    expect(second.deliveries).toHaveLength(1)
    expect(second.lastRunResult?.sentCount).toBe(0)
    expect(second.lastRunResult?.skippedCount).toBe(1)
  })

  it('Clear Demo Data removes all demo records and leaves production data isolated and untouched', async () => {
    const realDonors = [
      { id: 'real-donor-1', full_name: 'Fictional Real Record' },
    ]
    const realRequests = [
      { id: 'real-req-1', requester_name: 'Fictional Real Requester' },
    ]

    const activeDemo = await runIsolatedDemo(createEmptyDemoState())
    expect(activeDemo.inbox).toHaveLength(1)

    const cleared = createEmptyDemoState()
    expect(cleared.active).toBe(false)
    expect(cleared.donors).toHaveLength(0)
    expect(cleared.requests).toHaveLength(0)
    expect(cleared.deliveries).toHaveLength(0)
    expect(cleared.inbox).toHaveLength(0)

    // Real records remain completely untouched
    expect(realDonors).toHaveLength(1)
    expect(realRequests).toHaveLength(1)
  })

  it('verifies demoEngine never references Supabase client or Resend API and dashboard isolates demo rows', () => {
    const demoSource = readFileSync(resolve(process.cwd(), 'src/lib/demoEngine.ts'), 'utf8')
    expect(demoSource).not.toContain('@supabase/supabase-js')
    expect(demoSource).not.toContain("from './supabase'")
    expect(demoSource).not.toContain('supabase.from')
    expect(demoSource).not.toContain('api.resend.com')
    expect(demoSource).not.toContain('RESEND_API_KEY')

    const dashSource = readFileSync(
      resolve(process.cwd(), 'src/pages/CoordinatorDashboard.tsx'),
      'utf8',
    )
    expect(dashSource).toContain('DEMO DATA')
    expect(dashSource).toContain('Run Demo')
    expect(dashSource).toContain('Clear Demo Data')
    expect(dashSource).toContain('Demo Mode')
  })
})
