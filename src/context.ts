import type { REST } from "@discordjs/rest";
import {
  ApplicationCommandOptionType,
  InteractionResponseType,
  MessageFlags,
  Routes,
  type APIApplicationCommandAutocompleteInteraction,
  type APIApplicationCommandInteractionDataBasicOption,
  type APIApplicationCommandInteractionDataOption,
  type APIChatInputApplicationCommandInteraction,
  type APIInteractionResponseCallbackData,
  type APIMessageComponentInteraction,
  type APIModalSubmitInteraction,
  type APIUser,
  type RESTPostAPIChannelMessageJSONBody,
} from "discord-api-types/v10";
import type {
  AutocompleteContext,
  ComponentContext,
  ModalContext,
  ObeyEnvelope,
  ReplyPayload,
  SlashCommandContext,
} from "./types";

function normalizeCallbackData(payload: ReplyPayload): APIInteractionResponseCallbackData {
  if (typeof payload === "string") {
    return { content: payload };
  }
  const { ephemeral, ...rest } = payload;
  return {
    ...rest,
    ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}),
  };
}

function extractUser(interaction: {
  member?: { user: APIUser };
  user?: APIUser;
}): APIUser {
  const user = interaction.member?.user ?? interaction.user;
  if (!user) {
    throw new Error("The interaction not have information of user");
  }
  return user;
}

function flattenBasicOptions(
  options?: APIApplicationCommandInteractionDataOption[],
): APIApplicationCommandInteractionDataBasicOption[] {
  if (!options) return [];
  const result: APIApplicationCommandInteractionDataBasicOption[] = [];

  for (const opt of options) {
    if (
      opt.type === ApplicationCommandOptionType.Subcommand ||
      opt.type === ApplicationCommandOptionType.SubcommandGroup
    ) {
      result.push(...flattenBasicOptions(opt.options));
    } else {
      result.push(opt);
    }
  }
  return result;
}

export function createSlashContext(
  rest: REST,
  envelope: ObeyEnvelope<APIChatInputApplicationCommandInteraction>,
): SlashCommandContext {
  const interaction = envelope.event.d;
  const options = flattenBasicOptions(interaction.data.options);
  let replied = false;

  const getOption = (name: string) => options.find((o) => o.name === name);

  return {
    envelope,
    interaction,
    commandName: interaction.data.name,
    user: extractUser(interaction),
    guildId: interaction.guild_id,
    channelId: interaction.channel_id,
    internalLatencyMs: Date.now() - envelope.received_at_ms,

    async reply(payload) {
      if (replied) {
        await this.editReply(
          typeof payload === "string"
            ? payload
            : {
                content: payload.content,
                embeds: payload.embeds,
                components: payload.components,
              },
        );
        return;
      }
      replied = true;
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.ChannelMessageWithSource,
          data: normalizeCallbackData(payload),
        },
      });
    },

    async deferReply(opts) {
      if (replied) return;
      replied = true;
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.DeferredChannelMessageWithSource,
          data: opts?.ephemeral ? { flags: MessageFlags.Ephemeral } : undefined,
        },
      });
    },

    async editReply(payload) {
      const body: RESTPostAPIChannelMessageJSONBody =
        typeof payload === "string" ? { content: payload } : payload;
      await rest.patch(Routes.webhookMessage(interaction.application_id, interaction.token), {
        body,
      });
    },

    getOption,
    getString(name) {
      const opt = getOption(name);
      return opt?.type === ApplicationCommandOptionType.String ? opt.value : undefined;
    },
    getInteger(name) {
      const opt = getOption(name);
      return opt?.type === ApplicationCommandOptionType.Integer && typeof opt.value === "number"
        ? opt.value
        : undefined;
    },
    getNumber(name) {
      const opt = getOption(name);
      return opt?.type === ApplicationCommandOptionType.Number && typeof opt.value === "number"
        ? opt.value
        : undefined;
    },

    getBoolean(name) {
      const opt = getOption(name);
      return opt?.type === ApplicationCommandOptionType.Boolean ? opt.value : undefined;
    },
    getSubcommand() {
      const sub = interaction.data.options?.find(
        (o) => o.type === ApplicationCommandOptionType.Subcommand,
      );
      return sub?.name;
    },
  };
}

export function createAutocompleteContext(
  rest: REST,
  envelope: ObeyEnvelope<APIApplicationCommandAutocompleteInteraction>,
): AutocompleteContext {
  const interaction = envelope.event.d;
  const options = flattenBasicOptions(interaction.data.options);
  const focusedOpt = options.find((o) => "focused" in o && o.focused);

  return {
    envelope,
    interaction,
    commandName: interaction.data.name,
    focused:
      focusedOpt && (typeof focusedOpt.value === "string" || typeof focusedOpt.value === "number")
        ? { name: focusedOpt.name, value: focusedOpt.value }
        : undefined,

    async replyChoices(choices) {
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.ApplicationCommandAutocompleteResult,
          data: {
            choices: choices.slice(0, 25),
          },
        },
      });
    },
  };
}

export function createComponentContext(
  rest: REST,
  envelope: ObeyEnvelope<APIMessageComponentInteraction>,
): ComponentContext {
  const interaction = envelope.event.d;
  const values =
    "values" in interaction.data && Array.isArray(interaction.data.values)
      ? interaction.data.values
      : [];

  return {
    envelope,
    interaction,
    customId: interaction.data.custom_id,
    user: extractUser(interaction),
    values,

    async reply(payload) {
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.ChannelMessageWithSource,
          data: normalizeCallbackData(payload),
        },
      });
    },

    async deferReply(opts) {
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.DeferredChannelMessageWithSource,
          data: opts?.ephemeral ? { flags: MessageFlags.Ephemeral } : undefined,
        },
      });
    },

    async update(payload) {
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.UpdateMessage,
          data: normalizeCallbackData(payload),
        },
      });
    },

    async deferUpdate() {
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.DeferredMessageUpdate,
        },
      });
    },
  };
}

export function createModalContext(
  rest: REST,
  envelope: ObeyEnvelope<APIModalSubmitInteraction>,
): ModalContext {
  const interaction = envelope.event.d;
  const fields = new Map<string, string>();

  for (const row of interaction.data.components) {
    if ("components" in row && Array.isArray(row.components)) {
      for (const comp of row.components) {
        if ("custom_id" in comp && "value" in comp && typeof comp.value === "string") {
          fields.set(comp.custom_id, comp.value);
        }
      }
    } else if ("component" in row && row.component && typeof row.component === "object") {
      const inner = row.component as unknown as Record<string, unknown>;
      if (typeof inner.custom_id === "string" && typeof inner.value === "string") {
        fields.set(inner.custom_id, inner.value);
      }
    }

  }

  return {
    envelope,
    interaction,
    customId: interaction.data.custom_id,
    user: extractUser(interaction),
    getField: (id) => fields.get(id),

    async reply(payload) {
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.ChannelMessageWithSource,
          data: normalizeCallbackData(payload),
        },
      });
    },

    async deferReply(opts) {
      await rest.post(Routes.interactionCallback(interaction.id, interaction.token), {
        body: {
          type: InteractionResponseType.DeferredChannelMessageWithSource,
          data: opts?.ephemeral ? { flags: MessageFlags.Ephemeral } : undefined,
        },
      });
    },
  };
}
