'use strict';

const path = require('node:path');
const Database = require('better-sqlite3');
process.once('message', settings => {
  const db = new Database(path.join(settings.directory,'conversation-logs','archive.sqlite'));
  db.exec("BEGIN IMMEDIATE; UPDATE cl_compaction_state SET error_code='fixture_uncommitted' WHERE singleton=1");
  process.send({ type:'phase',phase:'compacting' });
  setInterval(() => {},1000);
});
