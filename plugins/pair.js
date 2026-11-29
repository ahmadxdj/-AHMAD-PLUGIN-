// plugins/sreact.js — AHMAD
// Sticker Reaction — .sreact + .setsticker
// Adapted for AHMAD from a friend's sticker-reaction system.
//
// Usage:
//   Reply to any message, then:
//     .sreact        → the brand sticker reaction on that message
//     .setsticker    → (owner only) set THIS session's reaction sticker
//                       by replying to a sticker / photo / video
//     .setsticker reset → back to the default brand sticker
//     .autosreact on/off → (owner only) auto sticker on EVERY message
//                       (per-number toggle, saved in MongoDB userConfig)
//
// ─── MECHANISM ───
// A "sticker reaction" is NOT a reactionMessage and NOT a quoted
// or plain sticker (both of those render wrong). It is a normal
// stickerMessage relayed with a messageAssociation pointing at
// the target message:
//
//   messageContextInfo: { messageAssociation:
//     { associationType: 11, parentMessageKey: target.key } }
//
// WhatsApp renders an associated sticker attached to its parent
// message — the reaction effect.
//
// The sticker is prepared ONCE per socket (prepareWAMessageMedia
// uploads it to WhatsApp's servers) and the prepared proto is
// cached, so repeat reactions relay instantly with no re-upload.
// If a relay fails, that sticker's cache entry is dropped so the
// next attempt re-prepares it.
//
// Sticker: the AHMAD poster, converted to a 512×512
// sticker (assets/sreact/brand.webp).
import { cmd } from '../command.js';
import { getBotName } from '../lib/botName.js';
import { prepareWAMessageMedia, downloadMediaMessage } from '@whiskeysockets/baileys';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Sticker, StickerTypes } from 'wa-sticker-formatter';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const boxTop = '*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*';
const boxBottom = '*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*';
const footer = '*┇•* *_𝐏ᴏᴡᴇʀᴇᴅ ʙʏ ᴀʜᴍᴀᴅ_*';

const DIR = path.join(__dirname, '..', 'assets', 'sreact');
const BRAND_STICKER = 'brand.webp';

const bufferCache = new Map(); // file -> Buffer
function getSticker(file) {
    // `file` is either a name inside assets/sreact (the brand
    // default) or an ABSOLUTE path (a session's custom sticker
    // living in data/sreact) — the prepared cache keys on the
    // same string, so a re-set (new timestamped path) always
    // prepares fresh.
    const full = path.isAbsolute(file) ? file : path.join(DIR, file);
    if (!bufferCache.has(file)) bufferCache.set(file, fs.readFileSync(full));
    return bufferCache.get(file);
}

// ─── PER-SESSION CUSTOM STICKER (.setsticker) ───────────
// Every paired session keeps its OWN reaction sticker. The
// choice is a tiny map data/sreact-custom.json
// { botDigits: absoluteWebpPath }, the sticker files live in
// data/sreact/. Both .sreact and .autosreact resolve through
// resolveStickerFile(), so one set changes both.
// NOTE: data/ lives on the server's local disk — on Heroku it
// resets on dyno restart/redeploy and does not sync across
// servers. That is the design as sent, not a bug.
const CUSTOM_MAP_FILE = path.join(__dirname, '..', 'data', 'sreact-custom.json');
const CUSTOM_DIR = path.join(__dirname, '..', 'data', 'sreact');

function loadCustomMap() {
    try { return JSON.parse(fs.readFileSync(CUSTOM_MAP_FILE, 'utf8')); } catch { return {}; }
}
function saveCustomMap(map) {
    try { fs.writeFileSync(CUSTOM_MAP_FILE, JSON.stringify(map)); } catch (e) { console.error('[SetSticker] map save failed:', e.message); }
}

function resolveStickerFile(sock) {
    const botNum = numOf(sock && sock.user && sock.user.id);
    if (!botNum) return BRAND_STICKER;
    const entry = loadCustomMap()[botNum];
    if (entry && fs.existsSync(entry)) return entry;
    return BRAND_STICKER;
}

// Save a downloaded media buffer as this session's reaction
// sticker. Existing stickers are stored untouched (perfect
// fidelity, animation included); photos/videos are converted
// to a proper sticker first (wa-sticker-formatter, the same
// library plugins/sticker.js uses).
async function saveCustomSticker(botNum, buffer, isSticker) {
    let out = buffer;
    if (!isSticker) {
        out = await new Sticker(buffer, { type: StickerTypes.FULL }).toBuffer();
    }
    if (!out || out.length < 100) throw new Error('Sticker file adhoora mila');
    fs.mkdirSync(CUSTOM_DIR, { recursive: true });
    const file = path.join(CUSTOM_DIR, `${botNum}-${Date.now()}.webp`);
    fs.writeFileSync(file, out);
    const map = loadCustomMap();
    const old = map[botNum];
    map[botNum] = file;
    saveCustomMap(map);
    if (old && old !== file) { try { fs.unlinkSync(old); } catch {} }
    bufferCache.delete(file);
    return file;
}

