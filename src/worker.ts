import { EventEmitter } from "node:events";
import { REST } from "@discordjs/rest";
import {
  ApplicationCommandType,
  InteractionType,
  type APIApplicationCommandAutocompleteInteraction,
  type APIChatInputApplicationCommandInteraction,
  type APIInteraction,
  type APIMessageComponentInteraction,
  type APIModalSubmitInteraction,
} from "discord-api-types/v10";
import { connect, type NatsConnection } from "nats";
import {
  createAutocompleteContext,
  createComponentContext,
  createModalContext,
  createSlashContext,
} from "./context";
import { parseEnvelope } from "./parser";
import type {
  AutocompleteContext,
  ComponentContext,
  LogLevel,
  ModalContext,
  ObeyEnvelope,
  SlashCommandContext,
  WorkerLogEntry,
  WorkerOptions,
} from "./types";

type SlashHandler = (ctx: SlashCommandContext) => Promise<void> | void;
type AutocompleteHandler = (ctx: AutocompleteContext) => Promise<void> | void;
type ComponentHandler = (ctx: ComponentContext) => Promise<void> | void;
type ModalHandler = (ctx: ModalContext) => Promise<void> | void;
type GatewayHandler<T = Record<string, unknown>> = (envelope: ObeyEnvelope<T>) => Promise<void> | void;

export class ObeyWorker extends EventEmitter {
  public readonly rest: REST;
  private nc?: NatsConnection;
  private readonly printLogs: boolean;
  private slashHandlers = new Map<string, SlashHandler>();
  private autocompleteHandlers = new Map<string, AutocompleteHandler>();
  private componentHandlers: Array<{ match: string | RegExp; handler: ComponentHandler }> = [];
  private modalHandlers: Array<{ match: string | RegExp; handler: ModalHandler }> = [];
  private gatewayHandlers = new Map<string, GatewayHandler[]>();

  constructor(private readonly options: WorkerOptions) {
    super();
    this.printLogs = options.printLogs ?? true;
    this.rest = new REST({ version: "10" }).setToken(options.discordToken);
  }

  private emitLog(
    level: LogLevel,
    message: string,
    meta: Omit<WorkerLogEntry, "level" | "message" | "timestamp"> = {},
  ): void {
    const entry: WorkerLogEntry = {
      level,
      message,
      timestamp: Date.now(),
      ...meta,
    };

    this.emit("logs", entry);

    if (!this.printLogs) return;

    const prefix = `[obey-worker] ${entry.message}`;
    if (level === "error") {
      if (entry.error !== undefined) {
        console.error(prefix, entry.error);
      } else {
        console.error(prefix);
      }
    } else if (level === "warn") {
      console.warn(prefix);
    } else {
      console.log(prefix);
    }
  }

  onSlashCommand(name: string, handler: SlashHandler): this {
    this.slashHandlers.set(name, handler);
    return this;
  }

  onAutocomplete(commandName: string, handler: AutocompleteHandler): this {
    this.autocompleteHandlers.set(commandName, handler);
    return this;
  }

  onComponent(match: string | RegExp, handler: ComponentHandler): this {
    this.componentHandlers.push({ match, handler });
    return this;
  }

  onModal(match: string | RegExp, handler: ModalHandler): this {
    this.modalHandlers.push({ match, handler });
    return this;
  }

  onGatewayEvent<T = Record<string, unknown>>(eventName: string, handler: GatewayHandler<T>): this {
    const list = this.gatewayHandlers.get(eventName) ?? [];
    list.push(handler as GatewayHandler);
    this.gatewayHandlers.set(eventName, list);
    return this;
  }

  async start(): Promise<void> {
    this.nc = await connect({ servers: this.options.natsUrl });
    this.emitLog(
      "info",
      `Connected to NATS (${this.options.natsUrl}) | queue=${this.options.queueGroup}`,
    );

    const shutdown = async () => {
      this.emitLog("info", "Closing NATS connection...");
      await this.stop();
      process.exit(0);
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);

    for (const subject of this.options.subjects) {
      const sub = this.nc.subscribe(subject, { queue: this.options.queueGroup });
      this.emitLog("info", `Subscribed to "${subject}"`);

      (async () => {
        for await (const msg of sub) {
          this.dispatch(msg.data).catch((err) => {
            this.emitLog("error", "Unexpected error dispatching message", { error: err });
          });
        }
      })();
    }
  }

