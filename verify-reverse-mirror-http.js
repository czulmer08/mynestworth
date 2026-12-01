require('./fixtures/persistence-http/mirror-cases.cjs')(true).catch(error => { console.error(error); process.exitCode = 1; });
