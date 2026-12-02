// Staff login (design «Login SIGARD v2»): validation, the single credentials message, keeping the
// email and emptying the password after a failure, and source contracts of the form. The browser
// behaviour (focus, announcements, Mostrar/Ocultar) is covered by scripts/admin-login.browser.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterFailure, emailError, LOGIN_MESSAGES, LOGIN_PREVIEWS, loginErrorMessage, loginPreview, passwordError, recheckField, validateLogin } from '../src/services/adminLogin.mjs'

const source = path => readFile(new URL(path, import.meta.url), 'utf8')

test('client validation: empty email, invalid format and empty password', () => {
  assert.deepEqual(validateLogin({ email: '', password: '' }), { email: 'Ingresá tu correo institucional.', password: 'Ingresá tu contraseña.' })
  assert.deepEqual(validateLogin({ email: '   ', password: 'x' }), { email: 'Ingresá tu correo institucional.' })
  for (const bad of ['persona', 'persona@', 'persona@ejemplo', 'per sona@ejemplo.test', '@ejemplo.test']) assert.equal(emailError(bad), 'Revisá el formato del correo.', bad)
  for (const good of ['persona@ejemplo.test', '  persona@ejemplo.test  ', 'a.b-c@sub.ejemplo.test']) assert.equal(emailError(good), '', good)
  assert.equal(passwordError(''), 'Ingresá tu contraseña.')
  // A password made of spaces is a password: it is the API that decides whether it is right.
  assert.equal(passwordError('   '), '')
  assert.deepEqual(validateLogin({ email: 'persona@ejemplo.test', password: 'ficticia' }), {})
})

test('an error goes away as soon as the value is valid; untouched fields are not checked', () => {
  let errors = validateLogin({ email: '', password: '' })
  errors = recheckField(errors, 'email', 'persona')
  assert.equal(errors.email, 'Revisá el formato del correo.')
  errors = recheckField(errors, 'email', 'persona@ejemplo.test')
  assert.equal('email' in errors, false)
  assert.equal(errors.password, 'Ingresá tu contraseña.')
  errors = recheckField(errors, 'password', 'f')
  assert.deepEqual(errors, {})
  // Without a previous error, typing does not raise one.
  assert.deepEqual(recheckField({}, 'email', 'per'), {})
})

test('the same message for an unknown email and a wrong password; other failures do not reuse it', () => {
  // The API answers 401 «Credenciales inválidas» in both cases and 422 for values it rejects.
  for (const status of [401, 422]) assert.equal(loginErrorMessage({ status }), 'El correo o la contraseña no son correctos. Revisalos e intentá de nuevo.')
  assert.equal(loginErrorMessage({ status: 429 }), LOGIN_MESSAGES.tooMany)
  assert.equal(loginErrorMessage({ status: 403 }), LOGIN_MESSAGES.role)
  assert.equal(loginErrorMessage(new Error('Failed to fetch')), LOGIN_MESSAGES.unavailable)
  // The server's own wording never reaches the screen.
  assert.doesNotMatch(Object.values(LOGIN_MESSAGES).join(' '), /inválid|no existe|no encontrad|no registrad/i)
})

test('after a failure the email is kept and the password emptied', () => {
  assert.deepEqual(afterFailure({ email: 'persona@ejemplo.test', password: 'equivocada' }), { email: 'persona@ejemplo.test', password: '' })
})

test('development previews: the five states, fictional values, nothing else', () => {
  assert.deepEqual(LOGIN_PREVIEWS, ['normal', 'foco', 'campos', 'cargando', 'credenciales'])
  assert.equal(loginPreview('normal'), null); assert.equal(loginPreview(null), null); assert.equal(loginPreview('vencida'), null)
  assert.equal(loginPreview('foco').focus, 'password')
  assert.deepEqual(loginPreview('campos').errors, validateLogin({ email: '', password: '' }))
  assert.equal(loginPreview('cargando').loading, true)
  assert.deepEqual(loginPreview('credenciales'), { credentials: { email: 'persona@ejemplo.test', password: '' }, failure: LOGIN_MESSAGES.credentials })
  for (const name of LOGIN_PREVIEWS) assert.doesNotMatch(JSON.stringify(loginPreview(name)), /@(?!ejemplo\.test)/)
})

test('form source: attributes, announcements and previews gated to development', async () => {
  const form = await source('../src/components/AdminLoginForm.jsx')
  for (const text of [
    'type="email" inputMode="email" autoComplete="username" autoCapitalize="off" spellCheck="false"',
    'autoComplete="current-password"', '<label htmlFor="correo">', '<label htmlFor="clave">',
    'aria-controls="clave" aria-pressed={visible}', 'role="alert" tabIndex="-1"', 'role="status"',
    "aria-busy={loading ? 'true' : undefined}", 'readOnly={loading}', 'noValidate',
    'if (!import.meta.env.DEV', "setCredentials(afterFailure)",
  ]) assert.ok(form.includes(text), text)
  // A single h1, no placeholders, no features that do not exist, no technical or official wording.
  assert.equal(form.match(/<h1/g).length, 1)
  assert.doesNotMatch(form, /placeholder=/)
  assert.doesNotMatch(form, /Olvidaste|Recordarme|Google|prototipo|demostración|experimental|Ministerio|Municipio|vencid|inactividad/i)
  // The submit button is not disabled beforehand: only while sending.
  assert.match(form, /<button type="submit" className="login-submit" disabled=\{loading\}>/)
  const app = await source('../src/App.jsx')
  assert.match(app.match(/<nav className="main-nav"[^]*?<\/nav>/)[0], /<NavLink to="\/admin">Administración<\/NavLink>/)
  assert.match(app, /<Link className="footer-staff-link" to="\/admin">Acceso para personal<\/Link>/)
})