  async stop(): Promise<void> {
    if (this.nc && !this.nc.isClosed()) {
      await this.nc.drain();
    }
  }

  private async dispatch(raw: Uint8Array): Promise<void> {
    let envelope: ObeyEnvelope;
    try {
      envelope = parseEnvelope(raw);
    } catch (err) {
      this.emitLog("error", "Discarded message due to invalid format", { error: err });
      return;
    }

    if (envelope.event.t === "INTERACTION_CREATE") {
      await this.handleInteraction(envelope as ObeyEnvelope<APIInteraction>);
      return;
    }

    const listeners = this.gatewayHandlers.get(envelope.event.t);
    if (!listeners?.length) return;

    for (const handler of listeners) {
      try {
        await handler(envelope);
      } catch (err) {
        this.emitLog(
          "error",
          `Error in event ${envelope.event.t} (id=${envelope.id})`,
          {
            envelopeId: envelope.id,
            eventName: envelope.event.t,
            error: err,
          },
        );
      }
    }
  }

  private async handleInteraction(envelope: ObeyEnvelope<APIInteraction>): Promise<void> {
    const interaction = envelope.event.d;

    if (
      interaction.type === InteractionType.ApplicationCommand &&
      interaction.data.type === ApplicationCommandType.ChatInput
    ) {
      const handler = this.slashHandlers.get(interaction.data.name);
      if (!handler) return;

      const ctx = createSlashContext(
        this.rest,
        envelope as ObeyEnvelope<APIChatInputApplicationCommandInteraction>,
      );

      try {
        await handler(ctx);
      } catch (err) {
        this.emitLog(
          "error",
          `Error in /${ctx.commandName} (id=${envelope.id})`,
          {
            envelopeId: envelope.id,
            commandName: ctx.commandName,
            error: err,
          },
        );
        await ctx
          .reply({
            content: this.options.errorMessage ?? "An error occurred while executing this command.",
            ephemeral: true,
          })
          .catch(() => {});
      }
      return;
    }

    if (interaction.type === InteractionType.ApplicationCommandAutocomplete) {
      const handler = this.autocompleteHandlers.get(interaction.data.name);
      if (!handler) return;

      const ctx = createAutocompleteContext(
        this.rest,
        envelope as ObeyEnvelope<APIApplicationCommandAutocompleteInteraction>,
      );

      try {
        await handler(ctx);
      } catch (err) {
        this.emitLog(
          "error",
          `Error in autocomplete /${ctx.commandName}`,
          {
            envelopeId: envelope.id,
            commandName: ctx.commandName,
            error: err,
          },
        );
      }
      return;
    }

    if (interaction.type === InteractionType.MessageComponent) {
      const customId = interaction.data.custom_id;
      const entry = this.componentHandlers.find((h) =>
        typeof h.match === "string" ? h.match === customId : h.match.test(customId),
      );
      if (!entry) return;

      const ctx = createComponentContext(
        this.rest,
        envelope as ObeyEnvelope<APIMessageComponentInteraction>,
      );

      try {
        await entry.handler(ctx);
      } catch (err) {
        this.emitLog(
          "error",
          `Error in component "${customId}"`,
          {
            envelopeId: envelope.id,
            customId,
            error: err,
          },
        );
      }
      return;
    }

    if (interaction.type === InteractionType.ModalSubmit) {
      const customId = interaction.data.custom_id;
      const entry = this.modalHandlers.find((h) =>
        typeof h.match === "string" ? h.match === customId : h.match.test(customId),
      );
      if (!entry) return;

      const ctx = createModalContext(
        this.rest,
        envelope as ObeyEnvelope<APIModalSubmitInteraction>,
      );

      try {
        await entry.handler(ctx);
      } catch (err) {
        this.emitLog(
          "error",
          `Error in modal "${customId}"`,
          {
            envelopeId: envelope.id,
            customId,
            error: err,
          },
        );
      }
    }
  }
}

export function createWorker(options: WorkerOptions): ObeyWorker {
  return new ObeyWorker(options);
}
