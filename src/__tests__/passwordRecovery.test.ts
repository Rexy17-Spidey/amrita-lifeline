import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PASSWORD_RECOVERY_REDIRECT_URL } from '../lib/constants'

describe('Coordinator Password Recovery Flow', () => {
  it('configures the exact production redirect URL and enables detectSessionInUrl', () => {
    expect(PASSWORD_RECOVERY_REDIRECT_URL).toBe(
      'https://amrita-lifeline.vercel.app/update-password',
    )

    const supabaseClientSrc = readFileSync(
      resolve(process.cwd(), 'src/lib/supabase.ts'),
      'utf8',
    )
    expect(supabaseClientSrc).toContain('detectSessionInUrl: true')
  })

  it('adds Forgot password? link on CoordinatorLogin and registers routes in App.tsx', () => {
    const loginSrc = readFileSync(
      resolve(process.cwd(), 'src/pages/CoordinatorLogin.tsx'),
      'utf8',
    )
    expect(loginSrc).toContain('Forgot password?')
    expect(loginSrc).toContain('/coordinator/forgot-password')

    const appSrc = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8')
    expect(appSrc).toContain('path="/coordinator/forgot-password"')
    expect(appSrc).toContain('path="/update-password"')
  })

  it('uses resetPasswordForEmail with PASSWORD_RECOVERY_REDIRECT_URL and does not create accounts', () => {
    const forgotSrc = readFileSync(
      resolve(process.cwd(), 'src/pages/ForgotPassword.tsx'),
      'utf8',
    )
    expect(forgotSrc).toContain('resetPasswordForEmail')
    expect(forgotSrc).toContain('PASSWORD_RECOVERY_REDIRECT_URL')
    expect(forgotSrc).not.toContain('signUp')
    expect(forgotSrc).not.toContain('service_role')
    expect(forgotSrc).not.toContain(".from('coordinators').insert")
  })

  it('handles PASSWORD_RECOVERY, calls updateUser, preserves coordinator membership, and protects unauthenticated visitors', () => {
    const updateSrc = readFileSync(
      resolve(process.cwd(), 'src/pages/UpdatePassword.tsx'),
      'utf8',
    )
    expect(updateSrc).toContain("event === 'PASSWORD_RECOVERY'")
    expect(updateSrc).toContain('supabase.auth.updateUser')
    expect(updateSrc).toContain('verifyCurrentCoordinator')
    expect(updateSrc).not.toContain('service_role')
    expect(updateSrc).not.toContain(".from('coordinators').insert")
    expect(updateSrc).not.toContain(".from('coordinators').upsert")
  })

  it('documents the production redirect URL in README.md and ADMIN_SETUP.md', () => {
    const readmeSrc = readFileSync(resolve(process.cwd(), 'README.md'), 'utf8')
    const adminSetupSrc = readFileSync(resolve(process.cwd(), 'ADMIN_SETUP.md'), 'utf8')

    expect(readmeSrc).toContain('https://amrita-lifeline.vercel.app/update-password')
    expect(adminSetupSrc).toContain('https://amrita-lifeline.vercel.app/update-password')
  })
})
