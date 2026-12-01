const authBase = new URL('./api/moh/auth/', import.meta.url);
// The built-in page is under /chat/ (including any application path base).
const endpoint = name => new URL(name, authBase);

async function request(name, body) {
  const response = await fetch(endpoint(name), {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  if (!response.ok) {
    const message = response.status === 401 ? 'Invalid username or password.'
      : response.status === 429 ? 'Too many attempts. Please try again in a minute.'
      : 'Sign-in is unavailable. Please try again or continue as guest.';
    throw new Error(message);
  }
  return response.json();
}

export async function mountAccountNav() {
  const name = document.getElementById('account-name');
  const login = document.getElementById('login-link');
  const logout = document.getElementById('logout-button');
  const status = document.getElementById('auth-status');
  try {
    const account = await request('me');
    login.hidden = !account.enabled || account.authenticated;
    name.hidden = !account.authenticated;
    logout.hidden = !account.authenticated;
    name.textContent = account.authenticated ? account.name : '';
  } catch {
    status.textContent = 'Account status unavailable. You can still chat as a guest.';
    login.hidden = false;
  }
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      await request('logout', {});
      window.location.replace('./');
    } catch {
      status.textContent = 'Could not log out. Please retry.';
      logout.disabled = false;
    }
  });
}

export async function mountLogin() {
  const form = document.getElementById('login-form');
  const status = document.getElementById('login-status');
  const submit = form.querySelector('button[type="submit"]');
  const username = document.getElementById('username');
  const password = document.getElementById('password');
  try {
    const account = await request('me');
    if (account.authenticated) { window.location.replace('./'); return; }
    if (!account.enabled) { status.textContent = 'Demo sign-in is disabled. Continue as guest.'; return; }
    submit.disabled = false;
  } catch (error) {
    status.textContent = error.message;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = 'Signing in…';
    try {
      await request('login', { username: username.value.trim(), password: password.value });
      password.value = '';
      window.location.replace('./');
    } catch (error) {
      password.value = '';
      status.textContent = error.message;
      password.focus();
      submit.disabled = false;
    }
  });
}
