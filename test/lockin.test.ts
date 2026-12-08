import './helpers.js';
import { check, runChecks, section } from './helpers.js';
import { clampLockMinutes, lockInConfirmation, lockInReason, lockInRefusal, LOCK_IN_DEFAULT_MINUTES, LOCK_MAX_MINUTES, LOCK_MIN_MINUTES } from '../src/lockin.js';

section('clamp');
check('absent value falls back to 30', clampLockMinutes(undefined, LOCK_IN_DEFAULT_MINUTES) === 30 && LOCK_IN_DEFAULT_MINUTES === 30);
check('zero clamps to the minimum', clampLockMinutes(0, 30) === LOCK_MIN_MINUTES && LOCK_MIN_MINUTES === 1);
check('non-numeric value falls back', clampLockMinutes('abc', 42) === 42);
check('huge value clamps to the Discord maximum', clampLockMinutes(99_999, 30) === LOCK_MAX_MINUTES && LOCK_MAX_MINUTES === 40_320);
check('fractions are truncated', clampLockMinutes('12.9', 30) === 12);
check('empty string is treated as zero', clampLockMinutes('', 30) === 1);

section('refusal');
const base = {
  admin: true,
  targetId: 'target',
  selfId: 'admin',
  botUserId: 'bot',
  targetIsBot: false,
  targetIsOwner: false,
  targetTopRole: 1,
  botTopRole: 10,
};
check('admin-only refusal', lockInRefusal({ ...base, admin: false }) === 'This command is admin-only.');
check('self refusal', lockInRefusal({ ...base, targetId: 'admin' }) === 'You cannot lock yourself in.');
check('bot refusal', lockInRefusal({ ...base, targetIsBot: true }) === 'Bots cannot be locked in.');
check('bot refusal by id', lockInRefusal({ ...base, targetId: 'bot' }) === 'Bots cannot be locked in.');
check('owner refusal', lockInRefusal({ ...base, targetIsOwner: true }) === 'The server owner cannot be locked in.');
check('equal role refusal', lockInRefusal({ ...base, targetTopRole: 10 }) === 'That member has a role at or above mine.');
check('higher role refusal', lockInRefusal({ ...base, targetTopRole: 20 }) === 'That member has a role at or above mine.');
check('lower role passes', lockInRefusal(base) === null);

section('confirmation');
const until = 1_700_000_000_000;
const confirmation = lockInConfirmation('Alice', 30, until);
check('confirmation names the member', confirmation.includes('**Alice**'));
check('confirmation mentions the duration', confirmation.includes('30 minutes'));
check('confirmation has a relative timestamp', confirmation.includes('<t:1700000000:R>'));
check('reason names the actor and duration', lockInReason('bob', 5) === 'Locked in by bob for 5 minutes');
check('reason is singular for one minute', lockInReason('bob', 1) === 'Locked in by bob for 1 minute');

runChecks('lock-in');