function resetCustomSticker(botNum) {
    const map = loadCustomMap();
    const old = map[botNum];
    if (old) { try { fs.unlinkSync(old); } catch {} delete map[botNum]; saveCustomMap(map); }
    return !!old;
}

const preparedBySocket = new WeakMap(); // sock -> Map<file, Promise<stickerMessage>>
async function stickerReaction(sock, chat, targetKey, file) {
    let socketCache = preparedBySocket.get(sock);
    if (!socketCache) { socketCache = new Map(); preparedBySocket.set(sock, socketCache); }
    let prepared = socketCache.get(file);
    if (!prepared) {
        prepared = prepareWAMessageMedia(
            { sticker: getSticker(file) },
            { upload: sock.waUploadToServer }
        ).then((x) => x.stickerMessage);
        socketCache.set(file, prepared);
    }
    try {
        await sock.relayMessage(chat, {
            messageContextInfo: {
                messageAssociation: { associationType: 11, parentMessageKey: targetKey }
            },
            stickerMessage: await prepared
        }, {});
    } catch (e) {
        socketCache.delete(file);
        throw e;
    }
}

// Number part of a JID/LID with any ":device" suffix stripped —
// comparing raw digits() across a PN and a LID, or with a device
// suffix merged in, silently mismatches (that was a real bug here).
function numOf(jid) { return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, ''); }

// ─── .autosreact (auto sticker reaction) ──────────────────
// When AUTO_SREACT is on for a session, every regular incoming
// message gets that session's reaction sticker. Called from
// index.js handleMessage AFTER the banned-groups / MODE checks
// and AFTER the newsletter block, so banned groups, channels
// and statuses never reach it — the guards here are
// belt-and-braces. Never throws: a relay problem is swallowed
// so it can never break command handling. Returns true when a
// sticker was relayed, false otherwise (including "toggle off").
async function autoStickerReact(sock, msg, userConfig) {
    try {
        if (!(userConfig && (userConfig.AUTO_SREACT === true || userConfig.AUTO_SREACT === 'true'))) return false;
        if (!sock || !msg || !msg.key || !msg.key.id) return false;
        if (msg.message && msg.message.protocolMessage) return false;
        const jid = msg.key.remoteJid || '';
        if (!jid || jid === 'status@broadcast' || jid.includes('@newsletter')) return false;
        // Never react to the bot's own messages — its PN, its LID,
        // or a fromMe flag. (The relayed sticker itself is a fromMe
        // message, so this also prevents reaction loops.)
        if (msg.key.fromMe) return false;
        const botNums = [numOf(sock.user && sock.user.id), numOf(sock.user && sock.user.lid)].filter(Boolean);
        const senderNums = [msg.key.participant, msg.key.participantAlt, msg.key.remoteJidAlt].map(numOf).filter(Boolean);
        if (senderNums.some((n) => botNums.includes(n))) return false;
        // DM: the sender IS the remoteJid — if that is the bot
        // itself (its own message echoed back), skip it too.
        if (!jid.endsWith('@g.us') && botNums.includes(numOf(jid))) return false;
        await stickerReaction(sock, jid, { ...msg.key }, resolveStickerFile(sock));
        return true;
    } catch (e) {
        return false;
    }
}

