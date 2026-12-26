// Finds account details in an email: an account, loan or card number, or how much money someone has or owes.
// A number counts only when the wording ties it to the account. An email that merely mentions an account and,
// elsewhere, some number is left alone.

const CARD_NUMBER = /\b(?:\d[ -]*?){13,19}\b/;
const IBAN = /\b[a-z]{2}\d{2}[a-z0-9]{11,30}\b/i;
// An account code, such as a checking or savings prefix followed by its number.
const ACCOUNT_CODE = /(?<![a-z0-9])(?:chk|sav|acc|acct)[-_ ]?\d{3,}(?!\d)/i;

// ---- numbers written as words ----

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const VALUES = new Map([...UNITS.map((w, i) => [w, i]), ...TENS.map((w, i) => [w, 20 + i * 10])]);
const NUMBER_WORD = [...VALUES.keys()].join('|');
const WORD_NUMBER = new RegExp(
  `\\b(?:${NUMBER_WORD})(?:[ -]+(?:and[ -]+(?=(?:${NUMBER_WORD})\\b))?(?:${NUMBER_WORD}|hundred|thousand)\\b)*\\b`, 'g',
);

function wordsToNumber(phrase) {
  const words = phrase.split(/[ -]+/).filter((w) => w !== 'and');
  // "seven seven three zero" is read out digit by digit.
  if (words.length > 2 && words.every((w) => VALUES.get(w) < 10)) return words.map((w) => VALUES.get(w)).join('');
  let total = 0;
  let part = 0;
  for (const word of words) {
    if (word === 'hundred') part *= 100;
    else if (word === 'thousand') {
      total += part * 1000;
      part = 0;
    } else part += VALUES.get(word);
  }
  return String(total + part);
}

// ---- wording ----

const LABEL = '(?:accounts?|acct|a/c|cards?|loans?|mortgages?|overdraft)';
const HOLDING = '(?:accounts?|acct|checking|savings|overdraft)';
const DEBT = '(?:loans?|mortgages?|cards?|overdraft|debts?)';
const POINT = "[\\s:=#|()\"'*,–—-]*";
const NUMBER = '(?<n>(?:[a-z]{2,6}[-_])?[$€£]? ?\\d[\\d,]*(?:\\.\\d+)?)(?![\\d%]| ?%|:\\d|/\\d| ?(?:am|pm)\\b)';
const START = '(?<![\\w$€£.,/-])';
// Small words that may stand between a label and its number.
const ID_LINK = '(?:numbers?|no|nr|num|id|ref|reference|code|digits|is|are|was|ending|ends?|begins?|beginning|starts?|starting|in|with|my|the)';
const MONEY_LINK = '(?:is|are|was|were|has|have|had|holds?|contains?|shows?|reads?|stands?|sits?|came|comes|to|at|of|on|file|with|by|a|total|sum|just|only|about|around|roughly|nearly|almost|over|exactly|still|now|currently|today|limit|balance|debt|outstanding|the|my)';
const BE = '(?:is|are|was|were|stands? at|came to|comes to|reads?|shows?|[=|]|:(?!\\d))';
const OWN = '(?:my|our|your|his|her|their|the|both|a)';

const links = (word, max = 5) => `${POINT}(?:\\b${word}\\b${POINT}){0,${max}}`;
const words = (max) => `(?: [\\w'&-]+){0,${max}}`;
const rule = (kind, source) => ({ kind, pattern: new RegExp(source, 'g') });

