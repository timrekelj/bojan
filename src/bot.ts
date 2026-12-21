import {
  ActivityType,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  MessageFlags,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Message,
  type TextChannel,
} from 'discord.js';
import type { BotDatabase } from './db.js';
import { config } from './config.js';
import { CLIENT_INTENTS, CLIENT_PARTIALS, NO_MENTIONS } from './discord.js';
import { consumeBotDeleted } from './botdeletes.js';
import { activityTypeLabel, countImageAttachments, countSocialLinks, countWords, fmt, fmtDate, fmtDuration, localParts, zonedToUtcMs } from './stats.js';
import { buildActivityMessage, buildLeaderboardMessage } from './cards.js';
import { maybeConvert } from './embeds/converter.js';
import { announceLevelUp, awardMessageXp, awardReactionXp, levelTag, reactionXpTarget, XP_BACKFILL_PER_MESSAGE } from './levels.js';
import { handleBuilderMessage } from './builder/handler.js';
import type { BuilderRunner } from './builder/runner.js';
import { rolesToSwap } from './colors.js';
import { handleChallengeButton, handleChallengeLogSubmit } from './challenges/actions.js';
import { handleBuilderButton } from './builder/actions.js';
import { buildCommand, handleBuildCommand } from './builder/command.js';
import { isAdminLike } from './builder/parse.js';
import { applyLockIn, clampLockMinutes, lockInConfirmation, lockInReason, lockInRefusal, LOCK_IN_DEFAULT_MINUTES, LOCK_MAX_MINUTES, LOCK_MIN_MINUTES } from './lockin.js';

export function createClient(): Client {
  return new Client({
    intents: CLIENT_INTENTS,
    partials: CLIENT_PARTIALS,
  });
}

const commands = [
  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Top message senders (all time)')
    .addIntegerOption((o) => o.setName('limit').setDescription('How many rows (default 10, max 25)').setMinValue(1).setMaxValue(25).setRequired(false)),
  new SlashCommandBuilder()
    .setName('stats')
    .setDescription('All-time stats for a member (defaults to you)')
    .addUserOption((o) => o.setName('user').setDescription('Member to look up').setRequired(false)),
  new SlashCommandBuilder()
    .setName('activity')
    .setDescription('Stats for one recorded activity/game (e.g. League of Legends, opencode)')
    .addStringOption((o) => o.setName('name').setDescription('Activity name (autocomplete from recorded ones)').setRequired(true).setAutocomplete(true))
    .addUserOption((o) => o.setName('user').setDescription('Member to look up (defaults to you)').setRequired(false)),
  new SlashCommandBuilder()
    .setName('backfill')
    .setDescription('(Admin) One-time backfills: record old messages, or grant XP for them')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sc) =>
      sc.setName('messages')
        .setDescription('Record old messages and reactions from channel history into the stats database')
        .addChannelOption((o) => o.setName('channel').setDescription('Only this channel (default: all text channels)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(false))
        .addIntegerOption((o) => o.setName('days').setDescription('Only messages from the last N days (default: all history)').setMinValue(1).setRequired(false)))
    .addSubcommand((sc) => sc.setName('xp').setDescription(`One-time: grant ${XP_BACKFILL_PER_MESSAGE} XP for every recorded message`)),
  new SlashCommandBuilder()
    .setName('lock-in')
    .setDescription('(Admin) Time out a member: no messages, reactions or voice')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption((o) => o.setName('user').setDescription('Member to lock in').setRequired(true))
    .addIntegerOption((o) => o.setName('minutes').setDescription('Duration in minutes (default: the server setting)').setMinValue(LOCK_MIN_MINUTES).setMaxValue(LOCK_MAX_MINUTES).setRequired(false)),
  buildCommand,
];

let backfillRunning = false;

function emojiParts(emoji: { id: string | null; name: string | null; animated?: boolean | null }): { key: string; label: string } {
  return {
    key: emoji.id ?? emoji.name ?? '',
    label: emoji.id ? `<${emoji.animated ? 'a' : ''}:${emoji.name ?? 'emoji'}:${emoji.id}>` : (emoji.name ?? ''),
  };
}

export async function registerCommands(client: Client): Promise<void> {
  const rest = new REST().setToken(config.token);
  await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body: commands.map((c) => c.toJSON()) });
  console.log(`[bot] registered ${commands.length} guild commands`);
}

