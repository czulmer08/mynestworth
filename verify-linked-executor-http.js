require('./fixtures/persistence-http/mirror-cases.cjs')(false).catch(error => { console.error(error); process.exitCode = 1; });
