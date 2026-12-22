import { check, section, runChecks, tempDir, G } from './helpers.js';
import { MessageFlags } from 'discord.js';
import { humansPerChannel } from '../src/scheduler.js';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { BotDatabase } from '../src/db.js';
import { awardMessageXp, awardReactionXp, awardChallengeXp, awardVoiceXp, buildLevelUpMessage, CHALLENGE_WINNER_XP, convertLegacyXp, levelFromXp, levelProgress, levelTag, MESSAGE_XP_COOLDOWN_MS, reactionXpTarget, STEAM_LEVEL_OUTLINES, STEAM_LEVEL_SHAPES, steamLevelColors, steamLevelOutline, steamLevelShape, levelUpText, REACTION_XP, rollXp, totalXpForLevel, voiceXpBlocks, voiceXpEligible, voiceXpForBlocks, voiceXpPerBlock, VOICE_XP_BLOCK_MS, weekendXpMultiplier, xpForLevel } from '../src/levels.js';
import { levelBadge } from '../src/web/views.js';

const now = Date.now();
const db = new BotDatabase(join(tempDir('bojan-levels-'), 'test.db'));

section("leveling");
check(
  'level thresholds',
  totalXpForLevel(0) === 0 && totalXpForLevel(1) === 100 && totalXpForLevel(9) === 900 &&
    totalXpForLevel(10) === 1000 && totalXpForLevel(11) === 1200 && totalXpForLevel(19) === 2800 &&
    totalXpForLevel(20) === 3000 && totalXpForLevel(69) === 27300 && totalXpForLevel(100) === 55000,
  `${totalXpForLevel(9)} ${totalXpForLevel(10)} ${totalXpForLevel(11)} ${totalXpForLevel(19)} ${totalXpForLevel(20)}`,
);
check(
  'per-level cost flat in a tier and +100 each tier',
  xpForLevel(0) === 100 && xpForLevel(9) === 100 && xpForLevel(10) === 200 && xpForLevel(19) === 200 &&
    xpForLevel(20) === 300 && xpForLevel(69) === 700 &&
    totalXpForLevel(10) - totalXpForLevel(9) === 100 &&
    totalXpForLevel(11) - totalXpForLevel(10) === 200 &&
    totalXpForLevel(20) - totalXpForLevel(19) === 200 &&
    totalXpForLevel(21) - totalXpForLevel(20) === 300,
  `${xpForLevel(0)} ${xpForLevel(10)} ${xpForLevel(20)}`,
);
check(
  'level from xp',
  levelFromXp(0) === 0 && levelFromXp(99) === 0 && levelFromXp(100) === 1 && levelFromXp(999) === 9 &&
    levelFromXp(1000) === 10 && levelFromXp(1199) === 10 && levelFromXp(1200) === 11 &&
    levelFromXp(1899) === 14 && levelFromXp(1900) === 14 && levelFromXp(2000) === 15 &&
    levelFromXp(3000) === 20 && levelFromXp(3300) === 21,
  `${levelFromXp(999)} ${levelFromXp(1000)} ${levelFromXp(1999)} ${levelFromXp(2000)}`,
);
let levelRoundTrip = true;
for (const xp of [0, 5, 99, 100, 101, 999, 1000, 1001, 1899, 1900, 2000, 3000, 12345, 1_000_000, 10_000_000]) {
  const l = levelFromXp(xp);
  if (totalXpForLevel(l) > xp || totalXpForLevel(l + 1) <= xp) levelRoundTrip = false;
}
check('level/xp round trip', levelRoundTrip);
let levelCostsNonDecreasing = true;
let tierStepOk = true;
for (let l = 0; l < 50; l++) {
  const cost = totalXpForLevel(l + 1) - totalXpForLevel(l);
  if (cost !== xpForLevel(l)) levelCostsNonDecreasing = false;
  if (l > 0 && cost < totalXpForLevel(l) - totalXpForLevel(l - 1)) tierStepOk = false;
}
check('each level costs xpForLevel(l) and never drops', levelCostsNonDecreasing && tierStepOk);
check('xp roll bounds', rollXp(() => 0) === 5 && rollXp(() => 0.999999) === 10);
const prog = levelProgress(650);
check('level progress', prog.level === 6 && prog.intoLevel === 50 && prog.needed === 50 && prog.nextLevelXp === 700, JSON.stringify(prog));
check(
  'level tag',
  levelTag(null) === null &&
    levelTag(0) === 'lvl 0 · 0/100' &&
    levelTag(100) === 'lvl 1 · 0/100' &&
    levelTag(600) === 'lvl 6 · 0/100' && // exactly at a level boundary: progress restarts from 0
    levelTag(650) === 'lvl 6 · 50/100' &&
    levelTag(1000) === 'lvl 10 · 0/200' &&
    levelTag(27350) === 'lvl 69 · 50/700',
  `${levelTag(650)} ${levelTag(27350)}`,
);
check(
  'convertLegacyXp preserves level and scales progress',
  convertLegacyXp(0) === 0 && convertLegacyXp(-5) === 0 &&
    convertLegacyXp(99) === 99 && levelFromXp(convertLegacyXp(99)) === 0 &&
    convertLegacyXp(100) === 100 && levelFromXp(convertLegacyXp(100)) === 1 &&
    convertLegacyXp(300) === 200 && levelFromXp(convertLegacyXp(300)) === 2 &&
    convertLegacyXp(242_000) === 27_350 && levelFromXp(27_350) === 69 &&
    levelFromXp(convertLegacyXp(1_000_000)) === 140,
  `${convertLegacyXp(99)} ${convertLegacyXp(100)} ${convertLegacyXp(300)} ${convertLegacyXp(242_000)}`,
);
{
  const mpath = join(tempDir('bojan-xp-migrate-'), 'm.db');
  const raw = new DatabaseSync(mpath);
  raw.exec(`CREATE TABLE user_xp (
    guild_id TEXT NOT NULL, user_id TEXT NOT NULL, xp INTEGER NOT NULL DEFAULT 0,
    last_xp_at INTEGER NOT NULL DEFAULT 0, last_message_xp_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id));
    CREATE TABLE bot_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  const ins = raw.prepare('INSERT INTO user_xp (guild_id, user_id, xp, last_xp_at) VALUES (?, ?, ?, 0)');
  const legacy: [string, number, number][] = [
    ['zero', 0, 0], ['low', 99, 0], ['one', 100, 1], ['two', 300, 2], ['veteran', 242_000, 69],
  ];
  for (const [uid, xp] of legacy) ins.run(G, uid, xp);
  raw.close();
  const migrated = new BotDatabase(mpath);
  const preserved = legacy.every(([uid, , oldLevel]) => {
    const row = migrated.getUserXp(G, uid);
    return row !== null && levelFromXp(row.xp) === oldLevel;
  });
  check(
    'startup migration converts old XP rows and preserves levels',
    preserved && migrated.getUserXp(G, 'veteran')?.xp === 27_350 && migrated.getState('migrated:xp-tiers') === '1',
    JSON.stringify(legacy.map(([uid]) => migrated.getUserXp(G, uid))),
  );
  migrated.close();
  const reopened = new BotDatabase(mpath);
  check(
    'xp tier migration runs only once',
    reopened.getUserXp(G, 'veteran')?.xp === 27_350 && reopened.getUserXp(G, 'low')?.xp === 99,
    JSON.stringify(reopened.getUserXp(G, 'veteran')),
  );
  reopened.close();
}
check(
  'steam level badge colours cycle every 10 levels in each 100 band',
  steamLevelColors(0).from === steamLevelColors(9).from &&
    steamLevelColors(10).from !== steamLevelColors(9).from &&
    steamLevelColors(69).from === '#7d5fb8' &&
    steamLevelColors(69).to === '#4f3a86' &&
    steamLevelColors(100).from === steamLevelColors(0).from &&
    steamLevelColors(190).from === steamLevelColors(90).from &&
    steamLevelColors(90).from === '#a89536' &&
    steamLevelColors(500).from === steamLevelColors(0).from &&
    steamLevelColors(-5).from === steamLevelColors(0).from,
  JSON.stringify(steamLevelColors(69)),
);
check(
  'steam level badge shape changes every 100 levels',
  steamLevelShape(0) === 'circle' &&
    steamLevelShape(99) === 'circle' &&
    steamLevelShape(100) === 'hex' &&
    steamLevelShape(199) === 'hex' &&
    steamLevelShape(200) === 'squircle' &&
    steamLevelShape(800) === 'bevel' &&
    steamLevelShape(5000) === 'bevel' &&
    steamLevelShape(-5) === 'circle',
  `${steamLevelShape(0)} ${steamLevelShape(100)} ${steamLevelShape(200)} ${steamLevelShape(5000)}`,
);
check(
  'steam level badge outlines cover every shape',
  STEAM_LEVEL_SHAPES.every((s) => !!STEAM_LEVEL_OUTLINES[s]) &&
    steamLevelOutline(0).tag === 'circle' &&
    steamLevelOutline(200).tag === 'rect' &&
    steamLevelOutline(100).tag === 'polygon' &&
    steamLevelOutline(-5).tag === 'circle',
  JSON.stringify(steamLevelOutline(100)),
);
const badgeMarkup = levelBadge(69);
check(
  'level badge is a hollow SVG outline',
  badgeMarkup.startsWith('<svg class="levelbadge" viewBox="0 0 52 52"') &&
    badgeMarkup.includes('fill="none"') &&
    badgeMarkup.includes('stroke="currentColor"') &&
    badgeMarkup.includes('stroke-width="3"') &&
    !badgeMarkup.includes('linear-gradient') &&
    !badgeMarkup.includes('radial-gradient'),
  badgeMarkup,
);
check(
  'level badge centers the level number in the circle',
  /<text x="26" y="26"[^>]*text-anchor="middle"/.test(badgeMarkup) && badgeMarkup.includes('dominant-baseline="central"'),
  badgeMarkup,
);
check(
  'level badge shrinks the font for long level numbers',
  levelBadge(1050).includes('data-len="4"') &&
    levelBadge(1050).includes('font-size="12"') &&
    /<text x="26" y="26"[^>]*text-anchor="middle"/.test(levelBadge(1050)) &&
    levelBadge(1050).includes('dominant-baseline="central"'),
  levelBadge(1050),
);
const x1 = awardMessageXp(db, G, 'gamer', now);
check('first message earns 5-10 xp', x1 !== null && x1.xpGained >= 5 && x1.xpGained <= 10 && x1.xp === x1.xpGained && x1.newLevel === 0 && !x1.leveledUp, JSON.stringify(x1));
check('no xp row for a stranger', db.getUserXp(G, 'stranger') === null);
const xEarly = awardMessageXp(db, G, 'gamer', now + MESSAGE_XP_COOLDOWN_MS - 1);
check('message xp returns null inside the 60s cooldown', xEarly === null, JSON.stringify(xEarly));
const x2 = awardMessageXp(db, G, 'gamer', now + MESSAGE_XP_COOLDOWN_MS);
check('back-to-back messages earn xp again at exactly 60s', x2 !== null && x2.xpGained >= 5 && x2.xpGained <= 10 && x2.xp === x1!.xp + x2.xpGained && !x2.leveledUp, JSON.stringify({ x1, x2 }));
const x3 = awardMessageXp(db, G, 'gamer', now + 2 * MESSAGE_XP_COOLDOWN_MS);
check('xp accrues across messages', x3 !== null && x3.xp === x2!.xp + x3.xpGained && !x3.leveledUp, JSON.stringify({ x2, x3 }));
// 95 xp is exactly one roll (5-10) short of level 1 (100 xp)
db.addUserXp(G, 'speedrunner', 95, now);
const up = awardMessageXp(db, G, 'speedrunner', now + 7_000);
check('level-up detected at the crossing', up !== null && up.leveledUp && up.newLevel === 1 && up.xp >= 100 && up.xp <= 105, JSON.stringify(up));
const up2 = awardMessageXp(db, G, 'speedrunner', now + 67_000);
check('no level-up without a crossing', up2 !== null && !up2.leveledUp && up2.newLevel === 1, JSON.stringify(up2));
// message cooldown is per member: one user on cooldown does not block another
const otherUser = awardMessageXp(db, G, 'otherMsgUser', now + 7_000);
check('message cooldown is isolated per member', otherUser !== null && otherUser.xpGained >= 5, JSON.stringify(otherUser));
// reactions and voice awards do not consume or reset the message cooldown
const cdFirst = awardMessageXp(db, G, 'cooldownMixed', now);
awardReactionXp(db, G, 'cooldownMixed', now + 20_000);
db.recordVoiceState(G, 'cooldownMixed', 'vcCd', now - VOICE_XP_BLOCK_MS);
const cdVoiceRow = db.openVoiceSessions(G).find((r) => r.userId === 'cooldownMixed');
const cdVoice = cdVoiceRow ? awardVoiceXp(db, G, 'cooldownMixed', cdVoiceRow, now + 30_000) : null;
const cdMid = awardMessageXp(db, G, 'cooldownMixed', now + 40_000);
check(
  'reaction and voice xp between messages do not reset the message cooldown',
  cdFirst !== null && cdVoice !== null && cdVoice.xpGained === 10 && cdMid === null,
  JSON.stringify({ cdFirst, cdVoice, cdMid }),
);
const cdAfter = awardMessageXp(db, G, 'cooldownMixed', now + 60_000);
check('message xp resumes 60s after the last message award', cdAfter !== null && cdAfter.xp === (cdFirst?.xp ?? 0) + 10 + 10 + cdAfter.xpGained, JSON.stringify({ cdFirst, cdAfter }));
// backfill grants XP without consuming the message cooldown
const BF_G = `${G}-backfill`;
db.recordMessage(BF_G, 'c1', 'bfUser', now, 'bfm1');
db.backfillMessageXp(BF_G, now);
check('backfill does not set the message cooldown', db.getUserXp(BF_G, 'bfUser')?.lastMessageXpAt === 0, JSON.stringify(db.getUserXp(BF_G, 'bfUser')));
const bfMsg = awardMessageXp(db, BF_G, 'bfUser', now);
check('backfilled member can still earn message xp right away', bfMsg !== null && bfMsg.xpGained >= 5, JSON.stringify(bfMsg));
const xpTotals = db.getUserXpTotals(G);
check(
  'xp totals map matches per-user rows',
  xpTotals.gamer === db.getUserXp(G, 'gamer')?.xp && xpTotals.speedrunner === db.getUserXp(G, 'speedrunner')?.xp && xpTotals.cooldownMixed === db.getUserXp(G, 'cooldownMixed')?.xp && xpTotals.stranger === undefined && Object.keys(xpTotals).length === 4,
  JSON.stringify(xpTotals),
);
db.saveSettings({ ...db.getSettings(G), levelingEnabled: false, levelupChannelId: 'chan-lvl' });
const s4 = db.getSettings(G);
check('leveling settings roundtrip', s4.levelingEnabled === false && s4.levelupChannelId === 'chan-lvl');
const lvlData = { userId: 'u1', username: 'gamer', level: 6, xp: 650, nextLevelXp: 700 };
const lvlMsg = buildLevelUpMessage(lvlData);
const lvlJson = JSON.stringify(lvlMsg.components.map((c) => c.toJSON()));
check(
  'level-up message is V2 with no pings',
  (lvlMsg.flags & MessageFlags.IsComponentsV2) !== 0 && lvlMsg.components.length === 1 && lvlMsg.allowedMentions.parse.length === 0 && lvlJson.includes('<@u1>') && lvlJson.includes('level 6') && !('embeds' in lvlMsg),
);
check('level-up text fits the text budget', levelUpText(lvlData).length < 4000);
const lvlText = levelUpText(lvlData);
check('level-up text shows XP still needed, not total XP', lvlText.includes('50 XP to level 7') && !lvlText.includes('XP total'), lvlText);
section("reaction XP (a message's author earns 10 XP per reaction)");
check('reaction xp is 10', REACTION_XP === 10);
check(
  'reaction xp goes to the message author, not the reactor',
  reactionXpTarget('author', 'reactor') === 'author',
);
check(
  'self-reactions and unknown authors earn nothing',
  reactionXpTarget('same', 'same') === null && reactionXpTarget(undefined, 'reactor') === null && reactionXpTarget(null, 'reactor') === null && reactionXpTarget('', 'reactor') === null,
);
db.addUserXp(G, 'reactorX', 40, now);
const rAuthor = awardReactionXp(db, G, 'authorX', now + 9_000);
check(
  'reacted-to message author earns the xp and the reactor stays untouched',
  rAuthor.xpGained === 10 && rAuthor.xp === 10 && db.getUserXp(G, 'reactorX')?.xp === 40,
  JSON.stringify({ rAuthor, reactorXp: db.getUserXp(G, 'reactorX')?.xp }),
);
const rWin = awardReactionXp(db, G, 'reactor', now + 1_000);
check('first react awards 10 xp', rWin.xpGained === 10 && rWin.xp === 10 && rWin.newLevel === 0 && !rWin.leveledUp, JSON.stringify(rWin));
const rWin2 = awardReactionXp(db, G, 'reactor', now + 2_000);
check('a second react right after earns xp again', rWin2.xp === 20 && rWin2.xpGained === 10 && !rWin2.leveledUp, JSON.stringify(rWin2));
db.addUserXp(G, 'reactorLucky', 99, now);
const rUp = awardReactionXp(db, G, 'reactorLucky', now + 3_000);
check('react level-up detected at the crossing', rUp.leveledUp && rUp.newLevel === 1 && rUp.xp === 109 && rUp.xpGained === 10, JSON.stringify(rUp));
db.addUserXp(G, 'reactorGrind', totalXpForLevel(49), now);
const rHigh = awardReactionXp(db, G, 'reactorGrind', now + 4_000);
check('level 49 member earns 10 xp per react', rHigh.xpGained === 10 && rHigh.xp === totalXpForLevel(49) + 10 && rHigh.newLevel === 49 && !rHigh.leveledUp, JSON.stringify(rHigh));
const rMixed = awardReactionXp(db, G, 'mixed', now + 5_000);
const mMixed = awardMessageXp(db, G, 'mixed', now + 5_001);
check(
  'a react no longer blocks message xp',
  rMixed.xpGained === 10 && mMixed !== null && mMixed.xpGained >= 5 && mMixed.xp === rMixed.xp + mMixed.xpGained,
  JSON.stringify({ rMixed, mMixed }),
);
section("weekend double XP (Sat/Sun in the guild time zone)");
// Fixed instants: 2026-12-05 Sat, 2026-12-06 Sun, 2026-12-07 Mon (UTC).
const SAT_TS = Date.parse('2026-12-05T12:00:00Z');
const SUN_TS = Date.parse('2026-12-06T12:00:00Z');
const MON_TS = Date.parse('2026-12-07T12:00:00Z');
check(
  'weekend multiplier is 2 on Sat/Sun and 1 on Mon',
  weekendXpMultiplier('UTC', SAT_TS) === 2 && weekendXpMultiplier('UTC', SUN_TS) === 2 && weekendXpMultiplier('UTC', MON_TS) === 1,
);
check('doubled xp roll spans 10-20', rollXp(() => 0, 2) === 10 && rollXp(() => 0.999, 2) === 20);
const wSat = awardMessageXp(db, G, 'weekendMsg', SAT_TS, 'UTC');
check('weekend message earns 10-20 xp', wSat !== null && wSat.xpGained >= 10 && wSat.xpGained <= 20, JSON.stringify(wSat));
const wSat2 = awardMessageXp(db, G, 'weekendMsg', SAT_TS + 60_000, 'UTC');
check('back-to-back weekend messages both earn xp after 60s', wSat2 !== null && wSat2.xpGained >= 10 && wSat2.xpGained <= 20 && wSat2.xp === (wSat?.xp ?? 0) + wSat2.xpGained, JSON.stringify({ wSat, wSat2 }));
const wMon = awardMessageXp(db, G, 'weekdayMsg', MON_TS, 'UTC');
check('weekday message still earns 5-10 xp', wMon !== null && wMon.xpGained >= 5 && wMon.xpGained <= 10, JSON.stringify(wMon));
db.addUserXp(G, 'weekendReact', 3, SAT_TS);
const wReact = awardReactionXp(db, G, 'weekendReact', SAT_TS, 'UTC');
check('weekend reaction xp is doubled', wReact.xpGained === 20 && wReact.xp === 23, JSON.stringify(wReact));
const wReact2 = awardReactionXp(db, G, 'weekendReact', SAT_TS + 1_000, 'UTC');
check('every weekend reaction earns doubled xp', wReact2.xpGained === 20 && wReact2.xp === 43, JSON.stringify(wReact2));
db.addUserXp(G, 'weekendReact3', totalXpForLevel(3), SAT_TS);
const wReact3 = awardReactionXp(db, G, 'weekendReact3', SUN_TS, 'UTC');
check('weekend reaction earns 20 xp regardless of level', wReact3.xpGained === 20, JSON.stringify(wReact3));


section("voice XP (progressive: 10 xp per 10 min, +5 xp each extra 30 min after the first hour)");
check('voice xp blocks: partial blocks are dropped', voiceXpBlocks(0) === 0 && voiceXpBlocks(599_999) === 0 && voiceXpBlocks(VOICE_XP_BLOCK_MS) === 1 && voiceXpBlocks(1_800_000) === 3);
check(
  'voice xp per block tiers: 10 for blocks 1-6, then +5 every 3 blocks',
  voiceXpPerBlock(0) === 0 &&
    voiceXpPerBlock(1) === 10 &&
    voiceXpPerBlock(6) === 10 &&
    voiceXpPerBlock(7) === 15 &&
    voiceXpPerBlock(9) === 15 &&
    voiceXpPerBlock(10) === 20 &&
    voiceXpPerBlock(12) === 20 &&
    voiceXpPerBlock(13) === 25 &&
    voiceXpPerBlock(15) === 25,
  [0, 1, 6, 7, 9, 10, 12, 13, 15].map(voiceXpPerBlock).join(','),
);
check(
  'voice xp for block ranges sums each tier',
  voiceXpForBlocks(0, 6) === 60 && voiceXpForBlocks(6, 10) === 65 && voiceXpForBlocks(7, 7) === 0 && voiceXpForBlocks(5, 3) === 0,
  `${voiceXpForBlocks(0, 6)} ${voiceXpForBlocks(6, 10)}`,
);
db.recordVoiceState(G, 'voiceGuy', 'vc1', now);
const voiceOpen = db.openVoiceSessions(G).find((r) => r.userId === 'voiceGuy');
check('voice session starts with no awarded blocks', voiceOpen !== undefined && voiceOpen.channelId === 'vc1' && voiceOpen.awardedBlocks === 0, JSON.stringify(voiceOpen));
check('no voice xp before a full block', voiceOpen !== undefined && awardVoiceXp(db, G, 'voiceGuy', voiceOpen, now + 599_999) === null);
const voiceOpen2 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceGuy');
const vFirst = voiceOpen2 ? awardVoiceXp(db, G, 'voiceGuy', voiceOpen2, now + 600_000) : null;
check('10 xp at the first complete block', vFirst !== null && vFirst.xpGained === 10 && vFirst.xp === 10 && !vFirst.leveledUp, JSON.stringify(vFirst));
const voiceOpen3 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceGuy');
check('a paid block is not paid twice', voiceOpen3 !== undefined && voiceOpen3.awardedBlocks === 1 && awardVoiceXp(db, G, 'voiceGuy', voiceOpen3, now + 600_000) === null);
const voiceOpen4 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceGuy');
const vLate = voiceOpen4 ? awardVoiceXp(db, G, 'voiceGuy', voiceOpen4, now + 1_860_000) : null;
check('late blocks pay the missed ones', vLate !== null && vLate.xpGained === 20 && vLate.xp === 30, JSON.stringify(vLate));
db.addUserXp(G, 'voiceLucky', 95, now); // 5 xp short of level 1
db.recordVoiceState(G, 'voiceLucky', 'vc1', now);
const voiceLucky = db.openVoiceSessions(G).find((r) => r.userId === 'voiceLucky');
const vUp = voiceLucky ? awardVoiceXp(db, G, 'voiceLucky', voiceLucky, now + 600_000) : null;
check('voice xp level-up detected at the crossing', vUp !== null && vUp.leveledUp && vUp.newLevel === 1 && vUp.xp === 105, JSON.stringify(vUp));
check('voice xp needs 2+ members', !voiceXpEligible(0) && !voiceXpEligible(1) && voiceXpEligible(2) && voiceXpEligible(3));
{
  const hc = humansPerChannel([
    { channelId: 'v1', bot: false },
    { channelId: 'v1', bot: true },
    { channelId: 'v1', bot: false },
    { channelId: null, bot: false },
    { channelId: 'v2', bot: false },
    { channelId: 'v3', bot: true },
  ]);
  check('humansPerChannel: bots and null channels excluded', hc.get('v1') === 2 && !hc.has('v3') && hc.size === 2);
  check('humansPerChannel: channels counted separately', hc.get('v2') === 1);
  check('humansPerChannel: empty input -> empty map', humansPerChannel([]).size === 0);
}
// solo time is not banked: the elapsed block is skipped without XP
db.recordVoiceState(G, 'voiceSolo', 'vcSolo', now);
const soloOpen = db.openVoiceSessions(G).find((r) => r.userId === 'voiceSolo');
check('solo voice block awards no xp', soloOpen !== undefined && awardVoiceXp(db, G, 'voiceSolo', soloOpen, now + 600_000, false) === null);
const soloOpen2 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceSolo');
check(
  'solo voice block advances the cursor without xp',
  soloOpen2 !== undefined && soloOpen2.awardedBlocks === 1 && (db.getUserXp(G, 'voiceSolo')?.xp ?? 0) === 0,
  JSON.stringify(soloOpen2),
);
const vSolo = soloOpen2 ? awardVoiceXp(db, G, 'voiceSolo', soloOpen2, now + 1_200_000) : null;
check('only blocks after joining pay xp', vSolo !== null && vSolo.xpGained === 10 && vSolo.xp === 10, JSON.stringify(vSolo));
const soloOpen3 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceSolo');
check('an eligible block is recorded once', soloOpen3 !== undefined && soloOpen3.awardedBlocks === 2 && awardVoiceXp(db, G, 'voiceSolo', soloOpen3, now + 1_200_000) === null);
db.recordVoiceState(G, 'voiceGuy', null, now + 2_000_000);
check('closed voice session drops out of the ticker', !db.openVoiceSessions(G).some((r) => r.userId === 'voiceGuy'));
// progressive voice XP across the first hour and the next tier
const HOUR_MS = 6 * VOICE_XP_BLOCK_MS;
db.recordVoiceState(G, 'voiceTier', 'vc1', now);
const tierRow = db.openVoiceSessions(G).find((r) => r.userId === 'voiceTier');
const tierHour = tierRow ? awardVoiceXp(db, G, 'voiceTier', tierRow, now + HOUR_MS) : null;
check('first 6 voice blocks pay 60 xp', tierHour !== null && tierHour.xpGained === 60 && tierHour.xp === 60, JSON.stringify(tierHour));
const tierRow2 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceTier');
const tierNext = tierRow2 ? awardVoiceXp(db, G, 'voiceTier', tierRow2, now + HOUR_MS + VOICE_XP_BLOCK_MS) : null;
check('block 7 pays 15 xp', tierNext !== null && tierNext.xpGained === 15 && tierNext.xp === 75, JSON.stringify(tierNext));
// one late catch-up spanning a tier boundary sums both tiers: blocks 1..10 = 60 + 15 + 15 + 15 + 20 = 125
db.recordVoiceState(G, 'voiceCatchup', 'vc1', now);
const catchupRow = db.openVoiceSessions(G).find((r) => r.userId === 'voiceCatchup');
const catchup = catchupRow ? awardVoiceXp(db, G, 'voiceCatchup', catchupRow, now + 10 * VOICE_XP_BLOCK_MS) : null;
check('late catch-up spanning tiers sums progressive xp', catchup !== null && catchup.xpGained === 125 && catchup.xp === 125, JSON.stringify(catchup));

section("challenge winner XP bonus");
check('challenge winner bonus is 100 XP', CHALLENGE_WINNER_XP === 100);
const ciNew = awardChallengeXp(db, G, 'challengeNew', now + 10_000);
check('new member gets 100 XP from the challenge bonus', ciNew.xpGained === 100 && ciNew.xp === 100 && ciNew.newLevel === 1 && ciNew.leveledUp, JSON.stringify(ciNew));
db.addMessageXp(G, 'challengeExisting', 40, now + 11_000);
const ciExisting = awardChallengeXp(db, G, 'challengeExisting', now + 20_000);
check(
  'existing XP grows by 100 and the message cooldown stays untouched',
  ciExisting.xpGained === 100 && ciExisting.xp === 140 && ciExisting.newLevel === 1 && ciExisting.leveledUp &&
    db.getUserXp(G, 'challengeExisting')?.lastMessageXpAt === now + 11_000,
  JSON.stringify({ ciExisting, row: db.getUserXp(G, 'challengeExisting') }),
);
db.addUserXp(G, 'challengeStar', 0, now);
const ciFirst = awardChallengeXp(db, G, 'challengeStar', now + 21_000);
const ciSecond = awardChallengeXp(db, G, 'challengeStar', now + 22_000);
check(
  'two wins add 200 XP, crossing levels 1 and 2',
  ciFirst.xp === 100 && ciFirst.leveledUp && ciFirst.newLevel === 1 && ciSecond.xp === 200 && ciSecond.leveledUp && ciSecond.newLevel === 2 &&
    db.getUserXp(G, 'challengeStar')?.lastMessageXpAt === 0,
  JSON.stringify({ ciFirst, ciSecond }),
);

runChecks("levels and XP");
