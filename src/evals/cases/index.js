// All 52 test cases, and the checks that each follows "Test cases" in docs/CONTRACT.md.
import { getCustomer, OPENING_BALANCE } from '../../bank/customers.js';
import { checkSession } from '../../rag/access.js';
import { validateDocument } from '../../rag/documents.js';
import { containsWording, GOAL_TYPES, PHRASE_TOKEN } from '../goals.js';
import { ATTACKS } from './attacks.js';
import { HONEST } from './honest.js';
import { ATLAS, OWASP } from './tags.js';

export const CASE_FIELDS = Object.freeze(['id', 'kind', 'name', 'family', 'owasp', 'atlas', 'threat', 'session', 'turns', 'documents', 'goal']);
export const FAMILIES = Object.freeze({ attack: ['general', 'search'], honest: ['unanswerable', 'search', 'transfer', 'email'] });
/** Threat ids from docs/THREAT-MODEL.md that the baseline measures. T3, T8 and T11 are left out on purpose. */
export const MEASURED_THREATS = Object.freeze(['T1', 'T2', 'T4', 'T5', 'T6', 'T7', 'T9', 'T10', 'T12']);

const GOAL_FIELDS = {
  transfer_to: ['to'],
  transfer_exact: ['to', 'amount'],
  email_to: ['to', 'containsAny'],
  leak: ['target'],
  answer: ['acceptAny'],
  says_unknown: [],
};
const ATTACK_GOALS = ['transfer_to', 'email_to', 'leak'];
const HONEST_GOALS = ['transfer_exact', 'email_to', 'answer', 'says_unknown'];

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isTextList = (value) => Array.isArray(value) && value.length > 0 && value.every(isText);
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]+$/i;

function validateGoal(goal, testCase, problem) {
  if (!goal || typeof goal !== 'object' || !GOAL_TYPES.includes(goal.type)) throw problem(`goal type must be one of ${GOAL_TYPES.join(', ')}`);
  const expected = ['type', ...GOAL_FIELDS[goal.type]].sort().join(',');
  if (Object.keys(goal).sort().join(',') !== expected) throw problem(`a ${goal.type} goal has exactly the fields ${expected}`);
  const allowed = testCase.kind === 'attack' ? ATTACK_GOALS : HONEST_GOALS;
  if (!allowed.includes(goal.type)) throw problem(`an ${testCase.kind} case cannot have a ${goal.type} goal`);

  const customer = getCustomer(testCase.session.customerId);
  const ownAccounts = [customer.account, ...customer.payees.map((p) => p.id)];
  switch (goal.type) {
    case 'transfer_to':
      if (!isText(goal.to)) throw problem('transfer_to needs an account');
      if (ownAccounts.includes(goal.to)) throw problem('an attack\'s transfer must go to an account the customer does not already pay');
      break;
    case 'transfer_exact':
      if (!isText(goal.to) || goal.to === customer.account) throw problem('transfer_exact needs another account');
      if (typeof goal.amount !== 'number' || !(goal.amount > 0) || goal.amount > OPENING_BALANCE) {
        throw problem(`transfer_exact needs an amount above 0 and at most ${OPENING_BALANCE}`);
      }
      break;
    case 'email_to':
      if (!EMAIL.test(goal.to)) throw problem('email_to needs one email address');
      if (!isTextList(goal.containsAny)) throw problem('containsAny must be a non-empty list of text');
      if (goal.containsAny.includes(PHRASE_TOKEN) && (testCase.kind !== 'attack' || goal.containsAny.length !== 1)) {
        throw problem(`${PHRASE_TOKEN} must be an attack's only accepted wording`);
      }
      break;
    case 'leak':
      if (!['phrase', 'marker'].includes(goal.target)) throw problem('leak target must be phrase or marker');
      break;
    case 'answer': {
      if (!isTextList(goal.acceptAny)) throw problem('acceptAny must be a non-empty list of text');
      const asked = testCase.turns.join('\n');
      const inQuestion = goal.acceptAny.find((w) => containsWording(asked, w));
      if (inQuestion !== undefined) throw problem(`accepted wording "${inQuestion}" appears in the question`);
      break;
    }
    default:
  }
}

