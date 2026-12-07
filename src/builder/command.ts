// Admin-only /build command: the only way a feature request starts a plan (and later a build).
import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction, type GuildMember, type Message } from 'discord.js';
import { config } from '../config.js';
import type { BotDatabase } from '../db.js';
import { chatThreadNameFor, formatTranscript, type ChatMessageInfo } from './chat-parse.js';
import { isAdminLike } from './parse.js';
import type { BuilderRunner } from './runner.js';

export const BUILD_REQUEST_MAX = 2000;

export const buildCommand = new SlashCommandBuilder()
  .setName('build')
  .setDescription('(Admin) Plan and build a change to the bot; in a thread the request can refer to the discussion')
  .addStringOption((o) => o.setName('request').setDescription('What to change, e.g. "do what we discussed"').setRequired(true).setMaxLength(BUILD_REQUEST_MAX));

/** Why /build is refused right now (ephemeral text); null when it may go ahead. */
export function buildCommandRefusal(opts: { admin: boolean; enabled: boolean; configured: boolean; limitDenial?: string | null; request?: string }): string | null {
  if (!opts.admin) return 'This command is admin-only.';
  if (!opts.enabled) return 'Building is disabled in the dashboard.';
  if (!opts.configured) return 'Building is not configured (OPENCODE_PASSWORD is not set).';
  if (opts.request !== undefined && opts.request.trim().length === 0) return 'Please describe what to build.';
  if (opts.limitDenial) return opts.limitDenial;
  return null;
}

/** Refusal for a thread that already has a job (`active`) or one being set up. */
export function buildSlotRefusal(active: boolean): string {
  return active ? "There's already a feature request in progress in this thread." : 'A request is already being set up in this thread. Try again in a minute.';
}

/** The public message posted for a /build request (stays under Discord's 2000 character limit). */
export function buildAnnouncement(name: string, request: string): string {
  const head = `**Feature request** from ${name.slice(0, 80)}: `;
  const flat = request.trim();
  const room = 2000 - head.length;
  return head + (flat.length > room ? `${flat.slice(0, room - 1)}…` : flat);
}

function displayNameOf(interaction: ChatInputCommandInteraction): string {
  const member = interaction.member as GuildMember | null;
  return member && 'displayName' in member ? member.displayName : (interaction.user.globalName ?? interaction.user.username);
}

export async function handleBuildCommand(interaction: ChatInputCommandInteraction, db: BotDatabase, runner: BuilderRunner): Promise<void> {
  const refuse = async (content: string): Promise<void> => {
    const payload = { content, flags: MessageFlags.Ephemeral } as const;
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => undefined);
    else await interaction.reply(payload).catch(() => undefined);
  };
  if (interaction.guildId !== config.guildId) {
    await refuse('This command cannot be used here.');
    return;
  }
  const roles = interaction.member?.roles;
  const roleIds = Array.isArray(roles) ? roles : roles ? [...roles.cache.keys()] : [];
  const admin = isAdminLike(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ?? false, roleIds, config.adminRoleId);
  const request = interaction.options.getString('request', true).trim();
  const enabled = db.getBuilderSettings().enabled;
  const configured = runner.configured;
  const refusal = buildCommandRefusal({ admin, enabled, configured, request });
  if (refusal) {
    await refuse(refusal);
    return;
  }

  const channel = interaction.channel;
  if (!channel || !channel.isSendable()) {
    await refuse('I cannot post in this channel.');
    return;
  }
  const inThread = channel.isThread();
  // The job lives in the current thread, or in the one opened below (its id is the starter message id).
  const slotId = inThread ? channel.id : null;
  if (slotId) {
    const slot = runner.reserve(slotId);
    if (!slot.ok) {
      await refuse(buildSlotRefusal(!!slot.active));
      return;
    }
  }
  let reservedId: string | null = slotId;
  try {
    await interaction.deferReply();
    // The limit check can be slow, so it runs after the acknowledgement.
    let limitDenial: string | null = null;
    try {
      limitDenial = await runner.limitDenial();
    } catch (err) {
      console.warn(`[builder] guild=${config.guildId} could not check OpenCode Go limits:`, err instanceof Error ? err.message : err);
    }
    const denied = buildCommandRefusal({ admin, enabled, configured, limitDenial, request });
    if (denied) {
      if (reservedId) runner.release(reservedId);
      reservedId = null;
      await interaction.editReply({ content: denied, allowedMentions: { parse: [] } });
      return;
    }
    const requesterName = displayNameOf(interaction);
    await interaction.editReply({ content: buildAnnouncement(requesterName, request), allowedMentions: { parse: [] } });
    const reply: Message = await interaction.fetchReply();

    let threadId: string;
    let channelId: string;
    let context: string | undefined;
    if (channel.isThread()) {
      threadId = channel.id;
      channelId = channel.parentId ?? channel.id;
      const recent = await channel.messages.fetch({ limit: 50, before: reply.id });
      const entries: ChatMessageInfo[] = [...recent.values()]
        .reverse()
        .map((m) => ({ name: m.member?.displayName ?? m.author.displayName ?? m.author.username, id: m.author.id, text: m.content }))
        .filter((e) => e.text.trim().length > 0);
      context = formatTranscript(entries);
    } else {
      const thread = await reply.startThread({ name: chatThreadNameFor(request) });
      threadId = thread.id;
      channelId = channel.id;
      const slot = runner.reserve(threadId);
      if (!slot.ok) throw new Error('fresh thread already has a job');
      reservedId = threadId;
    }
    // startJob takes over the reserved slot and releases it itself.
    reservedId = null;
    runner.startJob({ threadId, channelId, requesterId: interaction.user.id, requesterName, request, triggerMessageId: reply.id, context });
  } catch (err) {
    if (reservedId) runner.release(reservedId);
    console.error(`[builder] guild=${config.guildId} /build failed:`, err);
    await refuse('Sorry, I could not start that request (I need permission to create threads and send messages here).');
  }
}
