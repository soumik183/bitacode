/**
 * fuzzy.ts — small, defensive fuzzy matcher for the slash palette and @ picker.
 *
 * Inspired by fzf's extended search: whitespace-separated terms are ANDed,
 * `^abc` anchors a prefix, `abc$` anchors a suffix, `'abc` is an exact
 * substring, and `!abc` negates a term. Plain terms use case-insensitive
 * subsequence matching with bonuses for contiguous runs, word boundaries and
 * exact substrings, so typing "gf" still finds "get_file" while "get" ranks
 * it above "git_edit".
 *
 * The matcher never throws and caps its work on pathological input.
 */
const MAX_TEXT_CHARS = 4_000;
const MAX_QUERY_CHARS = 200;
function wordBoundary(text, index) {
    if (index === 0)
        return true;
    const prev = text[index - 1];
    return prev === ' ' || prev === '_' || prev === '-' || prev === '/' || prev === '.' || prev === ':';
}
/** Score one plain term against one text. Returns null when it does not match. */
export function fuzzyScore(query, text) {
    if (typeof query !== 'string' || typeof text !== 'string')
        return null;
    const q = query.slice(0, MAX_QUERY_CHARS).toLowerCase();
    const t = text.slice(0, MAX_TEXT_CHARS).toLowerCase();
    if (!q)
        return { score: 0, indices: [] };
    if (q.length > t.length)
        return null;
    const direct = t.indexOf(q);
    if (direct >= 0) {
        const indices = [];
        for (let i = 0; i < q.length; i++)
            indices.push(direct + i);
        let score = 1_000 - direct * 2 + q.length * 10;
        if (direct === 0)
            score += 400;
        if (wordBoundary(t, direct))
            score += 120;
        return { score, indices };
    }
    const indices = [];
    let cursor = 0;
    let score = 0;
    let streak = 0;
    let gap = 0;
    for (const char of q) {
        const found = t.indexOf(char, cursor);
        if (found < 0)
            return null;
        if (found === cursor && indices.length > 0) {
            streak += 1;
            score += 20 + streak * 8;
        }
        else {
            streak = 0;
            gap = found - cursor;
            score += 8 - Math.min(gap, 8);
            if (wordBoundary(t, found))
                score += 30;
        }
        indices.push(found);
        cursor = found + 1;
    }
    // Prefer matches that start early and finish early.
    score -= indices[0] * 2;
    score -= Math.max(0, t.length - cursor) / 20;
    return { score, indices };
}
function parseTerms(query) {
    return query
        .slice(0, MAX_QUERY_CHARS)
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((raw) => {
        if (raw.startsWith('!') && raw.length > 1)
            return { kind: 'negate', value: raw.slice(1) };
        if (raw.startsWith("'") && raw.length > 1) {
            return { kind: raw.endsWith("'") && raw.length > 2 ? 'exact' : 'plain', value: raw.replace(/^'|'$/g, '') };
        }
        if (raw.startsWith('^') && raw.length > 1)
            return { kind: 'prefix', value: raw.slice(1) };
        if (raw.endsWith('$') && raw.length > 1)
            return { kind: 'suffix', value: raw.slice(0, -1) };
        return { kind: 'plain', value: raw };
    });
}
/** Match a full query (all terms) against one string. */
export function fuzzyMatch(query, text) {
    const terms = parseTerms(query);
    if (terms.length === 0)
        return { score: 0, indices: [] };
    const lower = text.slice(0, MAX_TEXT_CHARS).toLowerCase();
    let total = 0;
    const indices = new Set();
    for (const term of terms) {
        if (!term.value)
            continue;
        const needle = term.value.toLowerCase();
        if (term.kind === 'negate') {
            if (lower.includes(needle))
                return null;
            continue;
        }
        if (term.kind === 'exact') {
            const at = lower.indexOf(needle);
            if (at < 0)
                return null;
            for (let i = 0; i < needle.length; i++)
                indices.add(at + i);
            total += 600 + needle.length * 10;
            continue;
        }
        if (term.kind === 'prefix') {
            if (!lower.startsWith(needle))
                return null;
            for (let i = 0; i < needle.length; i++)
                indices.add(i);
            total += 800 + needle.length * 10;
            continue;
        }
        if (term.kind === 'suffix') {
            if (!lower.endsWith(needle))
                return null;
            for (let i = 0; i < needle.length; i++)
                indices.add(lower.length - needle.length + i);
            total += 700 + needle.length * 10;
            continue;
        }
        const match = fuzzyScore(needle, lower);
        if (!match)
            return null;
        total += match.score;
        for (const index of match.indices)
            indices.add(index);
    }
    return { score: total, indices: [...indices].sort((a, b) => a - b) };
}
/**
 * Filter and rank items by a query. `getText` supplies the primary label;
 * `getAlias` can add keywords/descriptions that influence ranking but are not
 * highlighted. Original order breaks score ties.
 */
export function fuzzyFilter(items, query, options) {
    const out = [];
    const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : items.length;
    for (let index = 0; index < items.length; index++) {
        const item = items[index];
        let text = '';
        try {
            text = options.getText(item) ?? '';
        }
        catch {
            text = '';
        }
        let best = fuzzyMatch(query, text);
        if (!best && options.getAlias) {
            let alias = '';
            try {
                alias = options.getAlias(item) ?? '';
            }
            catch {
                alias = '';
            }
            // Alias matches score lower so the visible label still wins ties.
            const aliasMatch = aliasTightMatch(query, alias);
            if (aliasMatch)
                best = { score: aliasMatch.score / 2, indices: [] };
        }
        if (best)
            out.push({ item, score: best.score, indices: best.indices, order: index });
    }
    out.sort((a, b) => {
        const diff = b.score - a.score;
        if (Math.abs(diff) > 0.001)
            return diff;
        return a.order - b.order;
    });
    return limit > 0 ? out.slice(0, limit) : out;
}
/**
 * Alias (keyword/description) matching is stricter than label matching: a
 * plain term must match inside ONE word, either as a contiguous substring
 * or as a subsequence finishing at that word's end. Loose cross-word
 * subsequences ("cfg" scattered over "code … findings … agent") would
 * otherwise pollute every palette search. Other term kinds keep the
 * whole-alias fuzzyMatch behaviour.
 */
function aliasTightMatch(query, alias) {
    const terms = parseTerms(query);
    if (terms.length === 1 && terms[0].kind === 'plain') {
        const needle = terms[0].value.toLowerCase();
        let best = null;
        for (const word of alias.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
            const match = fuzzyScore(needle, word);
            if (!match || match.indices.length === 0)
                continue;
            const endsAtWordEnd = match.indices[match.indices.length - 1] === word.length - 1;
            if (word.includes(needle) || endsAtWordEnd) {
                if (!best || match.score > best.score)
                    best = match;
            }
        }
        return best;
    }
    return fuzzyMatch(query, alias);
}
/** Render a label with matched characters wrapped in `[...]` for testing. */
export function highlightMatches(text, indices) {
    const set = new Set(indices);
    let out = '';
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (set.has(i))
            out += `[${char}]`;
        else
            out += char;
    }
    return out;
}
