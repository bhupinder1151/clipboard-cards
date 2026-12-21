// Generated with AI for personal use.
// Do NOT upload to extensions.gnome.org (EGO) unless you understand JavaScript
// and can maintain this code.

export const ContentType = {
    TEXT: 'text',
    LINK: 'link',
    IMAGE: 'image',
    CODE: 'code',
    COLOR: 'color',
};

// Enough to recognise the content without slowing down on huge entries
const INSPECTED_LENGTH = 2000;

const LINK = /^(https?:\/\/|www\.)[^\s/]+\.?[^\s]*$/i;
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/i;

const COMMAND = /^(\$ |#!\/|(sudo|git|npm|npx|yarn|pnpm|docker|kubectl|apt|apt-get|dnf|pip|pip3|curl|wget|ssh|chmod|systemctl) [\w./-])/;
const MARKUP = /^<([a-z][\w-]*)(\s[^>]*)?>[^]*<\/\1>$|^<(\?xml|!doctype)\b/i;
const CODE_SIGNS = [
    /[;{}]\s*$/m,
    /^\s*[}\])]+[;,]?\s*$/m,
    /=>|===|!==|&&|\|\||::|->/,
    /^\s*(const|let|var|function|class|import|export|from|def|return|public|private|static|void|int|func|fn|package|using|#include|#define)\b.*[({;:='"<]/m,
    /^\s*(if|for|while|switch|elif|else if)\b.*[({:]\s*$/m,
    /\w+\([^)]*\)\s*[;{]/,
    /^\s*"[\w-]+"\s*:/m,
    /^\s*(select\b.+\bfrom|insert into|update \w+ set|create table)\b/im,
];

export function detectContentType(entry) {
    if (entry.isImage()) return ContentType.IMAGE;

    const text = entry.getStringValue().slice(0, INSPECTED_LENGTH).trim();

    if (LINK.test(text)) return ContentType.LINK;
    if (HEX_COLOR.test(text) || RGB_COLOR.test(text)) return ContentType.COLOR;
    if (COMMAND.test(text) || MARKUP.test(text)) return ContentType.CODE;

    // One sign can appear in ordinary writing, two rarely do
    const signs = CODE_SIGNS.filter(sign => sign.test(text)).length;
    return signs >= 2 ? ContentType.CODE : ContentType.TEXT;
}
