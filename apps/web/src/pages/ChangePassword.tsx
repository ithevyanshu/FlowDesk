import { useState, type FormEvent } from 'react'
import { api, ApiError, type User } from '../api'
import { ErrorLine } from '../RecordParts'

/**
 * Sets a new password. `forced`: the password was chosen by an admin, so this is the
 * only thing on screen until it is replaced.
 */
export default function ChangePassword({ forced = false, onChanged, onSignOut }: { forced?: boolean; onChanged: (user: User) => void; onSignOut?: () => void }) {
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formEl = event.currentTarget
    const form = new FormData(formEl)
    const currentPassword = String(form.get('current'))
    const newPassword = String(form.get('new'))
    setError('')
    setDone(false)
    if (newPassword !== form.get('confirm')) return setError('The two new passwords are different.')
    if (newPassword === currentPassword) return setError('Choose a password different from the current one.')
    setBusy(true)
    try {
      const user = await api<User>('/me/password', { body: { currentPassword, newPassword } })
      formEl.reset()
      setDone(true)
      onChanged(user)
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 429
          ? 'Too many attempts. Wait a minute, then try again.'
          : e instanceof ApiError && e.status === 400
            ? e.message
            : 'Could not change the password. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className={forced ? 'card' : 'form'} onSubmit={submit}>
      {forced ? (
        <>
          <h1>Choose your password</h1>
          <p className="muted">Your account was set up with a temporary password. Choose your own to continue.</p>
        </>
      ) : null}
      <label>
        {forced ? 'Temporary password' : 'Current password'}
        <input name="current" type="password" autoComplete="current-password" required autoFocus={forced} />
      </label>
      <label>
        New password
        <input name="new" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
        <small>At least 12 characters. A few unrelated words make a strong one.</small>
      </label>
      <label>
        New password again
        <input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
      </label>
      <ErrorLine>{error}</ErrorLine>
      {done && !forced && (
        <p role="status" className="muted">
          Password changed. You stay signed in here. Your other devices were signed out, and your access tokens for AI assistants stopped working.
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Changing…' : 'Change password'}
        </button>
        {onSignOut && (
          <button type="button" className="secondary" onClick={onSignOut}>
            Sign out
          </button>
        )}
      </div>
    </form>
  )
}
