// Used for bare-metal / local PM2 deployments only.
// Inside Docker the container runs `node dist/server.js` directly —
// Docker's `restart: unless-stopped` replaces pm2's process supervision.
module.exports = {
  apps: [
    {
      name: 'camera-stream-app',
      script: 'dist/server.cjs',
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      env: {
        NODE_ENV: 'production',
        PORT: 3000
      },
      env_development: {
        NODE_ENV: 'development',
        PORT: 3000,
        watch: true,
        ignore_watch: ['node_modules', 'logs', 'dist']
      },
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: './logs/err.log',
      out_file: './logs/out.log',
      combine_logs: true
    }
  ]
};
