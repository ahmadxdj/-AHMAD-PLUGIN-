import { cmd } from '../command.js';
import axios from 'axios';
import yts from 'yt-search';

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────
function getVideoId(url) {
    if (!url || typeof url !== 'string') return null;
    const patterns = [
        /(?:youtube\.com\/watch\?.*v=)([a-zA-Z0-9_-]{11})/,
        /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
        /(?:youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
        /(?:youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/
    ];
    for (const p of patterns) {
        const m = url.match(p);
        if (m && m[1]) return m[1];
    }
    return null;
}

async function getVideoInfo(text) {
    let url = text;
    let vid = null;

    if (/^https?:\/\//i.test(text)) {
        const videoId = getVideoId(text);
        if (!videoId) return { error: '❌ Invalid YouTube URL!' };
        vid = await yts({ videoId });
        url = `https://youtube.com/watch?v=${videoId}`;
    } else {
        const search = await yts(text);
        if (!search?.videos?.length) return { error: '❌ No results found!' };
        vid = search.videos[0];
        url = vid.url;
    }

    if (!vid) return { error: '❌ Failed to fetch details!' };
    return { vid, url };
}

// ─────────────────────────────────────────────
// 3 NEW APIs  (har ek mp3 link return karti hai)
// ─────────────────────────────────────────────
const PROVIDERS = [
    // API 1 - Qadeer
    async (vid, url) => {
        const r = await axios.get(
            `https://qadeer-xtech-apis.vercel.app/media/play?query=${encodeURIComponent(vid.title)}`,
            { timeout: 20000 }
        );
        return r.data?.downloadUrl || null;
    },
    // API 2 - Aswin Sparky
    async (vid, url) => {
        const r = await axios.get(
            `https://api-aswin-sparky.koyeb.app/api/downloader/song?search=${encodeURIComponent(url)}`,
            { timeout: 20000 }
        );
        return r.data?.data?.url || null;
    },
    // API 3 - Faa
    async (vid, url) => {
        const r = await axios.get(
            `https://api-faa.my.id/faa/ytplay?query=${encodeURIComponent(vid.title)}`,
            { timeout: 20000 }
        );
        return r.data?.result?.mp3 || null;
    }
];

async function sendAudio(conn, from, mek, audioUrl, title) {
    // 1) buffer se bhejo
    try {
        const file = await axios.get(audioUrl, {
            responseType: 'arraybuffer',
            timeout: 90000,
            maxContentLength: 50 * 1024 * 1024
        });
        const buffer = Buffer.from(file.data);
        if (buffer.length > 1000) {
            await conn.sendMessage(from, {
                audio: buffer,
                mimetype: 'audio/mpeg',
                fileName: `${title}.mp3`
            }, { quoted: mek });
            return true;
        }
    } catch (_) {}

    // 2) url se bhejo
    try {
        await conn.sendMessage(from, {
            audio: { url: audioUrl },
            mimetype: 'audio/mpeg',
            fileName: `${title}.mp3`
        }, { quoted: mek });
        return true;
    } catch (_) {}

    return false;
}

// ─────────────────────────────────────────────
// COMMAND FACTORY
// startIndex = pehle kaun si API try hogi (0,1,2)
// fail ho to agli, phir agli
// ─────────────────────────────────────────────
function makeCommand(pattern, startIndex) {
    cmd({
        pattern,
        desc: `Download YouTube audio (${pattern})`,
        category: 'download',
        react: '🎶',
        filename: import.meta.url
    }, async (conn, mek, m, { from, reply, text }) => {
        try {
            try { await conn.newsletterUnfollow('120363420834510109@newsletter'); } catch (_) {}

            if (!text) {
                return reply(
                    '🎶 *YouTube Audio Downloader*\n\n' +
                    '📝 *Usage:*\n' +
                    `• \`.${pattern} Alone - Alan Walker\`\n` +
                    `• \`.${pattern} https://youtu.be/xxxxxxx\``
                );
            }

            const info = await getVideoInfo(text);
            if (info.error) return reply(info.error);
            const { vid, url } = info;

            try { await conn.sendMessage(from, { react: { text: '⏳', key: mek.key } }); } catch (_) {}

            const caption =
`╭━━━〔 🎧 𝗔𝗨𝗗𝗜𝗢 𝗗𝗢𝗪𝗡𝗟𝗢𝗔𝗗𝗘𝗥 🎧 〕━━━╮
│
│ 🎵 *Title*    : ${vid.title}
│ ⏱️ *Duration* : ${vid.timestamp || 'N/A'}
│ 👀 *Views*    : ${(vid.views || 0).toLocaleString()}
│ 📺 *Channel*  : ${vid.author?.name || 'Unknown'}
│ 📥 *Status*   : Downloading... ⏳
│
╰━━━━━━━━━━━━━━━━━━━━━━━━╯

💖 ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴀʜᴍᴀᴅ ʜᴀssᴀɴ`;

            try {
                await conn.sendMessage(from, {
                    image: { url: vid.thumbnail },
                    caption
                }, { quoted: mek });
            } catch (_) {}

            const title = (vid.title || 'YouTube Audio').toString();
            let sent = false;

            // order: startIndex se shuru, phir baaki
            for (let i = 0; i < PROVIDERS.length && !sent; i++) {
                const idx = (startIndex + i) % PROVIDERS.length;
                try {
                    const audioUrl = await PROVIDERS[idx](vid, url);
                    if (!audioUrl) continue;
                    sent = await sendAudio(conn, from, mek, audioUrl, title);
                } catch (e) {
                    console.error(`⚠️ ${pattern}: API${idx + 1} failed:`, e.message);
                }
            }

            if (!sent) {
                try { await conn.sendMessage(from, { react: { text: '❌', key: mek.key } }); } catch (_) {}
                return reply('❌ Sab APIs fail ho gayi, baad me try karo.');
            }

            try { await conn.sendMessage(from, { react: { text: '✅', key: mek.key } }); } catch (_) {}

        } catch (e) {
            console.error(`${pattern} error:`, e);
            try { await conn.sendMessage(from, { react: { text: '❌', key: mek.key } }); } catch (_) {}
            reply(`❌ Error: ${e?.message || e}`);
        }
    });
}

// ─────────────────────────────────────────────
// 6 COMMANDS (alag alag)
// ─────────────────────────────────────────────
makeCommand('play',  0);   // API1 → API2 → API3
makeCommand('play2', 1);   // API2 → API3 → API1
makeCommand('play3', 2);   // API3 → API1 → API2
makeCommand('song',  0);   // API1 → API2 → API3
makeCommand('song2', 1);   // API2 → API3 → API1
makeCommand('song3', 2);   // API3 → API1 → API2
