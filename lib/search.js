// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

/** @returns {(text: string) => boolean} whether a text matches what the user is searching for */
export function createMatcher(query, { regexSearch, caseSensitiveSearch }) {
    if (query === '') return () => true;

    if (regexSearch) {
        try {
            // 'm' so that ^ and $ match on every line of multiline content
            const regex = new RegExp(query, caseSensitiveSearch ? 'm' : 'mi');
            return text => regex.test(text);
        }
        catch {
            // Not a valid pattern (yet), e.g. while still typing: search for it literally
        }
    }

    if (caseSensitiveSearch) return text => text.includes(query);

    const lowerCaseQuery = query.toLowerCase();
    return text => text.toLowerCase().includes(lowerCaseQuery);
}