cmd({
    pattern: 'sreact',
    alias: ['sr', 'stickerreact'],
    desc: 'React on a message with a sticker (reply + .sreact)',
    category: 'fun',
    react: '✅',
    use: '.sreact (kisi message ko reply kar ke)',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const { from, isGroup, reply, userConfig } = ctx;
    const botName = getBotName(userConfig);
    try {
        if (!m.quoted || !m.quoted.id) {
            return reply(
`${boxTop}
*┇•* ✅ *${botName} sᴛɪᴄᴋᴇʀ ʀᴇᴀᴄᴛɪᴏɴ*
*┇•*
*┇•* Kisi message ko reply kar ke *.sreact* likho
${footer}
${boxBottom}`
            );
        }
        const id = m.quoted.id;

        if (isGroup) {
            // Group quotes are reliable: contextInfo.participant IS the
            // author (AHMAD-MD exposes it as quoted.sender). fromMe only
            // when the author is this bot itself (matched against both
            // its PN and its LID).
            const participant = m.quoted.sender || null;
            const botNums = [numOf(conn.user && conn.user.id), numOf(conn.user && conn.user.lid)].filter(Boolean);
            const targetKey = { remoteJid: from, id, fromMe: !!participant && botNums.includes(numOf(participant)) };
            if (participant) targetKey.participant = participant;
            await stickerReaction(conn, from, targetKey, resolveStickerFile(conn));
        } else {
            // DM quotes are NOT reliable for authorship: WhatsApp sets
            // contextInfo.participant to the conversation partner even
            // for the bot's OWN messages. So relay BOTH fromMe variants
            // of the key — exactly one matches the real message and
            // renders; the other points at a message that does not
            // exist and is never shown anywhere.
            const stickerFile = resolveStickerFile(conn);
            await stickerReaction(conn, from, { remoteJid: from, id, fromMe: false }, stickerFile);
            await stickerReaction(conn, from, { remoteJid: from, id, fromMe: true }, stickerFile);
        }
    } catch (e) {
        console.error('[SReact] error:', e.message);
        try {
            await reply(
`${boxTop}
*┇•* ❌ *sᴛɪᴄᴋᴇʀ ʀᴇᴀᴄᴛɪᴏɴ ғᴀɪʟ ʜᴏ ɢᴀʏᴀ*
*┇•* Dobara koshish karo.
${footer}
${boxBottom}`
            );
        } catch {}
    }
});

// ─── .setsticker ────────────────────────────────────────
function unwrapQuoted(message, depth = 0) {
    if (!message || typeof message !== 'object' || depth > 4) return message;
    for (const wrap of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage']) {
        const inner = message[wrap] && message[wrap].message;
        if (inner) return unwrapQuoted(inner, depth + 1);
    }
    return message;
}

cmd({
    pattern: 'setsticker',
    desc: 'Set THIS session\'s sticker for .sreact (reply to a sticker/photo/video)',
    category: 'fun',
    react: '🖼️',
    use: '.setsticker (sticker/photo/video ko reply kar ke) / .setsticker reset',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const { from, reply, isOwner, q, userConfig } = ctx;
    const botName = getBotName(userConfig);
    try {
        if (!isOwner) {
            return reply(
`${boxTop}
*┇•* 🔒 *${botName}*
*┇•*
*┇•* 👑 Ye command sirf owner ke liye hai!
${footer}
${boxBottom}`
            );
        }
        const botNum = numOf(conn.user && conn.user.id);
        if (!botNum) {
            return reply(
`${boxTop}
*┇•* ❌ *sᴇssɪᴏɴ ᴘᴇʜᴄʜᴀɴɪ ɴᴀʜɪ ɢᴀʏɪ*
${footer}
${boxBottom}`
            );
        }

        if ((q || '').trim().toLowerCase() === 'reset') {
            const had = resetCustomSticker(botNum);
            return reply(
`${boxTop}
*┇•* 🖼️ *${botName} sᴛɪᴄᴋᴇʀ ʀᴇsᴇᴛ*
*┇•*
*┇•* ↩️ *sᴛᴀᴛᴜs:* ${had ? 'Custom sticker hata diya — default logo wapas' : 'Pehle se hi default logo chal raha tha'}
*┇•* ✨ *ᴜsᴇ:* .sreact ab brand logo se react karega
${footer}
${boxBottom}`
            );
        }

        if (!m.quoted || !m.quoted.id || !m.quoted.message) {
            return reply(
`${boxTop}
*┇•* ❌ *${botName}*
*┇•*
*┇•* Kisi sticker, photo ya video ko *reply* kar ke .setsticker likho.
*┇•* ↩️ Default par wapas: *.setsticker reset*
${footer}
${boxBottom}`
            );
        }
        const inner = unwrapQuoted(m.quoted.message);
        const isSticker = !!(inner && inner.stickerMessage);
        const isImage = !!(inner && inner.imageMessage);
        const isVideo = !!(inner && inner.videoMessage);
        if (!isSticker && !isImage && !isVideo) {
            return reply(
`${boxTop}
*┇•* ❌ *${botName}*
*┇•*
*┇•* Ye message sticker/photo/video nahi hai. Kisi sticker ko reply karo.
${footer}
${boxBottom}`
            );
        }
        const fakeMsg = {
            key: { remoteJid: from, id: m.quoted.id, participant: m.quoted.sender },
            message: m.quoted.message
        };
        const buffer = await downloadMediaMessage(fakeMsg, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage });
        await saveCustomSticker(botNum, buffer, isSticker);
        return reply(
`${boxTop}
*┇•* 🖼️ *${botName} sᴛɪᴄᴋᴇʀ sᴇᴛ*
*┇•*
*┇•* ✅ *sᴛᴀᴛᴜs:* Reaction sticker set ho gaya — sirf IS session ke liye
*┇•* ✨ *ᴜsᴇ:* .sreact ab isi sticker se react karega
*┇•* ↩️ *ʀᴇsᴇᴛ:* .setsticker reset — default logo wapas
${footer}
${boxBottom}`
        );
    } catch (e) {
        console.error('[SetSticker] error:', e.message);
        try {
            await reply(
`${boxTop}
*┇•* ❌ *sᴛɪᴄᴋᴇʀ sᴇᴛ ɴᴀʜɪ ʜᴏ sᴀᴋᴀ:* ${e.message}
${footer}
${boxBottom}`
            );
        } catch {}
    }
});

