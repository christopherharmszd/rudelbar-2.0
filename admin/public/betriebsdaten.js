import {createSessionApi} from './session-api.js';
import {signInPath} from './session-paths.js';

const status = document.querySelector('#runtime-status');
const error = document.querySelector('#runtime-error');
const button = document.querySelector('#runtime-sync');
const signIn = () => location.replace(signInPath('/betriebsdaten'));
let user;

const api = createSessionApi({
  getUser: () => user,
  setUser: next => { user = next; },
  onExpired: signIn,
});

function showError(message) {
  error.textContent = message;
  error.hidden = false;
}

async function loadStatus() {
  const {projection} = await api('/api/abend/runtime/status');
  status.textContent = projection?.ready
    ? `Letzter Abgleich: ${new Date(projection.synced_at).toLocaleString('de-DE', {timeZone: 'Europe/Berlin'})}`
    : 'Der erste Abgleich steht noch aus.';
}

button.addEventListener('click', async () => {
  button.disabled = true;
  error.hidden = true;
  status.textContent = 'Betriebsdaten werden synchronisiert …';
  try {
    const result = await api('/api/abend/runtime/synchronize', 'POST', {});
    if (!result.enabled) throw new Error('Die Betriebsdaten sind auf diesem Dienst nicht aktiviert.');
    await loadStatus();
  } catch (cause) {
    status.textContent = 'Der Abgleich konnte gerade nicht abgeschlossen werden.';
    showError(cause.message);
  } finally {
    button.disabled = false;
  }
});

try {
  ({user} = await api('/api/session'));
  if (!user) signIn();
  else {
    await loadStatus();
    button.disabled = false;
  }
} catch (cause) {
  status.textContent = 'Status konnte nicht geladen werden.';
  showError(cause.message);
}
