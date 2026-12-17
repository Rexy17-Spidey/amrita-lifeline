import { CONFIRMED_INSTITUTIONAL_DOMAINS, ROLL_NUMBER_CONFIG } from './constants'

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim())
}

/**
 * Enforces confirmed Amritapuri / Amrita institutional email domains for donor registration.
 * Must stay aligned with server-side domain checks in `verify-donor-email`.
 */
export function isConfirmedInstitutionalEmail(
  email: string,
  allowedDomains: readonly string[] = CONFIRMED_INSTITUTIONAL_DOMAINS,
): boolean {
  const clean = email.trim().toLowerCase()
  if (!EMAIL_REGEX.test(clean)) return false
  const atIndex = clean.lastIndexOf('@')
  if (atIndex <= 0) return false
  const domain = clean.slice(atIndex + 1)
  return allowedDomains.includes(domain)
}

export function isValidPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 10 && digits.length <= 15
}

/**
 * Normalises student roll numbers consistently before storage or comparison:
 * trims leading/trailing whitespace, collapses internal whitespace, and uppercases.
 */
export function normaliseRollNumber(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase()
}

export function validateRollNumber(
  value: string,
  config: {
    minLength: number
    maxLength: number
    pattern: RegExp | null
  } = ROLL_NUMBER_CONFIG,
): string | null {
  const normalised = normaliseRollNumber(value)
  if (normalised.length < config.minLength) {
    return `Please enter your University Roll Number (at least ${config.minLength} characters).`
  }
  if (normalised.length > config.maxLength) {
    return `University Roll Number must be ${config.maxLength} characters or fewer.`
  }
  if (config.pattern && !config.pattern.test(normalised)) {
    return 'Please check the University Roll Number format.'
  }
  return null
}

export function createClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export function getTodayIsoDate(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function formatDisplayDate(isoString: string): string {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) {
    return isoString
  }
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date)
}

/**
 * Basic client-side submission cooldown to discourage accidental or automated rapid retries.
 * Server-side validation and RLS remain the authoritative security boundary.
 */
const COOLDOWN_MS = 10_000

export function checkSubmissionCooldown(key: string): number {
  try {
    const raw = sessionStorage.getItem(`al_cooldown_${key}`)
    if (!raw) return 0
    const elapsed = Date.now() - Number(raw)
    if (Number.isNaN(elapsed) || elapsed >= COOLDOWN_MS) return 0
    return Math.ceil((COOLDOWN_MS - elapsed) / 1000)
  } catch {
    return 0
  }
}

export function markSubmissionTime(key: string): void {
  try {
    sessionStorage.setItem(`al_cooldown_${key}`, String(Date.now()))
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}
