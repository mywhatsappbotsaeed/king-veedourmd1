const statusPill = document.getElementById('statusPill');
const formStep = document.getElementById('formStep');
const codeStep = document.getElementById('codeStep');
const errorText = document.getElementById('errorText');
const pairCode = document.getElementById('pairCode');
const generateBtn = document.getElementById('generateBtn');
const copyCodeBtn = document.getElementById('copyCodeBtn');
const copyStatus = document.getElementById('copyStatus');

let currentSessionId = null;
let pollTimer = null;
let connectedMessageShown = false;

function setStatus(state) {
  statusPill.textContent = String(state || 'DISCONNECTED').replace(/_/g, ' ');
  statusPill.className = 'status-pill status-' + String(state || 'DISCONNECTED').toLowerCase();
}

async function apiJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The request could not be completed.');
  return data;
}

async function discardPendingSession() {
  const id = currentSessionId;
  currentSessionId = null;
  if (id) {
    await fetch('/api/sessions/' + encodeURIComponent(id) + '/pending', { method: 'DELETE' }).catch(() => {});
  }
}

async function pollStatus() {
  if (!currentSessionId) return;
  try {
    const data = await apiJson('/api/sessions/' + encodeURIComponent(currentSessionId) + '/status');
    setStatus(data.state);
    if (data.state === 'CONNECTED') {
      formStep.style.display = 'block';
      codeStep.style.display = 'none';
      errorText.textContent = '';
      generateBtn.disabled = false;
      generateBtn.textContent = 'PAIR ANOTHER NUMBER';
      clearInterval(pollTimer);
      if (!connectedMessageShown) {
        connectedMessageShown = true;
        const message = document.createElement('p');
        message.style.cssText = 'text-align:center;color:#57e3a2;font-weight:800;margin-top:18px;';
        message.id = 'connectedMessage';
        message.textContent = '✓ WhatsApp connected successfully. Your linked bot session is ready. You can pair another number below.';
        document.getElementById('statusBox').insertAdjacentElement('afterend', message);
      }
    } else if (data.state === 'ERROR' || data.state === 'LOGGED_OUT') {
      clearInterval(pollTimer);
      errorText.textContent = data.lastError || 'WhatsApp could not complete pairing. Request a new code.';
      codeStep.style.display = 'none';
      formStep.style.display = 'block';
    }
  } catch (_) {
    // A temporary polling failure should not erase a valid pairing code.
  }
}

generateBtn.addEventListener('click', async () => {
  const number = document.getElementById('numberInput').value.trim();
  errorText.textContent = '';
  copyStatus.textContent = '';
  if (!number) {
    errorText.textContent = 'Enter your WhatsApp number with its country code.';
    return;
  }

  generateBtn.disabled = true;
  generateBtn.textContent = 'CONNECTING TO WHATSAPP…';
  try {
    clearInterval(pollTimer);
    connectedMessageShown = false;
    document.getElementById('connectedMessage')?.remove();
    await discardPendingSession();
    const sessionData = await apiJson('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ number })
    });
    currentSessionId = sessionData.sessionId;

    // The server waits for Baileys to establish its WhatsApp transport before
    // asking WhatsApp to issue the one-time pairing code.
    const data = await apiJson('/api/sessions/' + encodeURIComponent(currentSessionId) + '/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ number })
    });

    if (!data.code || typeof data.code !== 'string') {
      throw new Error('WhatsApp did not return a pairing code. Please try again.');
    }

    pairCode.textContent = data.code.replace(/\s+/g, '').toUpperCase();
    formStep.style.display = 'none';
    codeStep.style.display = 'block';
    setStatus('PAIRING_REQUIRED');
    clearInterval(pollTimer);
    pollTimer = setInterval(pollStatus, 2500);
    await pollStatus();
  } catch (err) {
    errorText.textContent = err.message || 'Could not request a WhatsApp pairing code.';
    await discardPendingSession();
  } finally {
    generateBtn.disabled = false;
    generateBtn.textContent = 'REQUEST WHATSAPP CODE';
  }
});

copyCodeBtn.addEventListener('click', async () => {
  const code = pairCode.textContent.trim();
  if (!code || code === '------') return;
  try {
    await navigator.clipboard.writeText(code);
    copyStatus.textContent = '✓ Pairing code copied. Open WhatsApp → Linked devices → Link with phone number.';
  } catch (_) {
    const field = document.createElement('textarea');
    field.value = code;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    copyStatus.textContent = copied ? '✓ Pairing code copied.' : 'Select and copy the code above.';
  }
});

document.getElementById('backBtn').addEventListener('click', async () => {
  clearInterval(pollTimer);
  await discardPendingSession();
  setStatus('DISCONNECTED');
  codeStep.style.display = 'none';
  formStep.style.display = 'block';
  pairCode.textContent = '------';
  copyStatus.textContent = '';
  errorText.textContent = '';
  connectedMessageShown = false;
});
