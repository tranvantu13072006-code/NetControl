import { readFileSync } from 'node:fs';
import { checkPrincipal } from './principal.js';


// Preserved 46-entry historical source baseline. Main policy guidance is
// composed separately from the approval record; pending policies are not loaded.
const catalog = JSON.parse(readFileSync(new URL('./kb/baseline.v1.json', import.meta.url), 'utf8')).entries;

export const normalize = text => String(text).normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const stopWords = new Set(('a ai anh ban bao ben biet bot cac cai can cho chi co cua da dang day de den di do duoc em gi gioi hay he hoi khi khong la lai lam len ly ma minh mot nao neu nhu nhung o phai phong roi se tai thi toi trong tu va vay ve voi xin').split(' '));
const terms = text => normalize(text).split(' ').filter(term => term.length > 1 && !stopWords.has(term));
const uniqueTerms = text => [...new Set(terms(text))];

function nearToken(left, right) {
  if (left === right) return 1;
  if (Math.min(left.length, right.length) < 4 || Math.abs(left.length - right.length) > 1) return 0;
  if (left.length === right.length) {
    const differences = [];
    for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) differences.push(index);
    if (differences.length === 1) return .65;
    if (differences.length === 2 && differences[1] === differences[0] + 1 &&
      left[differences[0]] === right[differences[1]] && left[differences[1]] === right[differences[0]]) return .65;
    return 0;
  }
  const shorter = left.length < right.length ? left : right;
  const longer = left.length > right.length ? left : right;
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index++;
  return shorter.slice(index) === longer.slice(index + 1) ? .65 : 0;
}

export function knowledgeFor(principal) {
  checkPrincipal(principal);
  return catalog.filter(item => item.enabled && item.audience.includes(principal.role) &&
    item.capabilities.every(permission => principal.permissions.includes(permission)));
}

export function retrieveKnowledge(principal, text, { limit = 3 } = {}) {
  const documents = knowledgeFor(principal).map(item => ({
    item,
    title: uniqueTerms(item.title),
    aliases: uniqueTerms(item.aliases.join(' ')),
    body: terms(item.content),
  }));
  const query = uniqueTerms(text);
  if (!query.length || !documents.length) return [];
  const allTerms = documents.map(document => new Set([...document.title, ...document.aliases, ...document.body]));
  const frequency = new Map();
  for (const vocabulary of allTerms) for (const token of vocabulary) frequency.set(token, (frequency.get(token) ?? 0) + 1);
  const idf = token => Math.log(1 + (documents.length + .5) / ((frequency.get(token) ?? 0) + .5));
  const averageLength = documents.reduce((total, document) => total + document.body.length, 0) / documents.length;
  const queryWeight = query.reduce((sum, token) => sum + idf(token), 0);
  const scored = documents.map(document => {
    let score = 0;
    let matchedWeight = 0;
    let exactWeight = 0;
    for (const token of query) {
      const titleMatch = Math.max(0, ...document.title.map(candidate => nearToken(token, candidate)));
      const aliasMatch = Math.max(0, ...document.aliases.map(candidate => nearToken(token, candidate)));
      const bodyCount = document.body.filter(candidate => candidate === token).length;
      const bodyMatch = bodyCount * 2.2 / (bodyCount + 1.2 * (.25 + .75 * document.body.length / averageLength));
      const strongest = Math.max(titleMatch, aliasMatch, bodyCount ? 1 : 0);
      if (strongest === 1) exactWeight += idf(token);
      matchedWeight += idf(token) * strongest;
      score += idf(token) * (titleMatch * 2.5 + aliasMatch * 1.8 + bodyMatch);
    }
    const coverage = matchedWeight / queryWeight;
    return { ...document.item, score: Number((score * coverage).toFixed(4)), coverage, exactCoverage: exactWeight / queryWeight };
  });
  return scored.filter(item => item.coverage >= .32 && item.exactCoverage >= .23 && item.score >= 1.2)
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, Math.max(0, Math.min(5, Math.floor(limit))))
    .map(({ id, title, content, source, score }) => ({ id, title, content, source, score }));
}

