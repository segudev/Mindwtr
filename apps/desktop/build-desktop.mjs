const config = process.platform === 'darwin'
    ? ['--config', 'src-tauri/tauri.qa.conf.json']
    : [];

const result = Bun.spawnSync(
    ['bunx', 'tauri', 'build', ...config, ...process.argv.slice(2)],
    { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' },
);

process.exit(result.exitCode);
