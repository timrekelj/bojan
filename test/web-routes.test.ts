import { check, section, runChecks, tempDir, D } from './helpers.js';
import { join } from 'node:path';
import { BotDatabase, type WebSessionRow } from '../src/db.js';
import { DEFAULT_NUDGE_TEXT } from '../src/challenges/nudge.js';
import { CLOUDS_URL, CLOUDS_VERSION, faviconSvg, leaderboard } from '../src/web/views.js';
import { createHash, createHmac } from 'node:crypto';
import { sign } from 'node:crypto';
import { config } from '../src/config.js';
import { createWebApp, botAvatarTarget } from '../src/web/server.js';

const now = Date.now();
const fsDir = tempDir('bojan-web-');
const wdb = new BotDatabase(join(fsDir, 'web.db'));

section("dashboard routes");
  {
    const cfg = config;
    const dClient = { guilds: { cache: new Map() }, users: { cache: new Map() }, channels: { fetch: async () => null }, ws: { ping: 7 } } as never;
    // Restored sessions are rechecked on first use: answer Discord's admin check from a stub
    // (token 'gone' is rejected, 'down' simulates an outage); other URLs pass through.
    const realFetch = globalThis.fetch;
    let discordCalls = 0;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = String(input);
      if (!url.startsWith('https://discord.com/api/users/@me')) return realFetch(input, init);
      discordCalls++;
      const auth = new Headers(init?.headers).get('authorization');
      if (auth === 'Bearer down') return new Response('unavailable', { status: 503 });
      if (auth === 'Bearer gone') return new Response('unauthorized', { status: 401 });
      if (url.endsWith('/users/@me')) return Response.json({ id: 'uview', username: 'v' });
      return Response.json({ roles: [], permissions: '8' });
    }) as typeof fetch;
    wdb.saveWebSession({ sid: 'sv1', userId: 'uview', username: 'Viewer <i>', avatar: '', accessToken: 't', createdAt: now, expiresAt: now + D });
    const dash = createWebApp(dClient, wdb, { freestuffPublicKey: null });
    const cookie = `sid=sv1.${createHmac('sha256', cfg.sessionSecret).update('sv1').digest('hex')}`;
    const get = (path: string, auth = true) => dash.request(path, auth ? { headers: { cookie } } : {});
    const postForm = (path: string, body: string) => dash.request(path, { method: 'POST', body, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' } });

    const fav = await get('/favicon.svg', false);
    check('route: /favicon.svg is public, svg, cached', fav.status === 200 && (fav.headers.get('content-type') ?? '').startsWith('image/svg+xml') && /max-age=\d{6,}/.test(fav.headers.get('cache-control') ?? '') && (await fav.text()) === faviconSvg());
    const cloudsRes = await get('/assets/clouds.png', false);
    const cloudsBytes = Buffer.from(await cloudsRes.arrayBuffer());
    check(
      'route: /assets/clouds.png is public, png, immutable, and matches the versioned url',
      cloudsRes.status === 200 && cloudsRes.headers.get('content-type') === 'image/png' && (cloudsRes.headers.get('cache-control') ?? '').includes('max-age=31536000') && (cloudsRes.headers.get('cache-control') ?? '').includes('immutable') &&
        cloudsBytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && cloudsBytes.readUInt32BE(16) === 2000 && cloudsBytes[24] === 1 && cloudsBytes[25] === 3 && cloudsBytes.length < 150_000 &&
        createHash('sha256').update(cloudsBytes).digest('hex').startsWith(CLOUDS_VERSION) && CLOUDS_URL === `/assets/clouds.png?v=${CLOUDS_VERSION}` && (await get(CLOUDS_URL, false)).status === 200,
      `status=${cloudsRes.status} bytes=${cloudsBytes.length}`,
    );
    const ico = await get('/favicon.ico', false);
    check('route: /favicon.ico redirects to /bot-avatar', ico.status === 302 && ico.headers.get('location') === '/bot-avatar');
    const av = await get('/bot-avatar', false);
    check('route: /bot-avatar is public, falls back to /favicon.svg without a bot user', av.status === 302 && av.headers.get('location') === '/favicon.svg' && /max-age=\d+/.test(av.headers.get('cache-control') ?? ''), `status=${av.status} loc=${av.headers.get('location')}`);
    check('botAvatarTarget: avatar url or the svg fallback', botAvatarTarget('https://cdn.discordapp.com/avatars/1/a.png?size=128') === 'https://cdn.discordapp.com/avatars/1/a.png?size=128' && botAvatarTarget(null) === '/favicon.svg');
    const liveAnon = await get('/dashboard/live?view=overview', false);
    check('route: unauthenticated /dashboard/live -> 401 json, not a redirect', liveAnon.status === 401 && (liveAnon.headers.get('content-type') ?? '').includes('application/json') && liveAnon.headers.get('location') === null);
    const setAnon = await get('/dashboard/settings', false);
    check('route: unauthenticated /dashboard/settings -> login', setAnon.status === 302 && setAnon.headers.get('location') === '/login');

    // session recheck: demoted/revoked sessions are dropped, outages keep them
    {
      const sign = (sid: string) => createHmac('sha256', cfg.sessionSecret).update(sid).digest('hex');
      const mk = (sid: string, token: string) => wdb.saveWebSession({ sid, userId: `u-${sid}`, username: sid, avatar: '', accessToken: token, createdAt: now, expiresAt: now + D });
      mk('sg1', 'gone');
      mk('sd1', 'down');
      mk('sx1', 'ok');
      wdb.saveWebSession({ sid: 'sx2', userId: 'u-sx2', username: 'sx2', avatar: '', accessToken: 'ok', createdAt: now - 2 * D, expiresAt: now - 1 });
      const recheckApp = createWebApp(dClient, wdb, { freestuffPublicKey: null });
      const req = (sid: string, path = '/dashboard/settings') => recheckApp.request(path, { headers: { cookie: `sid=${sid}.${sign(sid)}` } });
      const gone = await req('sg1');
      check('session recheck: rejected token -> redirect to login and row deleted', gone.status === 302 && gone.headers.get('location') === '/login' && !wdb.loadWebSessions().some((s) => s.sid === 'sg1'));
      const down = await req('sd1');
      check('session recheck: Discord outage keeps the session', down.status === 200 && wdb.loadWebSessions().some((s) => s.sid === 'sd1'));
      const before = discordCalls;
      await Promise.all([req('sx1'), req('sx1'), req('sx1')]);
      const burst = discordCalls - before;
      await req('sx1');
      check('session recheck: concurrent requests share one check, then no recheck until due', burst === 2 && discordCalls - before === 2, `calls=${discordCalls - before}`);
      const liveGone = await recheckApp.request('/dashboard/live?view=overview', { headers: { cookie: `sid=sg1.${sign('sg1')}` } });
      check('session recheck: dropped session stays rejected (json 401)', liveGone.status === 401);
      check('session expiry: expired rows are not restored', (await req('sx2')).status === 302);
      for (const sid of ['sg1', 'sd1', 'sx1', 'sx2']) wdb.deleteWebSession(sid); // keep the shared test DB clean for the web-session tests
    }

    for (const [messageId, reactorId] of [['em1', 'bob'], ['em1', 'carol'], ['em2', 'bob']] as const) {
      wdb.recordReaction({ guildId: cfg.guildId, channelId: 'c1', messageId, authorId: 'alice', reactorId, emojiKey: '🎯', emojiLabel: '🎯', ts: now });
    }
    const ovRes = await get('/dashboard');
    const ov = await ovRes.text();
    check('route: overview renders shell + live regions, no settings forms', ovRes.status === 200 && ov.includes('data-live="overview"') && ['live-health', 'live-kpis', 'live-you', 'live-week', 'live-all', 'live-emojis'].every((id) => ov.includes(`id="${id}"`)) && !ov.includes('<form') && ov.includes('Viewer &lt;i&gt;') && !ov.includes('Viewer <i>'));
    const liveRes = await get('/dashboard/live?view=overview&week=last');
    const liveJson = (await liveRes.json()) as { parts: Record<string, string> };
    check(
      'route: /dashboard/live returns the overview regions as html',
      liveRes.status === 200 && ['live-health', 'live-kpis', 'live-you', 'live-week', 'live-all', 'live-emojis'].every((id) => typeof liveJson.parts[id] === 'string') && liveJson.parts['live-week']!.includes('<span class="tab" aria-current="page">Last week</span>') && liveJson.parts['live-emojis']!.includes('id="h-emoji-users"') && liveJson.parts['live-emojis']!.includes('class="emojilb"') && ov.includes(liveJson.parts['live-kpis']!) && !('live-deploy' in liveJson.parts),
    );
    const liveLogs = (await (await get('/dashboard/live?view=logs&level=error')).json()) as { parts: Record<string, string> };
    const liveReqs = (await (await get('/dashboard/live?view=requests')).json()) as { parts: Record<string, string> };
    const liveSet = (await (await get('/dashboard/live?view=settings')).json()) as { parts: Record<string, string> };
    check('route: live logs / requests / settings parts', typeof liveLogs.parts['live-logs'] === 'string' && typeof liveReqs.parts['live-reqs'] === 'string' && typeof liveReqs.parts['live-chat-kpis'] === 'string' && Object.keys(liveSet.parts).length === 0 && (await get('/dashboard/live?view=nope')).status === 400);

    const setRes = await get('/dashboard/settings?saved=1');
    const setHtml = await setRes.text();
    check('route: settings page renders the three forms + saved flash', setRes.status === 200 && setHtml.includes('action="/settings"') && setHtml.includes('action="/free-settings"') && setHtml.includes('action="/builder-settings"') && setHtml.includes('Settings saved.') && setHtml.includes('<a href="/dashboard/settings" aria-current="page">'));
    const logsRes = await get('/dashboard/logs');
    const reqRes = await get('/dashboard/requests');
    check('route: logs + requests pages render', logsRes.status === 200 && (await logsRes.text()).includes('id="live-logs"') && reqRes.status === 200 && (await reqRes.text()).includes('id="live-reqs"'));

    const emojiRes = await get('/dashboard/emojis');
    check('route: /dashboard/emojis redirects to the overview emoji section', emojiRes.status === 302 && emojiRes.headers.get('location') === '/dashboard#h-emoji-users', `status=${emojiRes.status} loc=${emojiRes.headers.get('location')}`);
    const emojiSel = await get('/dashboard/emojis?emoji=%F0%9F%8E%AF&all=1');
    check('route: /dashboard/emojis keeps emoji/all in the redirect', emojiSel.status === 302 && emojiSel.headers.get('location') === '/dashboard?emoji=%F0%9F%8E%AF&all=1#h-emoji-users', `status=${emojiSel.status} loc=${emojiSel.headers.get('location')}`);
    const ovEmoji = await (await get('/dashboard?emoji=%F0%9F%8E%AF&all=1')).text();
    check(
      'route: overview renders the emoji leaderboard',
      ovEmoji.includes('id="h-emojis"') && ovEmoji.includes('id="h-emoji-users"') && ovEmoji.includes('class="emojilb"') && !ovEmoji.includes('href="/dashboard/emojis"'),
      `list=${ovEmoji.includes('class="emojilb"')} oldLink=${ovEmoji.includes('href="/dashboard/emojis"')}`,
    );
    const liveEmojiRes = await get('/dashboard/live?view=emojis');
    check('route: /dashboard/live?view=emojis is gone', liveEmojiRes.status === 400);

    const p1 = await postForm('/settings', 'weeklyEnabled=1&monthlyEnabled=1&yearlyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&embedChannels=c1&embedChannels=c2&levelingEnabled=1&levelupChannel=&jokeChannel=c2&challengeChannel=ch5&challengeNudgeEnabled=1&challengeNudgeIdleHours=12&challengeNudgeRepeatHours=3&challengeNudgeText=Wake+up+%7Buser%7D&lockMinutes=17');
    const saved = wdb.getSettings(cfg.guildId);
    check('route: POST /settings saves and redirects to the settings page', p1.status === 302 && p1.headers.get('location') === '/dashboard/settings?saved=1' && saved.weeklyDay === 3 && saved.weeklyHour === 18 && saved.statsChannelId === 'c1' && saved.embedChannels.join() === 'c1,c2' && saved.levelingEnabled && saved.levelupChannelId === null && saved.jokeChannelId === 'c2' && saved.challengeChannelId === 'ch5');
    check('route: POST /settings saves the challenge nudge fields', saved.challengeNudgeEnabled === true && saved.challengeNudgeIdleHours === 12 && saved.challengeNudgeRepeatHours === 3 && saved.challengeNudgeText === 'Wake up {user}');
    check('route: POST /settings saves the lock-in minutes', saved.lockInMinutes === 17);
    check('route: POST /settings stores monthlyEnabled and yearlyEnabled', saved.monthlyEnabled === true && saved.yearlyEnabled === true && saved.weeklyEnabled === true);
    await postForm('/settings', 'weeklyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&challengeNudgeText=&lockMinutes=0');
    const partial = wdb.getSettings(cfg.guildId);
    check('route: POST /settings clamps lock-in minutes to 1', partial.lockInMinutes === 1);
    await postForm('/settings', 'weeklyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&challengeNudgeText=');
    const partial2 = wdb.getSettings(cfg.guildId);
    check('route: POST /settings without lock-in minutes keeps the saved value', partial2.lockInMinutes === 1);
    check('route: unchecked monthly/yearly toggles save false', partial.monthlyEnabled === false && partial.yearlyEnabled === false && partial.weeklyEnabled === true);
    check('route: POST /settings without the challenge field keeps the saved channel', partial.challengeChannelId === 'ch5');
    check('route: POST /settings without the joke field keeps the saved channel', partial.jokeChannelId === 'c2');
    check('route: POST /settings keeps nudge hours, disables the unchecked toggle and blanks back to the default text', partial.challengeNudgeIdleHours === 12 && partial.challengeNudgeRepeatHours === 3 && partial.challengeNudgeEnabled === false && partial.challengeNudgeText === DEFAULT_NUDGE_TEXT, JSON.stringify({ idle: partial.challengeNudgeIdleHours, repeat: partial.challengeNudgeRepeatHours, enabled: partial.challengeNudgeEnabled, text: partial.challengeNudgeText }));
    const pTheme = await postForm('/settings', 'weeklyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&challengeNudgeText=&theme=neo');
    check('route: POST /settings saves the theme and redirects', pTheme.status === 302 && pTheme.headers.get('location') === '/dashboard/settings?saved=1' && wdb.getSettings(cfg.guildId).theme === 'neo');
    check('route: dashboard HTML after saving the theme carries data-theme', (await (await get('/dashboard')).text()).includes('<html lang="en" data-theme="neo">'));
    await postForm('/settings', 'weeklyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&challengeNudgeText=');
    check('route: POST /settings without theme keeps the saved theme', wdb.getSettings(cfg.guildId).theme === 'neo');
    await postForm('/settings', 'weeklyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&challengeNudgeText=&theme=clay');
    check('route: POST /settings saves the clay theme', wdb.getSettings(cfg.guildId).theme === 'clay' && (await (await get('/dashboard')).text()).includes('<html lang="en" data-theme="clay">'));
    await postForm('/settings', 'weeklyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&challengeNudgeText=&theme=glass');
    const glassHtml = await (await get('/dashboard')).text();
    check('route: POST /settings saves the glass theme with the floating layout', wdb.getSettings(cfg.guildId).theme === 'glass' && glassHtml.includes('<html lang="en" data-theme="glass">') && glassHtml.includes('<body data-layout="floating">'));
    await postForm('/settings', 'weeklyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&challengeNudgeText=&theme=x');
    check('route: POST /settings with a bogus theme falls back to auto', wdb.getSettings(cfg.guildId).theme === 'auto');
    const p2 = await postForm('/free-settings', 'channel=&pingRole=&stores=steam&includeBeta=1');
    check('route: POST /free-settings redirects to #free', p2.status === 302 && p2.headers.get('location') === '/dashboard/settings?freeSaved=1#free' && wdb.getFreeSettings(cfg.guildId).includeBeta === true && wdb.getFreeSettings(cfg.guildId).stores.join() === 'steam');
    const p3 = await postForm('/builder-settings', 'chatEnabled=1&chatModel=opencode-go%2Fa&chatLanguages=English&model=opencode-go%2Fc&maxParallelBuilds=2&limitThreshold=90&chatSteps=0&planSteps=250&buildSteps=400');
    check('route: POST /builder-settings redirects to #builder', p3.status === 302 && p3.headers.get('location') === '/dashboard/settings?builderSaved=1#builder' && wdb.getBuilderSettings().limitThreshold === 90 && wdb.getBuilderSettings().maxParallelBuilds === 2 && wdb.getBuilderSettings().chatSteps === 0 && wdb.getBuilderSettings().planSteps === 250 && wdb.getBuilderSettings().buildSteps === 400);
    const p4 = await postForm('/builder-settings', 'model=not-a-model-ref');
    check('route: POST /builder-settings error flag keeps the anchor', p4.status === 302 && /^\/dashboard\/settings\?builderError=.+#builder$/.test(p4.headers.get('location') ?? ''), p4.headers.get('location') ?? '');
    const p5 = await postForm('/weekly/send-now', '');
    check('route: POST /weekly/send-now redirects to the settings page', p5.status === 302 && (p5.headers.get('location') ?? '').startsWith('/dashboard/settings?weekly=error&reason='), p5.headers.get('location') ?? '');
    const p6 = await postForm('/monthly/send-now', '');
    check('route: POST /monthly/send-now redirects to the settings page', p6.status === 302 && (p6.headers.get('location') ?? '').startsWith('/dashboard/settings?monthly=error&reason='), p6.headers.get('location') ?? '');
    const p6Anon = await dash.request('/monthly/send-now', { method: 'POST', body: '', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    check('route: POST /monthly/send-now needs an admin session', p6Anon.status !== 200 && !(p6Anon.headers.get('location') ?? '').startsWith('/dashboard/settings?monthly='), `status=${p6Anon.status} loc=${p6Anon.headers.get('location')}`);
    const flashPage = await (await get('/dashboard/settings?monthly=error&reason=boom%20%3Cb%3E')).text();
    check('route: ?monthly=error becomes a flash on the settings page, escaped', flashPage.includes("Couldn't send monthly recap: boom &lt;b&gt;") && !flashPage.includes('boom <b>') && (await (await get('/dashboard/settings?monthly=sent')).text()).includes('Monthly recap sent.'));
    const pYearly = await postForm('/yearly/send-now', '');
    check('route: POST /yearly/send-now redirects to the settings page', pYearly.status === 302 && (pYearly.headers.get('location') ?? '').startsWith('/dashboard/settings?yearly=error&reason='), pYearly.headers.get('location') ?? '');
    const pYearlyAnon = await dash.request('/yearly/send-now', { method: 'POST', body: '', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    check('route: POST /yearly/send-now needs an admin session', pYearlyAnon.status !== 200 && !(pYearlyAnon.headers.get('location') ?? '').startsWith('/dashboard/settings?yearly='), `status=${pYearlyAnon.status} loc=${pYearlyAnon.headers.get('location')}`);
    const yearlyErrorPage = await (await get('/dashboard/settings?yearly=error&reason=boom%20%3Cb%3E')).text();
    check('route: ?yearly=error becomes an escaped flash and ?yearly=sent a success', yearlyErrorPage.includes("Couldn't send yearly recap: boom &lt;b&gt;") && !yearlyErrorPage.includes('boom <b>') && (await (await get('/dashboard/settings?yearly=sent')).text()).includes('Yearly recap sent.'));

    // Wrapped dashboard: years from history, default latest completed year, selectable via ?year=
    const CY = new Date().getUTCFullYear();
    const PY = CY - 1;
    wdb.recordMessage(cfg.guildId, 'c1', 'uview', Date.UTC(PY, 5, 1), 'wrapped-old', 1);
    wdb.recordMessage(cfg.guildId, 'c1', 'uview', Date.UTC(CY, 5, 1), 'wrapped-cur', 1);
    const wrapDefaultRes = await get('/dashboard/wrapped');
    const wrapDefaultHtml = await wrapDefaultRes.text();
    check(
      'route: /dashboard/wrapped renders slides, defaults to the latest completed year and offers the years',
      wrapDefaultRes.status === 200 && wrapDefaultHtml.includes('<h1>Wrapped</h1>') && wrapDefaultHtml.includes('data-wrapped') &&
        wrapDefaultHtml.includes('data-w-slide="cover"') && wrapDefaultHtml.includes('Year in numbers') &&
        wrapDefaultHtml.includes(`href="/dashboard/wrapped?year=${PY}" aria-current="page"`) && wrapDefaultHtml.includes(`href="/dashboard/wrapped?year=${CY}"`) &&
        wrapDefaultHtml.includes(`${PY} in review`),
      `status=${wrapDefaultRes.status}`,
    );
    const wrapCurHtml = await (await get(`/dashboard/wrapped?year=${CY}`)).text();
    check(
      'route: /dashboard/wrapped selects a requested year and shows the personal slide for the viewer',
      wrapCurHtml.includes(`href="/dashboard/wrapped?year=${CY}" aria-current="page"`) && wrapCurHtml.includes(`${CY} in review`) && wrapCurHtml.includes(`You in ${CY}`),
    );
    const wrapBadHtml = await (await get('/dashboard/wrapped?year=1999')).text();
    check('route: /dashboard/wrapped ignores an unknown year', wrapBadHtml.includes(`href="/dashboard/wrapped?year=${PY}" aria-current="page"`));
    const liveWrapped = await get('/dashboard/live?view=wrapped');
    check('route: /dashboard/live?view=wrapped is a static view', liveWrapped.status === 200 && typeof ((await liveWrapped.json()) as { parts: Record<string, string> }).parts === 'object');

    const routeCh = wdb.createChallenge(
      { guildId: cfg.guildId, name: 'Route challenge', description: '', metric: 'messages', activityName: null, target: 100, startsAt: now - 1000, endsAt: now + D, channelId: 'c1', rewardRoleId: null, createdBy: 'admin' },
      now,
    );
    const routeGoal = wdb.challengeGoals(routeCh.id)[0]!;
    wdb.joinChallenge(routeCh.id, 'u1', 'Ana <x>', now);
    const prEdit = await postForm('/challenge-progress', `challengeId=${routeCh.id}&goalId=${routeGoal.id}&userId=u1&page=1&value=42&reason=typo`);
    const pEdit = wdb.getChallengeProgressEdit(routeGoal.id, 'u1');
    const pEvent = wdb.challengeEvents(routeCh.id)[0];
    check(
      'route: POST /challenge-progress stores the edit, logs the event and redirects to the progress tab',
      prEdit.status === 302 && (prEdit.headers.get('location') ?? '').startsWith(`/dashboard/challenges/${routeCh.id}?tab=progress`) &&
        (prEdit.headers.get('location') ?? '').includes('challengeUpdated=Progress+updated.') &&
        pEdit?.value === 42 && pEdit?.updatedBy === 'Viewer <i>' && pEvent?.kind === 'progress_edited' &&
        pEvent?.detail === 'Ana <x> · Messages: 0 → 42 · reason: typo',
      JSON.stringify({ status: prEdit.status, loc: prEdit.headers.get('location'), edit: pEdit, event: pEvent }),
    );
    const prBad = await postForm('/challenge-progress', `challengeId=${routeCh.id}&goalId=${routeGoal.id}&userId=u1&page=1&value=-1`);
    check('route: POST /challenge-progress rejects an invalid value and keeps the old edit', prBad.status === 302 && (prBad.headers.get('location') ?? '').includes('challengeError=') && wdb.getChallengeProgressEdit(routeGoal.id, 'u1')?.value === 42);
    const prPage = await (await get(`/dashboard/challenges/${routeCh.id}?tab=progress&editGoal=${routeGoal.id}&editUser=u1`)).text();
    check(
      'route: progress tab renders the pen link and the open edit form',
      prPage.includes('aria-label="Edit progress for Ana &lt;x&gt;"') && prPage.includes('action="/challenge-progress"') && prPage.includes('value="42"') && !prPage.includes('Ana <x>'),
    );
    wdb.endChallenge(routeCh.id, Date.now());
    const prEnded = await postForm('/challenge-progress', `challengeId=${routeCh.id}&goalId=${routeGoal.id}&userId=u1&page=1&value=50`);
    check('route: POST /challenge-progress refuses an ended challenge', prEnded.status === 302 && (prEnded.headers.get('location') ?? '').includes('challengeError=') && wdb.getChallengeProgressEdit(routeGoal.id, 'u1')?.value === 42);
    wdb.deleteChallenge(routeCh.id);
    wdb.deleteWebSessionsForUser('uview');
  }
section("web sessions");
  const mkSess = (sid: string, userId: string, username: string, expiresAt: number): WebSessionRow => ({ sid, userId, username, avatar: `a-${sid}.png`, accessToken: `tok-${sid}`, createdAt: now, expiresAt });
  wdb.saveWebSession(mkSess('s1', 'u1', 'Ann', now + D));
  wdb.saveWebSession(mkSess('s2', 'u1', 'Ann', now - 1)); // already expired
  wdb.saveWebSession(mkSess('s3', 'u2', 'Bob', now + 2 * D));
  const live = wdb.loadWebSessions(now);
  check('web sessions: expired row pruned, live rows loaded in order', live.length === 2 && live[0]?.sid === 's1' && live[0]?.username === 'Ann' && live[0]?.avatar === 'a-s1.png' && live[0]?.accessToken === 'tok-s1' && live[1]?.sid === 's3', JSON.stringify(live.map((x) => x.sid)));
  check('web sessions: second load keeps pruning to the same rows', wdb.loadWebSessions(now).length === 2);
  wdb.saveWebSession({ ...mkSess('s1', 'u1', 'Ann', now + D), username: 'Ann R.' });
  const replaced = wdb.loadWebSessions(now).find((x) => x.sid === 's1');
  check('web sessions: same sid is replaced, not duplicated', wdb.loadWebSessions(now).length === 2 && replaced?.username === 'Ann R.', replaced?.username ?? 'missing');
  wdb.deleteWebSessionsForUser('u1');
  const afterLogout = wdb.loadWebSessions(now);
  check("web sessions: logout deletes all of the user's rows, other users untouched", afterLogout.length === 1 && afterLogout[0]?.userId === 'u2', JSON.stringify(afterLogout.map((x) => x.sid)));

  // a fresh app instance (simulated redeploy) restores the surviving session
  const afterRestart = new BotDatabase(join(fsDir, 'web.db'));
  check('web sessions: survive a restart (new DB handle, same file)', afterRestart.loadWebSessions(now).length === 1 && afterRestart.loadWebSessions(now)[0]?.sid === 's3');
  afterRestart.close();
  wdb.close();

runChecks("dashboard routes");
