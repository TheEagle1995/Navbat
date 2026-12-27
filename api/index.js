// Vercel function: every request is rewritten here (vercel.json) and served by the Nest app
// compiled into dist/ by the build command.
module.exports = require('../dist/serverless.js').default;
