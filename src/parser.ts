import { InteractionType } from "discord-api-types/v10";
import type { ObeyEnvelope } from "./types";

const decoder = new TextDecoder();

export function parseEnvelope(raw: Uint8Array): ObeyEnvelope {
  const text = decoder.decode(raw);
  const parsed = JSON.parse(text) as Partial<ObeyEnvelope>;

  if (
    typeof parsed.id !== "string" ||
    typeof parsed.shard_id !== "number" ||
    typeof parsed.received_at_ms !== "number" ||
    typeof parsed.event !== "object" ||
    parsed.event === null ||
    typeof parsed.event.t !== "string" ||
    typeof parsed.event.d !== "object" ||
    parsed.event.d === null
  ) {
    throw new Error("Envelope invalided.");
  }

  if (parsed.event.t === "INTERACTION_CREATE") {
    const d = parsed.event.d as Record<string, unknown>;
    if (d.type === undefined || d.type === null) {
      const data = d.data as Record<string, unknown> | undefined;
      if (Array.isArray(data?.components)) {
        d.type = InteractionType.ModalSubmit;
      } else if (typeof data?.custom_id === "string") {
        d.type = InteractionType.MessageComponent;
      } else {
        d.type = InteractionType.ApplicationCommand;
      }
    }
  }

  return parsed as ObeyEnvelope;
}
