const statusPill = document.getElementById('statusPill');
const formStep = document.getElementById('formStep');
const codeStep = document.getElementById('codeStep');
const errorText = document.getElementById('errorText');
const pairCode = document.getElementById('pairCode');

function setStatus(state) {
  statusPill.textContent = state.replace(/_/g, ' ');
  statusPill.className = 'status-pill status-' + state.toLowerCase();
}

async function pollStatus() {
  try {
    const res = await fetch('/api/connection-status');
    const data = await res.json();
    setStatus(data.state);
    if (data.state === 'CONNECTED') {
      formStep.style.display = 'none';
      codeStep.style.display = 'none';
      errorText.textContent = '';
      document.getElementById('statusBox').insertAdjacentHTML('afterend',
        '<p style="text-align:center;color:#2ecc71;">✅ WhatsApp connected! You can start sending commands.</p>');
    }
  } catch (_) {}
}
setInterval(pollStatus, 3000);
pollStatus();

document.getElementById('generateBtn').addEventListener('click', async () => {
  const number = document.getElementById('numberInput').value.trim();
  errorText.textContent = '';
  if (!number) {
    errorText.textContent = 'Enter your WhatsApp number.';
    return;
  }
  try {
    const res = await fetch('/api/pair', {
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
  } catch (err) {
    errorText.textContent = 'Network error. Try again.';
  }
});

document.getElementById('backBtn').addEventListener('click', () => {
  codeStep.style.display = 'none';
  formStep.style.display = 'block';
});
