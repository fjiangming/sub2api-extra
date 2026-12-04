'use strict';

const { createApp } = require('../src/app');
const { AuthService } = require('../src/auth');
const { loadConfig } = require('../src/config');

async function startPreview({ port = 0 } = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    OPERATIONS_CENTER_AUTH_MODE: 'local',
    OPERATIONS_CENTER_ADMIN_PASSWORD: 'documents-preview-local-only'
  });
  const auth = new AuthService(config);
  const app = createApp({ config, auth, database: { maintenance: null },
    inspector: {}, metrics: {}, storage: {}, scheduler: {}, retention: {}, sub2api: {} });
  const server = app.listen(port, '127.0.0.1');
  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
  } catch (error) {
    auth.close();
    throw error;
  }
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    auth,
    async close() {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      auth.close();
    }
  };
}

if (require.main === module) {
  startPreview({ port: Number(process.env.DOCUMENTS_PREVIEW_PORT || 0) }).then(preview => {
    console.log(`Documents preview: ${preview.base}/documents/`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
      preview.close().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
    });
  }).catch(error => { console.error(error); process.exitCode = 1; });
}

module.exports = { startPreview };
