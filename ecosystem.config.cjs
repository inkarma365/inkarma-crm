// pm2 process for the CRM on the server, in the app folder (the release, see docs/deploy.md):
//   pm2 start ecosystem.config.cjs && pm2 save        first start
//   pm2 reload ecosystem.config.cjs --update-env      after a deploy (scripts/deploy.sh does it)
//
// Configuration lives in the server's .env next to this file (chmod 600, never in the release):
// Next's standalone server.js loads .env from its own folder at start-up (process.env wins).
// PORT is the exception: server.js reads it before loading .env, so it is read here from the same
// .env and passed to the process; the CloudPanel site's port goes in .env as PORT=<porta>.
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { parseEnv } = require("node:util");

const envFile = path.join(__dirname, ".env");
const fileEnv = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};

module.exports = {
  apps: [
    {
      name: "inkarma-crm",
      script: "server.js",
      cwd: __dirname,
      node_args: "--disable-warning=ExperimentalWarning", // node:sqlite still says it's experimental on Node 22
      env: {
        NODE_ENV: "production",
        PORT: fileEnv.PORT || "3000",
        HOSTNAME: "127.0.0.1", // only nginx reaches the app
      },
      max_memory_restart: "400M",
      kill_timeout: 5000,
      time: true,
    },
  ],
};
