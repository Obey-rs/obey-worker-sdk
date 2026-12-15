import type {
  APIApplicationCommandAutocompleteInteraction,
  APIApplicationCommandInteractionDataBasicOption,
  APIChatInputApplicationCommandInteraction,
  APIInteraction,
  APIInteractionResponseCallbackData,
  APIMessageComponentInteraction,
  APIModalSubmitInteraction,
  APIUser,
  RESTPostAPIChannelMessageJSONBody,
} from "discord-api-types/v10";

export interface ObeyEnvelope<T = Record<string, unknown>> {
  id: string;
  shard_id: number;
  received_at_ms: number;
  event: {
    t: string;
    d: T;
  };
}

export interface WorkerOptions {
  natsUrl: string;
  discordToken: string;
  queueGroup: string;
  subjects: string[];
  errorMessage?: string;
  printLogs?: boolean;
}

export type ReplyPayload =
  | string
  | (Omit<APIInteractionResponseCallbackData, "flags"> & {
      ephemeral?: boolean;
    });

export interface SlashCommandContext {
  envelope: ObeyEnvelope<APIChatInputApplicationCommandInteraction>;
  interaction: APIChatInputApplicationCommandInteraction;
  commandName: string;
  user: APIUser;
  guildId?: string;
  channelId?: string;
  internalLatencyMs: number;
  reply(payload: ReplyPayload): Promise<void>;
  deferReply(options?: { ephemeral?: boolean }): Promise<void>;
  editReply(payload: Omit<RESTPostAPIChannelMessageJSONBody, "flags"> | string): Promise<void>;
  getOption(name: string): APIApplicationCommandInteractionDataBasicOption | undefined;
  getString(name: string): string | undefined;
  getInteger(name: string): number | undefined;
  getNumber(name: string): number | undefined;
  getBoolean(name: string): boolean | undefined;
  getSubcommand(): string | undefined;
}

export interface AutocompleteContext {
  envelope: ObeyEnvelope<APIApplicationCommandAutocompleteInteraction>;
  interaction: APIApplicationCommandAutocompleteInteraction;
  commandName: string;
  focused?: {
    name: string;
    value: string | number;
  };
  replyChoices(choices: Array<{ name: string; value: string | number }>): Promise<void>;
}

export interface ComponentContext {
  envelope: ObeyEnvelope<APIMessageComponentInteraction>;
  interaction: APIMessageComponentInteraction;
  customId: string;
  user: APIUser;
  values: string[];
  reply(payload: ReplyPayload): Promise<void>;
  deferReply(options?: { ephemeral?: boolean }): Promise<void>;
  update(payload: ReplyPayload): Promise<void>;
  deferUpdate(): Promise<void>;
}

export interface ModalContext {
  envelope: ObeyEnvelope<APIModalSubmitInteraction>;
  interaction: APIModalSubmitInteraction;
  customId: string;
  user: APIUser;
  getField(customId: string): string | undefined;
  reply(payload: ReplyPayload): Promise<void>;
  deferReply(options?: { ephemeral?: boolean }): Promise<void>;
}

export type RawInteraction = APIInteraction;

export type LogLevel = "info" | "warn" | "error";

export interface WorkerLogEntry {
  level: LogLevel;
  message: string;
  timestamp: number;
  envelopeId?: string;
  commandName?: string;
  eventName?: string;
  customId?: string;
  error?: unknown;
}
