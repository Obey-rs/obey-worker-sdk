import { createWorker, type WorkerLogEntry } from "../src";

const worker = createWorker({
  natsUrl: process.env.NATS_URL ?? "nats://127.0.0.1:4222",
  discordToken: process.env.DISCORD_TOKEN!,
  queueGroup: "worker-general",
  subjects: ["obey.general.>"],
  printLogs: false,
});

worker.on("logs", (entry: WorkerLogEntry) => {
  const meta = {
    level: entry.level,
    timestamp: entry.timestamp,
    envelopeId: entry.envelopeId,
    commandName: entry.commandName,
    eventName: entry.eventName,
    customId: entry.customId,
  };

  if (entry.level === "error") {
    console.error(`[${new Date(entry.timestamp).toISOString()}] ERROR ${entry.message}`, meta, entry.error);
    return;
  }

  console.log(`[${new Date(entry.timestamp).toISOString()}] ${entry.level.toUpperCase()} ${entry.message}`, meta);
});

worker.onSlashCommand("ping", async (ctx) => {
  await ctx.reply({
    content: `Pong! Internal transit: ~${ctx.internalLatencyMs} ms`,
    ephemeral: true,
  });
});

await worker.start();
