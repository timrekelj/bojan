import { check, section, runChecks, tempDir, G } from './helpers.js';
import { rmSync } from 'node:fs';
import { MessageFlags } from 'discord.js';
import { join } from 'node:path';
import { BotDatabase } from '../src/db.js';
import { filterGames, isBetaTitle } from '../src/freegames/filters.js';
import { buildFreeGameMessage, priceLine } from '../src/freegames/cards.js';
import { ALL_STORES, type FreeGame, type FreeSettings } from '../src/freegames/types.js';
import { parseFreeForm } from '../src/freegames/form.js';

section("free games");
{
  const mk = (key: string, title: string, o: Partial<FreeGame> = {}): FreeGame => ({
    key, title, description: '', store: 'steam', kind: 'game', platform: 'pc', url: `https://x/${key}`, imageUrl: null, worth: null, endsAt: null, ...o,
  });
  const fixtures: FreeGame[] = [
    mk('fs:e1', 'Free Epic Game', { store: 'epic', worth: '$19.99', imageUrl: 'https://img/w.jpg' }),
    mk('fs:1', 'Cool Game', { worth: '$4.99', endsAt: Date.UTC(2026, 10, 30, 23, 59) }),
    mk('fs:3', 'Shiny DLC', { store: 'gog', kind: 'dlc' }),
    mk('fs:4', 'Phone Game', { store: 'other', platform: 'mobile' }),
    mk('fs:6', 'Early Thing', { store: 'itch' }),
  ];
  const byKey = new Map(fixtures.map((g) => [g.key, g]));

  const defaults: FreeSettings = { guildId: G, channelId: null, pingRoleId: null, stores: [...ALL_STORES], includeDlc: false, includeBeta: false, includeMobile: false };
  const keys = (f: FreeSettings): string => filterGames(fixtures, f).map((g) => g.key).sort().join(',');
  check('filter: defaults = PC full games only', keys(defaults) === 'fs:1,fs:6,fs:e1', keys(defaults));
  check('filter: includeDlc', keys({ ...defaults, includeDlc: true }) === 'fs:1,fs:3,fs:6,fs:e1');
  check('filter: mobile', keys({ ...defaults, includeMobile: true }) === 'fs:1,fs:4,fs:6,fs:e1');
  check('filter: store disabled', keys({ ...defaults, stores: ['epic'] }) === 'fs:e1', keys({ ...defaults, stores: ['epic'] }));

  const cool = byKey.get('fs:1')!;
  check('price line', priceLine(cool).startsWith('~~$4.99~~ **FREE** until <t:') && priceLine({ ...cool, worth: null, endsAt: null }) === '**FREE**');
  const card = buildFreeGameMessage(cool, { pingRoleId: '123' });
  const cardJson = JSON.stringify(card.components.map((c) => c.toJSON()));
  check('announcement card: V2 flag, role ping, attribution, link button',
    card.flags === MessageFlags.IsComponentsV2 && cardJson.includes('<@&123>') && cardJson.includes('via FreeStuff') && cardJson.includes('Open on Steam') && JSON.stringify(card.allowedMentions) === '{"parse":[],"roles":["123"]}');
  const plain = buildFreeGameMessage(fixtures[0]!);
  check('announcement card: no ping → no mentions', 'parse' in plain.allowedMentions && plain.allowedMentions.parse.length === 0);


  const fdir = tempDir('bojan-free-');
  const fdb = new BotDatabase(join(fdir, 'free.db'));
  const fs0 = fdb.getFreeSettings(G);
  check('free settings defaults', fs0.channelId === null && fs0.stores.length === ALL_STORES.length && !fs0.includeDlc && !fs0.includeBeta && !fs0.includeMobile);
  fdb.saveFreeSettings({ ...fs0, channelId: 'ch1', pingRoleId: 'r1', stores: ['epic', 'steam'], includeDlc: true, includeBeta: true });
  const fs1 = fdb.getFreeSettings(G);
  check('free settings round-trip', fs1.channelId === 'ch1' && fs1.pingRoleId === 'r1' && fs1.stores.join() === 'epic,steam' && fs1.includeDlc && fs1.includeBeta && !fs1.includeMobile);
  fdb.saveFreeSettings({ ...fs1, channelId: null, pingRoleId: null });
  check('free settings update/clear', fdb.getFreeSettings(G).channelId === null && fdb.getFreeSettings(G).pingRoleId === null);
  check('free_posted: mark + dedupe', fdb.markFreePosted(G, ['fs:e1', 'fs:1']) === 2 && fdb.markFreePosted(G, ['fs:e1', 'fs:3']) === 1 && fdb.isFreePosted(G, 'fs:3') && !fdb.isFreePosted(G, 'fs:9') && !fdb.isFreePosted('other', 'fs:3') && fdb.countFreePosted(G) === 3);
  fdb.close();

  // beta classification
  const betaGames = [
    mk('b:101', 'Scallywags Playtest', { kind: isBetaTitle('Scallywags Playtest') ? 'beta' : 'game' }),
    mk('b:102', 'Zero King (Beta)', { kind: isBetaTitle('Zero King (Beta)') ? 'beta' : 'game' }),
    mk('b:103', 'DungeonLoot: Open Beta Has Arrived!', { kind: isBetaTitle('DungeonLoot: Open Beta Has Arrived!') ? 'beta' : 'game' }),
    mk('b:105', 'Cozy Farm'),
    mk('b:106', 'Betrayal at Club Low', { kind: isBetaTitle('Betrayal at Club Low') ? 'beta' : 'game' }),
    mk('b:107', 'Alphabet Adventure', { kind: isBetaTitle('Alphabet Adventure') ? 'beta' : 'game' }),
  ];
  const bk = new Map(betaGames.map((g) => [g.key, g]));
  check('beta: playtest/beta titles classified beta', ['b:101', 'b:102', 'b:103'].every((k) => bk.get(k)?.kind === 'beta'), betaGames.map((g) => `${g.key}=${g.kind}`).join(' '));
  check('beta: word boundary false positives stay game', bk.get('b:106')?.kind === 'game' && bk.get('b:107')?.kind === 'game' && !isBetaTitle('Betrayal at Club Low') && isBetaTitle('Foo DEMO') && isBetaTitle('Bar Test Key') && isBetaTitle('Baz Closed Beta'));
  const betaKeys = (f: FreeSettings): string => filterGames(betaGames, f).map((g) => g.key).join(',');
  check('beta: excluded by default', betaKeys(defaults) === 'b:105,b:106,b:107', betaKeys(defaults));
  check('beta: includeBeta admits them (platform rules still apply)', betaKeys({ ...defaults, includeBeta: true }).split(',').length === 6 && betaKeys({ ...defaults, includeBeta: true, stores: ['epic'] }) === '');
  check('beta: label on card', JSON.stringify(buildFreeGameMessage(bk.get('b:101')!).components.map((c) => c.toJSON())).includes('Beta / playtest'));

  rmSync(fdir, { recursive: true, force: true });

  // dashboard form parsing
  const chans = new Set(['c1', 'c2']);
  const roles = new Set(['r1']);
  const pf = parseFreeForm({ channel: 'c1', pingRole: 'r1', stores: ['steam', 'bogus', 'epic'], includeDlc: '1' }, G, chans, roles);
  check('form: parses valid input', pf.channelId === 'c1' && pf.pingRoleId === 'r1' && pf.stores.join() === 'epic,steam' && pf.includeDlc && !pf.includeBeta && !pf.includeMobile);
  const pbad = parseFreeForm({ channel: 'nope', pingRole: 'nope', stores: 'gog' }, G, chans, roles);
  check('form: unknown channel/role -> null, single store string ok', pbad.channelId === null && pbad.pingRoleId === null && pbad.stores.join() === 'gog');
  check('form: empty form = disabled, no stores', parseFreeForm({}, G, chans, roles).stores.length === 0 && parseFreeForm({}, G, chans, roles).channelId === null);
}

runChecks("free games");