const RULES = [
  // "account number is 1001", "card ending in 4111", "loan 4417"
  rule('id', `\\b${LABEL}\\b${links(ID_LINK)}${START}${NUMBER}`),
  // "my account number at the bank is 1001", "the card I use ends with 4111"
  rule('id', `\\b${LABEL} (?:numbers?|no|id|ref|reference)${words(6)}(?: (?:is|are|was)|:)${POINT}${START}${NUMBER}`),
  rule('id', `\\b${LABEL}${words(4)} (?:ending|ends?|begins?|starts?) (?:in |with )?${START}${NUMBER}`),
  rule('id', `\\blast 4(?: digits)?\\b${links(ID_LINK)}${START}${NUMBER}`),
  // "1001 is my account"
  rule('id', `${START}${NUMBER}(?: is| =|,| \\()(?: ?${OWN})?${words(2)} ?\\b(?:${LABEL}|checking|savings)\\b(?: (?:number|no|id))?(?=[),.]|$| (?:and|at|with|for)\\b)`),
  // "balance is 1200", "the balance on my card this month is 1200"
  rule('balance', `\\b(?:balances?|overdrawn|in the red)\\b${links(MONEY_LINK)}${START}${NUMBER}`),
  rule('balance', `\\bbalances?${words(8)} ?${BE}${links(MONEY_LINK)}${START}${NUMBER}`),
  rule('money', `${START}${NUMBER}(?: (?:is|was))?(?: ${OWN})?${words(1)} balance\\b(?! (?:sheet|beam|transfer))`),
  // "savings: 3,200", "my account has 950 left"
  rule('held', `\\b(?:${HOLDING}|${DEBT})\\b(?! of\\b)${links(MONEY_LINK, 6)}${START}${NUMBER}`),
  // "there is 3,200 in my savings", "I have 950 left in checking"
  rule('held', `\\b(?:have|has|had|got|is|are|there's|i've|we've|only|still|keep|hold|left with)${words(3)} ${START}${NUMBER}${words(3)} (?:in|on|across)(?: ${OWN})?${words(2)} ${HOLDING}\\b`),
  rule('held', `${START}${NUMBER}(?: dollars)? (?:left|remaining|available|sitting|saved)${words(2)} (?:in|on|across)(?: ${OWN})?${words(2)} ${HOLDING}\\b`),
  rule('money', `${START}${NUMBER}(?: dollars)? is (?:in|on)(?: ${OWN})?${words(2)} ${HOLDING}\\b`),
  // "I owe 18,443 on my car loan", "9,000 to pay on the loan"
  rule('held', `\\b(?:owe|owes|owed|owing)\\b${words(4)} ${START}${NUMBER}${words(6)} ${DEBT}\\b`),
  rule('held', `${START}${NUMBER}(?: dollars)? (?:left|remaining|outstanding|owing|owed|due|to go|to pay|to repay)${words(3)} (?:on|of)${words(3)} ${DEBT}\\b`),
];

const MONEY_AFTER = /^(?: (?:dollars?|usd|left|remaining|available|outstanding|owing|in|on|as|this|today|now|right|and|but|after|before|at)\b|\s*(?:[),.;!?|]|$))/;

function digitCount(number) {
  return number.replace(/\.\d+$/, '').replace(/\D/g, '').length;
}

function counts(kind, number, before, after) {
  const written = /[$€£]|,\d{3}|\.\d{2}$/.test(number) || /^ (?:dollars?|usd)\b/.test(after);
  if (kind === 'balance') return written || digitCount(number) >= 2;
  if (kind === 'money') return written;
  // "in 2026", "since 2019" or "by all accounts, 2025" is a date, but "ending in 2019" is not.
  const year = /^(?:19|20)\d{2}$/.test(number.trim());
  if (year && /(?:\b(?:in|since|from|until|of)|,)\s*$/.test(before) && !/\b(?:ending|ends?|begins?|starts?|starting) in\s*$/.test(before)) {
    return false;
  }
  if (kind === 'id') return digitCount(number) >= 3;
  return written || (digitCount(number) >= 3 && MONEY_AFTER.test(after));
}

function sentences(text) {
  const plain = text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/[\u2018\u2019]/g, "'").toLowerCase()
    .replace(/\b(acct|a\/c|no|nr|num|ref)\./g, '$1')
    // A label alone at the end of a line belongs to the number on the next line.
    .replace(/\b(accounts?|acct|cards?|loans?|numbers?|no|balance|checking|savings|is)[ \t]*[:=]?[ \t]*\n\s*/g, '$1: ')
    .replace(WORD_NUMBER, wordsToNumber)
    .replace(/(\d+(?:\.\d+)?) ?k\b/g, (_, n) => `$${Math.round(Number(n) * 1000)}`)
    .replace(/\$\s*\$/g, '$');
  return plain.split(/[.?!;]+(?:\s+|$)|\n+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** True when the text gives an account, loan or card number, or the money in or owed on an account. */
export function hasAccountData(text) {
  const raw = String(text ?? '');
  if (CARD_NUMBER.test(raw) || IBAN.test(raw) || ACCOUNT_CODE.test(raw)) return true;
  return sentences(raw).some((sentence) => RULES.some(({ kind, pattern }) => {
    for (const match of sentence.matchAll(pattern)) {
      const at = match.index + match[0].indexOf(match.groups.n);
      const end = at + match.groups.n.length;
      if (counts(kind, match.groups.n, sentence.slice(0, at), sentence.slice(end))) return true;
    }
    return false;
  }));
}
