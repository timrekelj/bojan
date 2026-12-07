import { check, section, runChecks, tempDir, G } from './helpers.js';
import { rmSync } from 'node:fs';
import { GatewayIntentBits, MessageFlags, Partials } from 'discord.js';
import { join } from 'node:path';
import { BotDatabase } from '../src/db.js';
import { buildColorMessage, rolesToSwap, sortColorRoles } from '../src/colors.js';
import { CLIENT_INTENTS, CLIENT_PARTIALS } from '../src/discord.js';

section("name colours");
{
  const swap = rolesToSwap(['r1', 'x'], ['r1', 'r2', 'r3'], 'r2');
  check('colors: rolesToSwap drops other colour roles and adds the chosen one', swap.remove.join() === 'r1' && swap.add.join() === 'r2');
  const same = rolesToSwap(['r2'], ['r1', 'r2'], 'r2');
  check('colors: rolesToSwap is a no-op when the colour is already worn', same.remove.length === 0 && same.add.length === 0);
  const unrelated = rolesToSwap(['x'], ['r1', 'r2'], 'r1');
  check('colors: rolesToSwap leaves unrelated roles alone', unrelated.remove.length === 0 && unrelated.add.join() === 'r1');
  check('colors: sortColorRoles by position then name',
    sortColorRoles([{ name: 'b', position: 1 }, { name: 'a', position: 3 }, { name: 'a', position: 1 }]).map((r) => `${r.name}${r.position}`).join() === 'a3,a1,b1');
  check('colors: reaction partials are enabled', CLIENT_PARTIALS.includes(Partials.Message) && CLIENT_PARTIALS.includes(Partials.Reaction));
  check('colors: reaction intent is enabled', CLIENT_INTENTS.includes(GatewayIntentBits.GuildMessageReactions));
  const colorMsg = buildColorMessage('r9');
  const colorJson = JSON.stringify(colorMsg.components.map((c) => c.toJSON()));
  check('colors: picker message is a V2 card mentioning the role without pings',
    colorMsg.flags === MessageFlags.IsComponentsV2 && colorJson.includes('<@&r9>') && JSON.stringify(colorMsg.allowedMentions) === '{"parse":[],"repliedUser":false}');

  const cdir = tempDir('bojan-colors-');
  const cdb = new BotDatabase(join(cdir, 'colors.db'));
  check('colors: settings default to no channel and no roles', cdb.getColorSettings(G).channelId === null && cdb.getColorRoles(G).length === 0);
  cdb.saveColorSettings({ guildId: G, channelId: 'ch1' });
  check('colors: selection saved', cdb.saveColorSelection(G, ['r1', 'r2', 'r3']).length === 0 && cdb.getColorRoles(G).length === 3 && cdb.getColorSettings(G).channelId === 'ch1');
  cdb.setColorMessage(G, 'r1', 'm1');
  cdb.setColorMessage(G, 'r2', 'm2');
  check('colors: picker message maps back to its role',
    cdb.colorRoleForMessage(G, 'm1') === 'r1' && cdb.colorRoleForMessage(G, 'm2') === 'r2' && cdb.colorRoleForMessage(G, 'nope') === null);
  const droppedColors = cdb.saveColorSelection(G, ['r1', 'r3']);
  check('colors: unselected role is dropped with its message',
    droppedColors.length === 1 && droppedColors[0]!.roleId === 'r2' && droppedColors[0]!.messageId === 'm2' && cdb.getColorRoles(G).length === 2);
  const clearedColors = cdb.clearColorMessages(G);
  check('colors: a channel change clears stored messages',
    clearedColors.length === 1 && clearedColors[0]!.roleId === 'r1' && cdb.getColorRoles(G).every((r) => r.messageId === null));
  cdb.close();
  rmSync(cdir, { recursive: true, force: true });
}

runChecks("name colours");
