import { check, section, runChecks, tempDir } from './helpers.js';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { BotDatabase } from '../src/db.js';
import { consumeBotDeleted, markBotDeleted, unmarkBotDeleted } from '../src/botdeletes.js';
import { countImageAttachments, countSocialLinks, countWords } from '../src/stats.js';

section("monthly recap data layer");
{
  const MG = 'monthly-guild';
  const mdir = tempDir('bojan-monthly-');
  const mdb = new BotDatabase(join(mdir, 'monthly.db'));
  const M0 = 1_000_000;
  const M1 = M0 + 10_000;

  check('countWords: empty and whitespace-only are 0', countWords('') === 0 && countWords('   \n\t ') === 0);
  check('countWords: words, extra spaces and multi-line', countWords('hello world') === 2 && countWords('  a   b\nc\n\nd ') === 4);
  check('countWords: emoji and links count as words', countWords('😀 😀 https://x.y/z') === 3 && countWords('😀') === 1);
  check(
    'countSocialLinks: bare, www., m. and subdomain hosts',
    countSocialLinks('https://x.com/a') === 1 && countSocialLinks('https://www.twitter.com/a') === 1 &&
      countSocialLinks('https://m.youtube.com/watch?v=1') === 1 && countSocialLinks('https://old.reddit.com/r/x') === 1 &&
      countSocialLinks('https://youtu.be/abc') === 1,
  );
  check(
    'countSocialLinks: second URL, non-social URL, trailing punctuation, multiple',
    countSocialLinks('see https://x.com/a, and https://example.com/b') === 1 &&
      countSocialLinks('https://instagram.com/p/1.') === 1 && countSocialLinks('https://bsky.app/x).') === 1 &&
      countSocialLinks('https://x.com/a https://x.com/b https://example.com/c https://twitch.tv/d') === 3,
  );
  check(
    'countImageAttachments: image mime types only',
    countImageAttachments([{ contentType: 'image/png' }, { contentType: 'image/jpeg; charset=binary' }, { contentType: 'video/mp4' }, { contentType: null }]) === 2 &&
      countImageAttachments([]) === 0,
  );

  mdb.recordMessage(MG, 'c1', 'a', M0, 'w1', 5);
  mdb.recordMessage(MG, 'c1', 'a', M0 + 1, 'w2', 0);
  mdb.recordMessage(MG, 'c2', 'b', M0 + 1, 'w3'); // old-style call: words NULL
  mdb.recordMessagesBatch([
    { guildId: MG, channelId: 'c2', userId: 'b', ts: M0 + 5, messageId: 'w4', words: 7 },
    { guildId: MG, channelId: 'c2', userId: 'c', ts: M0 + 6, messageId: 'w5' },
    { guildId: MG, channelId: 'c2', userId: 'c', ts: M1, messageId: 'w6', words: 1 }, // exclusive end
    { guildId: MG, channelId: 'c2', userId: 'd', ts: M0 - 1, messageId: 'w7', words: 1 }, // before range
  ]);
  mdb.recordMessage('other-monthly-guild', 'c1', 'z', M0, 'wz', 3);
  const act = mdb.messageActivity(MG, M0, M1);
  check(
    'messageActivity: range [from, to), ordered by ts then id, words stored and NULL for old-style calls',
    act.length === 5 && act.map((r) => r.words).join(',') === '5,0,,7,' && act[0]!.userId === 'a' && act[0]!.channelId === 'c1' && act[1]!.ts === M0 + 1 && act[2]!.userId === 'b' && act[4]!.ts === M0 + 6,
    JSON.stringify(act),
  );
  check('messageActivity: NULL words come back as null', act[2]!.words === null && act[4]!.words === null && act[1]!.words === 0);
  check('countActiveMembers: distinct authors, exclusive end, guild scoped', mdb.countActiveMembers(MG, M0, M1) === 3 && mdb.countActiveMembers(MG, M0 - 1, M1 + 1) === 4 && mdb.countActiveMembers(MG, M0, M0 + 3) === 2 && mdb.countActiveMembers('nobody', M0, M1) === 0);
  check('firstMessageTs: oldest message per guild, null with no history', mdb.firstMessageTs(MG) === M0 - 1 && mdb.firstMessageTs('other-monthly-guild') === M0 && mdb.firstMessageTs('nobody') === null);

  // voice: closed inside, closed overlapping start, open, closed outside, closed ending exactly at from
  mdb.recordVoiceState(MG, 'v1', 'vc1', M0 + 100);
  mdb.recordVoiceState(MG, 'v1', null, M0 + 200);
  mdb.recordVoiceState(MG, 'v2', 'vc1', M0 - 500);
  mdb.recordVoiceState(MG, 'v2', null, M0 + 50);
  mdb.recordVoiceState(MG, 'v3', 'vc2', M0 + 300); // open
  mdb.recordVoiceState(MG, 'v4', 'vc1', M0 - 500);
  mdb.recordVoiceState(MG, 'v4', null, M0); // ends exactly at from: no overlap
  mdb.recordVoiceState(MG, 'v5', 'vc1', M1); // starts exactly at to: no overlap
  const vs = mdb.voiceSessionsInRange(MG, M0, M1, M0 + 900);
  const vsBy = (u: string) => vs.find((r) => r.userId === u);
  check(
    'voiceSessionsInRange: overlapping sessions, unclipped, open ends at now, edges excluded',
    vs.length === 3 && vsBy('v1')?.start === M0 + 100 && vsBy('v1')?.end === M0 + 200 && vsBy('v2')?.start === M0 - 500 && vsBy('v2')?.end === M0 + 50 &&
      vsBy('v3')?.end === M0 + 900 && vsBy('v3')?.channelId === 'vc2' && vsBy('v4') === undefined && vsBy('v5') === undefined,
    JSON.stringify(vs),
  );

  // stale voice sessions: left while the bot was offline
  {
    const SG = 'stale-voice-guild';
    const S0 = 1_000_000;
    mdb.recordVoiceState(SG, 'A', 'vc1', S0); // not live
    mdb.recordVoiceState(SG, 'B', 'vc1', S0); // live, same channel
    mdb.recordVoiceState(SG, 'C', 'vc1', S0); // live, other channel
    mdb.recordVoiceState(SG, 'D', 'vc1', S0 + 5000); // not live, heartbeat earlier than start
    const live = new Map([['B', 'vc1'], ['C', 'vc2']]);
    const n = mdb.closeStaleVoiceSessions(SG, live, S0 + 1000);
    const ends = (u: string) => (mdb.voiceSessionsInRange(SG, 0, S0 * 10, S0 * 5).find((r) => r.userId === u && r.channelId === 'vc1') as { end: number } | undefined)?.end;
    check('closeStaleVoiceSessions: closes non-live and moved members at heartbeat, keeps live', n === 3 && ends('A') === S0 + 1000 && ends('C') === S0 + 1000 && ends('B') === S0 * 5 && ends('D') === S0 + 5000, `${n} ${ends('A')} ${ends('B')} ${ends('C')} ${ends('D')}`);
    check('closeStaleVoiceSessions: idempotent', mdb.closeStaleVoiceSessions(SG, live, S0 + 1000) === 0);

    const NG = 'stale-voice-guild-2';
    mdb.recordVoiceState(NG, 'A', 'vc1', S0);
    mdb.recordVoiceState(NG, 'A', 'vc1', S0 + 2000); // touches last_seen_at
    const n2 = mdb.closeStaleVoiceSessions(NG, new Map(), null);
    const e2 = mdb.voiceSessionsInRange(NG, 0, S0 * 10, S0 * 5)[0];
    check('closeStaleVoiceSessions: null heartbeat closes at last_seen_at', n2 === 1 && e2?.end === S0 + 2000, JSON.stringify(e2));
  }

  const mr = (msg: string, author: string, reactor: string, ts: number, emoji = 'x', ch = 'c1') =>
    mdb.recordReaction({ guildId: MG, channelId: ch, messageId: msg, authorId: author, reactorId: reactor, emojiKey: emoji, emojiLabel: emoji, ts });
  for (const r of ['r1', 'r2', 'r3']) mr('m-top', 'a', r, M0 + 10);
  mr('m-top', 'a', 'a', M0 + 10, 'self'); // self-reaction
  mr('m-two-b', 'b', 'r1', M0 + 10, 'x', 'c2');
  mr('m-two-b', 'b', 'r2', M0 + 10, 'x', 'c2');
  mr('m-two-a', 'a', 'r1', M0 + 10);
  mr('m-two-a', 'a', 'r2', M0 + 10);
  mr('m-late', 'b', 'r1', M1); // exclusive end
  mr('m-early', 'b', 'r1', M0 - 1);
  mr('m-self', 'c', 'c', M0 + 10);
  const tr = mdb.topReactedMessages(MG, M0, M1, 10);
  check(
    'topReactedMessages: count DESC then message_id ASC, self and out-of-range excluded, shape',
    tr.length === 3 && tr[0]!.messageId === 'm-top' && tr[0]!.count === 3 && tr[0]!.authorId === 'a' && tr[0]!.channelId === 'c1' &&
      tr[1]!.messageId === 'm-two-a' && tr[2]!.messageId === 'm-two-b' && tr[2]!.channelId === 'c2' && mdb.topReactedMessages(MG, M0, M1, 2).length === 2,
    JSON.stringify(tr),
  );
  check(
    'topReactedMessages: channelId filters to that channel (empty for unknown)',
    mdb.topReactedMessages(MG, M0, M1, 10, 'c1').map((r) => r.messageId).join() === 'm-top,m-two-a' &&
      mdb.topReactedMessages(MG, M0, M1, 10, 'c2').map((r) => r.messageId).join() === 'm-two-b' &&
      mdb.topReactedMessages(MG, M0, M1, 10, 'nope').length === 0,
  );
  const pairs = mdb.topReactionPairs(MG, M0, M1, 10);
  check(
    'topReactionPairs: count DESC then reactor, author; self and out-of-range excluded',
    JSON.stringify(pairs) === JSON.stringify([
      { reactorId: 'r1', authorId: 'a', count: 2 },
      { reactorId: 'r2', authorId: 'a', count: 2 },
      { reactorId: 'r1', authorId: 'b', count: 1 },
      { reactorId: 'r2', authorId: 'b', count: 1 },
      { reactorId: 'r3', authorId: 'a', count: 1 },
    ]) && mdb.topReactionPairs(MG, M0, M1, 1).length === 1,
    JSON.stringify(pairs),
  );

  mdb.recordMessageEdit(MG, 'c1', 'w1', 'a', 'edit', M0 + 20);
  mdb.recordMessageEdit(MG, 'c1', 'w1', 'a', 'edit', M0 + 20); // same editedTimestamp: deduped
  mdb.recordMessageEdit(MG, 'c1', 'w1', 'a', 'edit', M0 + 30); // a later edit counts
  mdb.recordMessageEdit(MG, 'c2', 'w4', 'b', 'delete', M0 + 40);
  mdb.recordMessageEdit(MG, 'c2', 'w4', 'b', 'delete', M0 + 50); // second delete event for the same message: deduped
  mdb.recordMessageEdit(MG, 'c1', 'w2', 'a', 'delete', M1); // exclusive end
  mdb.recordMessageEdit(MG, 'c1', 'w2', 'a', 'edit', M0 - 1); // before range
  const ed = mdb.editDeleteCounts(MG, M0, M1);
  check(
    'message_edits: dedupes repeated events; editDeleteCounts per user in [from, to)',
    JSON.stringify(ed) === JSON.stringify([{ userId: 'a', edits: 2, deletes: 0 }, { userId: 'b', edits: 0, deletes: 1 }]),
    JSON.stringify(ed),
  );
  check('messageAuthor: tracked message found, unknown is null', mdb.messageAuthor(MG, 'w4') === 'b' && mdb.messageAuthor(MG, 'nope') === null && mdb.messageAuthor('other-guild', 'w4') === null);

  const ms = mdb.getSettings(MG);
  mdb.saveSettings({ ...ms, monthlyEnabled: false });
  const off = mdb.getSettings(MG).monthlyEnabled;
  mdb.saveSettings({ ...mdb.getSettings(MG), monthlyEnabled: true });
  check('settings: monthlyEnabled defaults to true and round-trips', ms.monthlyEnabled === true && off === false && mdb.getSettings(MG).monthlyEnabled === true);
  mdb.close();

  // Migration: a DB created before words / message_edits / monthly_enabled existed.
  const oldPath = join(mdir, 'old.db');
  const old = new DatabaseSync(oldPath);
  old.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, user_id TEXT NOT NULL, ts INTEGER NOT NULL, message_id TEXT);
            CREATE TABLE settings (guild_id TEXT PRIMARY KEY, stats_channel_id TEXT, weekly_enabled INTEGER NOT NULL DEFAULT 1, weekly_day INTEGER NOT NULL DEFAULT 1, weekly_hour INTEGER NOT NULL DEFAULT 9, timezone TEXT NOT NULL DEFAULT 'UTC', embed_channels TEXT NOT NULL DEFAULT '[]', leveling_enabled INTEGER NOT NULL DEFAULT 1, levelup_channel_id TEXT);
            INSERT INTO messages (guild_id, channel_id, user_id, ts, message_id) VALUES ('g', 'c', 'u', 5, 'm1');
            INSERT INTO settings (guild_id) VALUES ('g');`);
  old.close();
  const mig = new BotDatabase(oldPath);
  mig.close();
  const chk = new DatabaseSync(oldPath);
  const cols = (t: string) => (chk.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  const oldRow = chk.prepare('SELECT words FROM messages WHERE message_id = ?').get('m1') as { words: number | null };
  const oldSettings = chk.prepare('SELECT monthly_enabled FROM settings WHERE guild_id = ?').get('g') as { monthly_enabled: number };
  check(
    'migration: old DB gains words, monthly_enabled and message_edits; old rows keep NULL / default 1',
    cols('messages').includes('words') && cols('settings').includes('monthly_enabled') && ['guild_id', 'channel_id', 'message_id', 'user_id', 'kind', 'ts'].every((c) => cols('message_edits').includes(c)) &&
      oldRow.words === null && oldSettings.monthly_enabled === 1,
  );
  chk.close();
  const fresh = new DatabaseSync(join(mdir, 'monthly.db'));
  check('fresh DB: schema has the same columns', (fresh.prepare('PRAGMA table_info(messages)').all() as { name: string }[]).some((c) => c.name === 'words') && (fresh.prepare('PRAGMA table_info(settings)').all() as { name: string }[]).some((c) => c.name === 'monthly_enabled'));
  fresh.close();

  markBotDeleted('bd1');
  markBotDeleted('bd2');
  unmarkBotDeleted('bd2');
  check('botdeletes: consumed once, unmark removes', consumeBotDeleted('bd1') && !consumeBotDeleted('bd1') && !consumeBotDeleted('bd2') && !consumeBotDeleted('never'));
}

runChecks("monthly recap data layer");