async function handleCommand(interaction: ChatInputCommandInteraction, db: BotDatabase, client: Client): Promise<void> {
  if (!interaction.guildId) return;
  const guildId = interaction.guildId;
  const settings = db.getSettings(guildId);

  if (interaction.commandName === 'leaderboard') {
    const limit = interaction.options.getInteger('limit') ?? 10;
    await interaction.reply(
      buildLeaderboardMessage({
        limit,
        totalMessages: db.countMessages(guildId),
        totalReactions: db.countReactions(guildId),
        topUsers: db.topUsers(guildId, limit),
        topGiven: db.topReactionsGiven(guildId, limit),
        topReceived: db.topReactionsReceived(guildId, limit),
        xpByUser: db.getUserXpTotals(guildId),
        guildIconUrl: interaction.guild?.iconURL({ size: 128 }) ?? null,
      }),
    );
    return;
  }

  if (interaction.commandName === 'stats') {
    const user = interaction.options.getUser('user') ?? interaction.user;
    const stats = db.userStats(guildId, user.id);
    const total = db.countMessages(guildId);
    const reactions = db.reactionStats(guildId, user.id);
    const emojis = db.topEmojiForUser(guildId, user.id, 5);
    const emojisOnTheirMessages = db.topEmojiReceived(guildId, user.id, 5);
    const nowPlaying = db.currentActivities(guildId, user.id);
    const topActivities = db.topActivities(guildId, user.id, 5);
    const totalActivityMs = db.totalActivityMs(guildId, user.id);
    const voice = db.voiceStats(guildId, user.id);
    const inVoiceNow = db.currentVoiceChannel(guildId, user.id);
    const topVoiceChannels = db.topVoiceChannels(guildId, user.id, 3);
    const lvlTag = levelTag(db.getUserXp(guildId, user.id)?.xp ?? null);

    const embed = new EmbedBuilder()
      .setTitle(`Stats for ${user.username}`)
      .setThumbnail(user.displayAvatarURL({ size: 128 }))
      .addFields(
        { name: 'All-time messages', value: `**${fmt(stats.messages)}**${total > 0 ? ` (${((stats.messages / total) * 100).toFixed(1)}% of server)` : ''}`, inline: true },
        { name: 'Level', value: lvlTag ? `**${lvlTag}**` : 'No XP yet', inline: true },
        { name: 'Reactions given', value: `**${fmt(reactions.given)}**`, inline: true },
        { name: 'Reactions received', value: `**${fmt(reactions.received)}**`, inline: true },
        { name: 'Last message seen', value: fmtDate(stats.lastTs, settings.timezone), inline: true },
        { name: 'Time in voice', value: `**${fmtDuration(voice.totalMs)}**${voice.sessions > 0 ? ` across ${fmt(voice.sessions)} session${voice.sessions === 1 ? '' : 's'}` : ''}`, inline: true },
        ...(inVoiceNow
          ? [{ name: 'In voice now', value: `<#${inVoiceNow.channelId}> — for ${fmtDuration(Date.now() - inVoiceNow.startedAt)}`, inline: true }]
          : []),
        ...(nowPlaying.length > 0
          ? [{
              name: 'Now playing',
              value: nowPlaying
                .map((a) => `${activityTypeLabel(a.type)} **${a.name}** — for ${fmtDuration(Date.now() - a.startedAt)}`)
                .join('\n'),
              inline: false,
            }]
          : []),
        ...(topActivities.length > 0
          ? [{
              name: `Top activities (all time, ${fmtDuration(totalActivityMs)} tracked)`,
              value: topActivities
                .map((a) => `${activityTypeLabel(a.type)} **${a.name}** — **${fmtDuration(a.totalMs)}** across ${fmt(a.sessions)} session${a.sessions === 1 ? '' : 's'}`)
                .join('\n'),
              inline: false,
            }]
          : []),
        ...(topVoiceChannels.length > 0
          ? [{
              name: 'Top voice channels',
              value: topVoiceChannels.map((c) => `<#${c.channelId}> — **${fmtDuration(c.totalMs)}** (${fmt(c.sessions)}×)`).join('\n'),
              inline: false,
            }]
          : []),
        ...(emojis.length > 0
          ? [{ name: 'Most used emoji (given)', value: emojis.map((e) => `${e.emojiLabel} ×${fmt(e.count)}`).join('   '), inline: false }]
          : []),
        ...(emojisOnTheirMessages.length > 0
          ? [{ name: 'Most used emoji on their messages', value: emojisOnTheirMessages.map((e) => `${e.emojiLabel} ×${fmt(e.count)}`).join('   '), inline: false }]
          : []),
      )
      .setColor(0x5865f2)
      .setTimestamp();
    await interaction.reply({ embeds: [embed] });
    return;
  }

  if (interaction.commandName === 'activity') {
    const name = interaction.options.getString('name', true);
    const user = interaction.options.getUser('user') ?? interaction.user;
    const summary = db.activitySummary(guildId, user.id, name);
    if (!summary) {
      await interaction.reply({ content: `No recorded sessions for **${name}**${user.id === interaction.user.id ? '' : ` for ${user.username}`}. Start it while the bot is online and try again.`, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
      return;
    }
    const now = Date.now();
    const tz = settings.timezone;
    const breakdown = db.activityBreakdown(guildId, user.id, name, 5, now);
    const recent = db.recentActivitySessions(guildId, user.id, name, 8, now);
    // Last 7 local days, bucketed by session start day.
    const p = localParts(tz, new Date(now - 6 * 86_400_000));
    const dayStart = zonedToUtcMs(tz, p.y, p.mo, p.d);
    const minutes = db.activityMinutesPerDay(guildId, user.id, name, dayStart, now + 1, tz, now);
    await interaction.reply(
      buildActivityMessage({
        name,
        username: user.username,
        avatarUrl: user.displayAvatarURL({ size: 128 }),
        timeZone: tz,
        xp: db.getUserXp(guildId, user.id)?.xp ?? null,
        summary,
        breakdown,
        recent,
        minutes,
        dayStart,
        now,
      }),
    );
    return;
  }

  if (interaction.commandName === 'lock-in') {
    const roles = interaction.member?.roles;
    const roleIds = Array.isArray(roles) ? roles : roles ? [...roles.cache.keys()] : [];
    const admin = isAdminLike(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ?? false, roleIds, config.adminRoleId);
    const refuse = async (content: string): Promise<void> => {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => undefined);
    };
    const guild = interaction.guild;
    if (!guild) return refuse('This command only works in the server.');
    const targetUser = interaction.options.getUser('user', true);
    const minutes = interaction.options.getInteger('minutes') ?? clampLockMinutes(settings.lockInMinutes, LOCK_IN_DEFAULT_MINUTES);
    const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
    if (!me?.permissions.has(PermissionFlagsBits.ModerateMembers)) return refuse('I need the Moderate Members permission to time out a member.');
    const target = await guild.members.fetch(targetUser.id).catch(() => null);
    if (!target) return refuse('That member is not in this server.');
    const refusal = lockInRefusal({
      admin,
      targetId: target.id,
      selfId: interaction.user.id,
      botUserId: interaction.client.user?.id ?? '',
      targetIsBot: target.user.bot,
      targetIsOwner: guild.ownerId === target.id,
      targetTopRole: target.roles.highest.position,
      botTopRole: me.roles.highest.position,
    });
    if (refusal) return refuse(refusal);
    const reason = lockInReason(interaction.user.username, minutes);
    try {
      await applyLockIn(target, minutes, reason);
    } catch (err) {
      console.error(`[bot] guild=${guildId} lock-in user=${target.id} failed:`, err);
      return refuse('Discord refused the timeout.');
    }
    console.log(`[bot] guild=${guildId} lock-in user=${target.id} minutes=${minutes} by ${interaction.user.id}`);
    await refuse(lockInConfirmation(target.displayName, minutes, Date.now() + minutes * 60_000));
    return;
  }

  if (interaction.commandName === 'backfill') {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({ content: 'This command is admin-only.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (interaction.options.getSubcommand() === 'xp') {
      if (backfillRunning) {
        await interaction.reply({ content: 'A backfill is already running — check the other invocation.', flags: MessageFlags.Ephemeral });
        return;
      }
      const stateKey = `xpbackfill:${guildId}`;
      if (db.getState(stateKey) !== null) {
        await interaction.reply({ content: 'The XP backfill already ran in this server — it only runs once. New messages keep earning XP normally.', flags: MessageFlags.Ephemeral });
        return;
      }
      backfillRunning = true;
      try {
        const res = db.backfillMessageXp(guildId, Date.now());
        if (res.messages === 0) {
          console.log(`[bot] xp backfill skipped: no recorded messages in guild ${guildId}`);
          await interaction.reply({ content: 'No recorded messages yet — run /backfill messages first, then try again.', flags: MessageFlags.Ephemeral });
          return;
        }
        db.setState(stateKey, new Date().toISOString());
        console.log(`[bot] xp backfill: granted ${res.xpGranted} XP to ${res.members} member(s) for ${res.messages} messages in guild ${guildId}`);
        await interaction.reply({
          content: `XP backfill complete: granted **${fmt(res.xpGranted)} XP** to **${res.members}** member${res.members === 1 ? '' : 's'} — ${fmt(res.messages)} recorded message${res.messages === 1 ? '' : 's'} × ${XP_BACKFILL_PER_MESSAGE} XP. New levels show up on /stats right away; this only runs once.`,
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        console.error('[bot] xp backfill failed:', err);
        await interaction.reply({ content: 'XP backfill failed — see bot logs.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
      } finally {
        backfillRunning = false;
      }
      return;
    }
    if (backfillRunning) {
      await interaction.reply({ content: 'A backfill is already running — check the other invocation.', flags: MessageFlags.Ephemeral });
      return;
    }
    backfillRunning = true;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const guild = interaction.guild;
      if (!guild) return;
      const onlyChannel = interaction.options.getChannel('channel');
      const days = interaction.options.getInteger('days');
      const cutoff = days ? Date.now() - days * 86_400_000 : null;

      const channelList: TextChannel[] = onlyChannel
        ? [onlyChannel as TextChannel]
        : [...guild.channels.cache
            .filter((c) => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)
            .values()] as TextChannel[];

      let scanned = 0;
      let recorded = 0;
      let reactionsRecorded = 0;
      const skipped: string[] = [];
      let done = 0;
      for (const channel of channelList) {
        done++;
        try {
          let before: string | undefined;
          for (;;) {
            const batch = await channel.messages.fetch(before ? { limit: 100, before } : { limit: 100 });
            if (batch.size === 0) break;
            scanned += batch.size;
            const rows = [];
            const reactionRows = [];
            for (const m of batch.values()) {
              if (m.author.bot || m.webhookId || !m.author) continue;
              rows.push({ guildId, channelId: channel.id, userId: m.author.id, ts: m.createdTimestamp, messageId: m.id, words: countWords(m.content ?? ''), images: countImageAttachments([...m.attachments.values()]), socialLinks: countSocialLinks(m.content ?? '') });
              // Fetch who reacted to this message (paginated, 100 per request).
              for (const reaction of m.reactions.cache.values()) {
                const total = reaction.count ?? 0;
                if (total === 0) continue;
                try {
                  const { key, label } = emojiParts(reaction.emoji);
                  let after: string | undefined;
                  let collected = 0;
                  for (;;) {
                    const users = await reaction.users.fetch(after ? { limit: 100, after } : { limit: 100 });
                    if (users.size === 0) break;
                    for (const u of users.values()) {
                      if (u.bot) continue;
                      reactionRows.push({ guildId, channelId: channel.id, messageId: m.id, authorId: m.author.id, reactorId: u.id, emojiKey: key, emojiLabel: label, ts: m.createdTimestamp });
                    }
                    collected += users.size;
                    after = users.last()?.id;
                    if (users.size < 100 || collected >= total) break;
                  }
                } catch {
                  // rate-limited or emoji gone — skip this reaction
                }
              }
            }
            recorded += db.recordMessagesBatch(rows);
            reactionsRecorded += db.recordReactionsBatch(reactionRows);
            const oldest = batch.last();
            if (!oldest) break;
            before = oldest.id;
            if (batch.size < 100 || (cutoff !== null && oldest.createdTimestamp < cutoff)) break;
          }
          await interaction
            .editReply({ content: `Backfilling… channel ${done}/${channelList.length} — scanned ${fmt(scanned)} messages, recorded ${fmt(recorded)} new, ${fmt(reactionsRecorded)} reactions` })
            .catch(() => undefined);
        } catch {
          skipped.push(channel.name);
        }
      }
      const total = db.countMessages(guildId);
      const totalReactions = db.countReactions(guildId);
      await interaction.editReply({
        content: [
          `Backfill complete: scanned **${fmt(scanned)}** messages, recorded **${fmt(recorded)}** new (${fmt(total)} total in the database), **${fmt(reactionsRecorded)}** new reactions (${fmt(totalReactions)} total) across ${channelList.length} channel(s).`,
          skipped.length > 0 ? `No access to: ${skipped.map((n) => `[#${n}]`).join(', ')}` : '',
        ].filter(Boolean).join('\n'),
      });
    } catch (err) {
      console.error('[bot] backfill failed:', err);
      await interaction.editReply({ content: 'Backfill failed — see bot logs.' }).catch(() => undefined);
    } finally {
      backfillRunning = false;
    }
    return;
  }
}

/**
 * Award MEE6-style leveling XP for one eligible message and, when the member
 * levelled up, post the announcement in the configured channel. Best-effort:
 * a failed announcement never breaks message tracking.
 */
async function handleMessageXp(message: Message, db: BotDatabase, levelupChannelId: string | null, timeZone: string): Promise<void> {
  const guildId = message.guildId;
  if (!guildId) return;
  const award = awardMessageXp(db, guildId, message.author.id, Date.now(), timeZone);
  if (!award || !award.leveledUp || !levelupChannelId) return;
  await announceLevelUp(message.client, guildId, levelupChannelId, {
    userId: message.author.id,
    username: message.member?.displayName ?? message.author.displayName,
    level: award.newLevel,
    xp: award.xp,
  });
}

/**
 * Award reaction XP to the author of a reacted-to message and, when they
 * levelled up, post the announcement in the configured channel. Best-effort: a
 * failed announcement never breaks reaction tracking.
 */
async function handleReactionXp(client: Client, db: BotDatabase, guildId: string, userId: string, username: string, levelupChannelId: string | null, timeZone: string): Promise<void> {
  const award = awardReactionXp(db, guildId, userId, Date.now(), timeZone);
  if (!award.leveledUp || !levelupChannelId) return;
  await announceLevelUp(client, guildId, levelupChannelId, {
    userId,
    username,
    level: award.newLevel,
    xp: award.xp,
  });
}

/**
 * Assign (or drop) the name-colour role of a picker message. A member keeps at
 * most one colour role. Best-effort: a missing permission or a role above the
 * bot's highest role only logs, it never breaks reaction tracking.
 */
async function applyColorRole(client: Client, db: BotDatabase, guildId: string, userId: string, messageId: string, on: boolean): Promise<void> {
  const roleId = db.colorRoleForMessage(guildId, messageId);
  if (!roleId) return;
  const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
  const me = guild.members.me ?? (await guild.members.fetchMe());
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    console.error(`[colors] missing Manage Roles permission in guild ${guildId}`);
    return;
  }
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return;
  if (!on) {
    if (member.roles.cache.has(roleId)) {
      await member.roles.remove(roleId, 'Name colour removed (reaction removed)');
      console.log(`[colors] ${userId} dropped a name colour in guild ${guildId}`);
    }
    return;
  }
  const role = guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId).catch(() => null));
  if (!role) {
    console.error(`[colors] role ${roleId} no longer exists in guild ${guildId}`);
    return;
  }
  if (role.position >= me.roles.highest.position) {
    console.error(`[colors] role ${role.name} (${roleId}) is not below the bot's highest role in guild ${guildId}`);
    return;
  }
  const { remove, add } = rolesToSwap([...member.roles.cache.keys()], db.getColorRoles(guildId).map((r) => r.roleId), roleId);
  if (remove.length > 0) await member.roles.remove(remove, 'Name colour changed');
  if (add.length > 0) {
    await member.roles.add(add, 'Name colour picked');
    console.log(`[colors] ${userId} -> ${role.name} in guild ${guildId}`);
  }
}

export function registerEvents(client: Client, db: BotDatabase, builder: BuilderRunner): void {
  client.once(Events.ClientReady, async (ready) => {
    console.log(`[bot] logged in as ${ready.user.tag} (${ready.user.id})`);
    await registerCommands(client).catch((err) => console.error('[bot] command registration failed:', err));
    // Seed voice sessions for members already in a voice channel when the bot
    // (re)starts — their real join time is unknown, so it counts from now.
    const now = Date.now();
    for (const guild of ready.guilds.cache.values()) {
      // Close sessions of members who left voice while the bot was offline,
      // ending them at the last heartbeat (or their last_seen_at on first run).
      try {
        const liveMap = new Map<string, string>();
        for (const vs of guild.voiceStates.cache.values()) {
          if (!vs.channelId || vs.member?.user.bot) continue;
          liveMap.set(vs.id, vs.channelId);
        }
        const hb = Number(db.getState(`voice:heartbeat:${guild.id}`));
        const closed = db.closeStaleVoiceSessions(guild.id, liveMap, Number.isFinite(hb) && hb > 0 ? hb : null);
        if (closed > 0) console.log(`[bot] closed ${closed} stale voice sessions in guild ${guild.id}`);
        db.setState(`voice:heartbeat:${guild.id}`, String(Date.now()));
      } catch (err) {
        console.error(`[bot] stale voice session cleanup failed in guild ${guild.id}:`, err);
      }
      for (const vs of guild.voiceStates.cache.values()) {
        if (!vs.channelId || vs.member?.user.bot) continue;
        try {
          db.recordVoiceState(guild.id, vs.id, vs.channelId, now);
        } catch {
          // best-effort seeding
        }
      }
    }
  });

  client.on(Events.MessageCreate, (message: Message) => {
    if (!message.guildId || message.author.bot || message.webhookId) return;
    db.recordMessage(message.guildId, message.channelId, message.author.id, message.createdTimestamp, message.id, countWords(message.content), countImageAttachments([...message.attachments.values()]), countSocialLinks(message.content ?? ''));
    const settings = db.getSettings(message.guildId);
    if (settings.levelingEnabled) {
      void handleMessageXp(message, db, settings.levelupChannelId, settings.timezone).catch((err) => console.error(`[levels] xp handling failed in guild ${message.guildId}:`, err));
    }
    if (settings.embedChannels.length > 0) {
      void maybeConvert(message, db, settings.embedChannels);
    }
    void handleBuilderMessage(message, client, db, builder).catch((err) => console.error('[builder] message handler failed:', err));
  });

  // Edits: only a changed editedTimestamp counts (embed unfurls and suppress-embeds leave it alone).
  // The (guild, message, kind, ts) unique index dedupes repeats, e.g. partial old messages.
  client.on(Events.MessageUpdate, (oldMessage, newMessage) => {
    void (async () => {
      try {
        if (!newMessage.guildId) return;
        let message = newMessage;
        if (message.partial) message = await message.fetch();
        const editedAt = message.editedTimestamp;
        if (!editedAt || editedAt === oldMessage.editedTimestamp) return;
        if (!message.author || message.author.bot || message.webhookId) return;
        db.recordMessageEdit(newMessage.guildId, message.channelId, message.id, message.author.id, 'edit', editedAt);
      } catch (err) {
        console.error('[bot] edit tracking failed:', err);
      }
    })();
  });

  // Deletes: the author is usually uncached, so look them up in our own messages table.
  client.on(Events.MessageDelete, (message) => {
    try {
      if (!message.guildId) return;
      if (consumeBotDeleted(message.id)) return; // the bot removed it (embed conversion)
      const userId = db.messageAuthor(message.guildId, message.id);
      if (!userId) return; // bots, webhooks and untracked messages are never in the table
      db.recordMessageEdit(message.guildId, message.channelId, message.id, userId, 'delete', Date.now());
    } catch (err) {
      console.error('[bot] delete tracking failed:', err);
    }
  });

  client.on(Events.MessageReactionAdd, (reaction, user) => {
    void (async () => {
      try {
        if (user.bot) return;
        const message = reaction.message;
        // Ids are present even when the message is a partial (not cached after a restart),
        // so name-colour pickers work without fetching the message.
        const guildId = message.guildId;
        if (!guildId) return;
        void applyColorRole(client, db, guildId, user.id, message.id, true)
          .catch((err) => console.error(`[colors] reaction add failed in guild ${guildId}:`, err));
        // Stats and XP need the author: fetch partial messages, and skip them if that fails.
        const full = message.partial ? await message.fetch().catch(() => null) : message;
        if (!full) return;
        // A bot or webhook message has no member author to reward.
        if (full.author?.bot || full.webhookId) return;
        const { key, label } = emojiParts(reaction.emoji);
        const isNew = db.recordReaction({
          guildId,
          channelId: full.channelId,
          messageId: full.id,
          authorId: full.author.id,
          reactorId: user.id,
          emojiKey: key,
          emojiLabel: label,
          ts: Date.now(),
        });
        // Reaction XP goes to the message author; a self-reaction earns nothing. Only the first add
        // of an emoji by a member counts, so removing and re-adding a reaction can't farm XP.
        const settings = db.getSettings(guildId);
        const target = reactionXpTarget(full.author?.id, user.id);
        if (isNew && settings.levelingEnabled && target) {
          void handleReactionXp(client, db, guildId, target, full.member?.displayName ?? full.author.displayName, settings.levelupChannelId, settings.timezone)
            .catch((err) => console.error(`[levels] reaction xp failed in guild ${guildId}:`, err));
        }
      } catch {
        // reaction tracking is best-effort (partials, deleted messages, ...)
      }
    })();
  });

  client.on(Events.MessageReactionRemove, (reaction, user) => {
    void (async () => {
      try {
        if (user.bot) return;
        const message = reaction.message;
        if (!message.guildId) return;
        // No fetch: removing a reaction on an old picker must still drop the role.
        await applyColorRole(client, db, message.guildId, user.id, message.id, false);
      } catch (err) {
        console.error('[colors] reaction remove failed:', err);
      }
    })();
  });

  client.on(Events.PresenceUpdate, (oldPresence, newPresence) => {
    try {
      const guildId = newPresence.guild?.id;
      const userId = newPresence.userId;
      if (!guildId || !userId) return;
      if (newPresence.user?.bot || newPresence.member?.user.bot) return;
      db.recordPresence(
        guildId,
        userId,
        newPresence.activities.map((a) => ({
          // Custom statuses arrive as name "Custom Status" with the text in
          // `state` — track the text itself so statuses group by content.
          name: a.type === ActivityType.Custom && a.state ? a.state : a.name,
          type: a.type,
          details: a.details ?? null,
          state: a.state ?? null,
          applicationId: a.applicationId ?? null,
          startedAt: a.timestamps?.start?.getTime() ?? null,
        })),
        Date.now(),
      );
    } catch {
      // presence tracking is best-effort (uncached members, partials, ...)
    }
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    try {
      if (oldState.channelId === newState.channelId) return; // mute/deaf/move within same channel
      if (newState.member?.user.bot) return;
      db.recordVoiceState(newState.guild.id, newState.id, newState.channelId, Date.now());
    } catch {
      // voice tracking is best-effort
    }
  });

  client.on(Events.InteractionCreate, (interaction) => {
    if (interaction.isAutocomplete()) {
      if (interaction.commandName === 'activity' && interaction.guildId) {
        const prefix = String(interaction.options.getFocused());
        const names = db.activityNames(interaction.guildId, prefix, 25);
        void interaction
          .respond(names.map((n) => ({ name: n.length > 100 ? `${n.slice(0, 97)}…` : n, value: n })))
          .catch(() => undefined);
      }
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('challenge:')) {
      void handleChallengeButton(interaction, client, db).catch((err) => console.error('[challenges] button error:', err));
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('builder:')) {
      void handleBuilderButton(interaction, client, db, builder).catch((err) => console.error('[builder] button error:', err));
      return;
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith('challenge:log:')) {
      void handleChallengeLogSubmit(interaction, client, db).catch((err) => console.error('[challenges] modal error:', err));
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === 'build') {
      void handleBuildCommand(interaction, db, builder).catch((err) => console.error('[builder] /build error:', err));
      return;
    }
    void handleCommand(interaction, db, client).catch((err) => {
      console.error('[bot] command error:', err);
      const reply = { content: 'Something went wrong running that command.', flags: MessageFlags.Ephemeral } as const;
      if (interaction.replied || interaction.deferred) void interaction.followUp(reply).catch(() => undefined);
      else void interaction.reply(reply).catch(() => undefined);
    });
  });
}