// ─── .autosreact ────────────────────────────────────────
// Owner-only toggle. ON = every regular incoming message
// (groups + DMs, including command messages) gets the session's
// reaction sticker automatically. Saved in MongoDB userConfig
// (AUTO_SREACT, same pattern as BOT_NAME) — survives restarts.
// The toggle is PER NUMBER: each paired bot session has its own
// config doc, so an owner turns it on for their own number.
cmd({
    pattern: 'autosreact',
    alias: ['autosr', 'autostickerreact'],
    desc: 'Auto sticker reaction on every message (owner only)',
    category: 'fun',
    react: '✅',
    use: '.autosreact on / off',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const { reply, isOwner, q, userConfig, sanitizedNumber, updateUserConfig } = ctx;
    const botName = getBotName(userConfig);
    const isOn = () => userConfig.AUTO_SREACT === true || userConfig.AUTO_SREACT === 'true';
    try {
        if (!isOwner) {
            return reply(
`${boxTop}
*┇•* 🔒 *${botName}*
*┇•*
*┇•* 👑 Ye command sirf owner ke liye hai!
${footer}
${boxBottom}`
            );
        }
        const arg = (q || '').trim().toLowerCase();
        if (arg === 'on' || arg === 'off') {
            const on = arg === 'on';
            userConfig.AUTO_SREACT = on;
            await updateUserConfig(sanitizedNumber, userConfig);
            return reply(
`${boxTop}
*┇•* ✅ *${botName} ᴀᴜᴛᴏ sᴛɪᴄᴋᴇʀ ʀᴇᴀᴄᴛɪᴏɴ*
*┇•*
*┇•* 🎛️ *sᴛᴀᴛᴜs:* ${on ? 'ON ✅' : 'OFF ⛔'}
*┇•* ${on ? 'Ab har message par sticker react hoga — group aur DM dono mein' : 'Auto sticker react band kar diya gaya'}
*┇•* ${on ? 'Band karne ke liye: *.autosreact off*' : 'Chalane ke liye: *.autosreact on*'}
${footer}
${boxBottom}`
            );
        }
        return reply(
`${boxTop}
*┇•* ✅ *${botName} ᴀᴜᴛᴏ sᴛɪᴄᴋᴇʀ ʀᴇᴀᴄᴛɪᴏɴ*
*┇•*
*┇•* 🎛️ *sᴛᴀᴛᴜs:* ${isOn() ? 'ON ✅' : 'OFF ⛔'}
*┇•*
*┇•* ✏️ *ᴜsᴇ:* *.autosreact on* — auto react chalao
*┇•* ✏️ *ᴜsᴇ:* *.autosreact off* — auto react band karo
${footer}
${boxBottom}`
            );
        }
    } catch (e) {
        console.error('[AutoSReact] error:', e.message);
        try {
            await reply(
`${boxTop}
*┇•* ❌ *ᴀᴜᴛᴏ sᴛɪᴄᴋᴇʀ ʀᴇᴀᴄᴛɪᴏɴ ғᴀɪʟ ʜᴏ ɢᴀʏᴀ*
*┇•* Dobara koshish karo.
${footer}
${boxBottom}`
            );
        } catch {}
    }
});

// Shared with the auto-reaction hook in index.js — it relays
// through this same function, so manual and auto reactions share
// the per-socket prepared-sticker cache.
export { stickerReaction, autoStickerReact, BRAND_STICKER, resolveStickerFile, saveCustomSticker, resetCustomSticker };
export default { stickerReaction, autoStickerReact, BRAND_STICKER, resolveStickerFile, saveCustomSticker, resetCustomSticker };
