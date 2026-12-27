export default defineNitroPlugin((nitroApp) => {
  // Build the container at startup so invalid configuration fails fast
  // instead of on the first request.
  const { config, identity, review } = useContainer();

  // Load the FSRS-6 model now (plan 4.1): the library loads it asynchronously,
  // and a packaging or configuration problem must stop the server at startup
  // rather than fail the first review. The line names the scheduler version.
  review.loadScheduler()
    .then((scheduler) => {
      console.info(`[review] FSRS scheduler loaded: ${scheduler.version}`);
    })
    .catch((error: unknown) => {
      console.error(`[review] FSRS scheduler failed to load: ${error instanceof Error ? error.message : 'unknown error'}`);
      process.exit(1);
    });
  // Evidence for the runtime check (D-59, AC-4): createContainer has already verified native Temporal.
  console.info(`[time] local days use native Temporal (time zone data ${process.versions.tz ?? 'unknown'})`);

  // Insert-only seeding of the allowlist (ARCHITECTURE.md section 8.4). Counts
  // are logged, never the addresses (AGENTS.md security rule 5).
  identity.seedAllowlist(config.allowedEmails)
    .then(({ added, invalidCount }) => {
      if (added > 0 || invalidCount > 0) {
        console.info(`[identity] allowlist seeded: ${added} added, ${invalidCount} invalid entries ignored`);
      }
    })
    .catch((error: unknown) => {
      console.error(`[identity] allowlist seeding failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    });

  nitroApp.hooks.hook('close', async () => {
    await disposeContainer();
  });
});
