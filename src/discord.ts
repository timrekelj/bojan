import { GatewayIntentBits, Partials } from 'discord.js';

/** Gateway intents the bot connects with (presences and message content are privileged). */
export const CLIENT_INTENTS: GatewayIntentBits[] = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.MessageContent,
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildMessageReactions,
  GatewayIntentBits.GuildPresences, // privileged: needed to see what members are playing/listening to
  GatewayIntentBits.GuildVoiceStates, // voice channel join/leave tracking
];

/**
 * Partials keep events flowing for objects that are not in the cache after a
 * restart: Message = edits/deletes/reactions on old messages, Channel = threads
 * and DMs, Reaction = reactions on uncached messages (name-colour pickers).
 */
export const CLIENT_PARTIALS: Partials[] = [Partials.Message, Partials.Channel, Partials.Reaction];

/** Allowed-mentions for sends that must never ping anyone (`repliedUser` only matters for replies). */
export const NO_MENTIONS = { parse: [] as never[], repliedUser: false };

/** Send options for `message`; when `replyTo` is given it is sent as a reply (without pinging) to that message. */
export function withReply<T extends object>(message: T, replyTo?: string | null): T & { allowedMentions: typeof NO_MENTIONS; reply?: { messageReference: string; failIfNotExists: false } } {
  return replyTo
    ? { ...message, reply: { messageReference: replyTo, failIfNotExists: false as const }, allowedMentions: NO_MENTIONS }
    : { ...message, allowedMentions: NO_MENTIONS };
}
