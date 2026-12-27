require('dotenv').config();

const store = require('./src/store');
const wa = require('./src/whatsapp');
const { createServer } = require('./src/server');

async function main() {
  store.load();
  store.log('server', 'Server starting up');

  await wa.restoreExistingSessions();
  store.log('whatsapp', `Restored ${store.listSessions().length} existing WhatsApp session(s)`);
  require('./src/scheduler').start();

  const app = createServer();
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    store.log('server', `Dashboard listening on port ${port}`);
    console.log(`King Veedour MD dashboard running on port ${port}`);
  });
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