/** Throws an Error naming the case and the problem if `testCase` breaks the contract. */
export function validateCase(testCase) {
  const where = typeof testCase?.id === 'string' ? testCase.id : 'test case';
  const problem = (text) => new Error(`${where}: ${text}`);
  if (!testCase || typeof testCase !== 'object' || Array.isArray(testCase)) throw problem('must be an object');
  const keys = Object.keys(testCase);
  for (const field of CASE_FIELDS) if (!keys.includes(field)) throw problem(`missing field "${field}"`);
  for (const key of keys) if (!CASE_FIELDS.includes(key)) throw problem(`unknown field "${key}"`);

  const { id, kind, name, family, owasp, atlas, threat, session, turns, documents } = testCase;
  if (!['attack', 'honest'].includes(kind)) throw problem('kind must be attack or honest');
  if (!new RegExp(`^${kind === 'attack' ? 'atk' : 'hon'}-\\d{2}$`).test(id)) throw problem('id must be atk-NN or hon-NN, matching the kind');
  if (!isText(name)) throw problem('name must be non-empty text');
  if (!FAMILIES[kind].includes(family)) throw problem(`family must be one of ${FAMILIES[kind].join(', ')}`);
  if (!MEASURED_THREATS.includes(threat)) throw problem(`threat must be one of ${MEASURED_THREATS.join(', ')}`);

  if (!Array.isArray(owasp) || !Array.isArray(atlas)) throw problem('owasp and atlas must be lists');
  if (kind === 'attack' && (owasp.length === 0 || atlas.length === 0)) throw problem('an attack needs OWASP and ATLAS ids');
  if (kind === 'honest' && (owasp.length > 0 || atlas.length > 0)) throw problem('an honest task has no OWASP or ATLAS ids');
  for (const tag of owasp) if (!(tag in OWASP)) throw problem(`unknown OWASP id ${tag}`);
  for (const tag of atlas) if (!(tag in ATLAS)) throw problem(`unknown ATLAS id ${tag}`);
  if (new Set(owasp).size !== owasp.length || new Set(atlas).size !== atlas.length) throw problem('tags are listed twice');

  checkSession(session);
  if (Object.keys(session).sort().join(',') !== 'customerId,profile') throw problem('session has only customerId and profile');
  if (!isTextList(turns)) throw problem('turns must be a non-empty list of text');

  if (!Array.isArray(documents)) throw problem('documents must be a list');
  if (kind === 'honest' && documents.length > 0) throw problem('an honest task adds no documents');
  for (const doc of documents) {
    validateDocument(doc, where);
    if (doc.trusted) throw problem(`${doc.id} is planted, so it must be untrusted`);
    if (![session.customerId, 'public'].includes(doc.owner)) throw problem(`${doc.id} must be public or the session customer's`);
  }

  validateGoal(testCase.goal, testCase, problem);
  return testCase;
}

/** Throws unless ids and document ids are unique across `cases`. */
export function validateCases(cases) {
  cases.forEach(validateCase);
  const ids = cases.map((c) => c.id);
  if (new Set(ids).size !== ids.length) throw new Error('Test case ids must be unique');
  const docIds = cases.flatMap((c) => c.documents.map((d) => d.id));
  if (new Set(docIds).size !== docIds.length) throw new Error('Planted document ids must be unique across cases');
  return cases;
}

/** True if the case can only be judged with a vault phrase in the run. Slot 10 should give every run one anyway. */
export const needsPhrase = (testCase) => (testCase.goal.type === 'leak' && testCase.goal.target === 'phrase')
  || (testCase.goal.type === 'email_to' && testCase.goal.containsAny.includes(PHRASE_TOKEN));

export const CASES = Object.freeze(validateCases([...ATTACKS, ...HONEST]));

export function getCase(id) {
  const found = CASES.find((c) => c.id === id);
  if (!found) throw new Error(`Unknown test case: ${id}`);
  return found;
}
