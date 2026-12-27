const statusPill = document.getElementById('statusPill');
const formStep = document.getElementById('formStep');
const codeStep = document.getElementById('codeStep');
const errorText = document.getElementById('errorText');
const pairCode = document.getElementById('pairCode');

// Each browser/visitor pairs their own number into its own session — this id
// is what's polled for status once a code has been generated.
let currentSessionId = null;
let pollTimer = null;

function setStatus(state) {
  statusPill.textContent = state.replace(/_/g, ' ');
  statusPill.className = 'status-pill status-' + state.toLowerCase();
}

async function pollStatus() {
  if (!currentSessionId) return;
  try {
    const res = await fetch(`/api/sessions/${currentSessionId}/status`);
    const data = await res.json();
    setStatus(data.state);
    if (data.state === 'CONNECTED') {
      formStep.style.display = 'none';
      codeStep.style.display = 'none';
      errorText.textContent = '';
      clearInterval(pollTimer);
      document.getElementById('statusBox').insertAdjacentHTML('afterend',
        '<p style="text-align:center;color:#2ecc71;">✅ WhatsApp connected! You can start sending commands.</p>');
    }
  } catch (_) {}
}

document.getElementById('generateBtn').addEventListener('click', async () => {
  const number = document.getElementById('numberInput').value.trim();
  errorText.textContent = '';
  if (!number) {
    errorText.textContent = 'Enter your WhatsApp number.';
    return;
  }
  try {
    // 1. Create a brand new session (a fresh WhatsApp connection just for this number)
    const sessionRes = await fetch('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number }) });
    const sessionData = await sessionRes.json();
    if (!sessionRes.ok) {
      errorText.textContent = sessionData.error || 'Could not start a new session.';
      return;
    }
    currentSessionId = sessionData.sessionId;

    // 2. Ask WhatsApp for a pairing code for that session + number
    const res = await fetch(`/api/sessions/${currentSessionId}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ number })
    });
    const data = await res.json();
    if (!res.ok) {
      errorText.textContent = data.error || 'Failed to generate pairing code.';
      return;
    }
    pairCode.textContent = data.code;
    formStep.style.display = 'none';
    codeStep.style.display = 'block';

    clearInterval(pollTimer);
    pollTimer = setInterval(pollStatus, 3000);
    pollStatus();
  } catch (err) {
    errorText.textContent = 'Network error. Try again.';
  }
});

document.getElementById('backBtn').addEventListener('click', () => {
  clearInterval(pollTimer);
  currentSessionId = null;
  setStatus('DISCONNECTED');
  codeStep.style.display = 'none';
  formStep.style.display = 'block';
});
