import { MessageFlags, PermissionFlagsBits, type ButtonInteraction, type Client } from 'discord.js';
import { config } from '../config.js';
import type { BotDatabase } from '../db.js';
import { canUseBuilderButton, parseBuilderButtonId } from './buttons.js';
import { isAdminLike } from './parse.js';
import type { BuilderRunner } from './runner.js';

/**
 * "Approve & build" button on a plan card: the requester or an admin starts the build, but only from
 * the job's current plan card.
 */
export async function handleBuilderButton(interaction: ButtonInteraction, client: Client, db: BotDatabase, runner: BuilderRunner): Promise<void> {
  const refuse = async (content: string): Promise<void> => {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => undefined);
  };
  if (interaction.guildId !== config.guildId) {
    await refuse('This button cannot be used here.');
    return;
  }
  const parsed = parseBuilderButtonId(interaction.customId);
  const job = parsed ? db.getBuildJob(parsed.jobId) : null;
  if (!job || job.guildId !== config.guildId) {
    await refuse('Request not found.');
    return;
  }
  if (job.planMessageId !== interaction.message.id) {
    await refuse('This plan is no longer current.');
    return;
  }
  const roles = interaction.member?.roles;
  const roleIds = Array.isArray(roles) ? roles : roles ? [...roles.cache.keys()] : [];
  const admin = isAdminLike(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ?? false, roleIds, config.adminRoleId);
  if (!canUseBuilderButton({ userId: interaction.user.id, requesterId: job.requesterId, admin })) {
    await refuse('Only the requester or an admin can start this build.');
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => undefined);
  const reason = await runner.approvePlan(job.id, interaction.user.globalName ?? interaction.user.username);
  await interaction.editReply(reason ?? 'Approved — starting the build.').catch(() => undefined);
}
