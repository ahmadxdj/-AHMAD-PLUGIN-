import { cmd } from "../command.js";
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);

// Channel ki posts fetch karo (alag Baileys versions ke liye dono tareeqe)
const fetchPosts = async (conn, jid, count = 100) => {
    try {
        return await conn.newsletterFetchMessages(jid, count);
    } catch {
        return await conn.newsletterFetchMessages('jid', jid, count);
    }
};

// Quoted post ki ID se channel ka server_id dhoondo
const findServerId = async (conn, channelJid, quotedId) => {
    // Agar ID pehle se numeric (server_id) hai to wahi use karo
    if (/^\d+$/.test(String(quotedId))) return String(quotedId);

    const posts = await fetchPosts(conn, channelJid, 100);
    for (const p of posts || []) {
        const ids = [p.id, p.server_id, p.key?.id, p.message?.key?.id].filter(Boolean).map(String);
        if (ids.includes(String(quotedId))) {
            return String(p.server_id || p.id || p.key?.id);
        }
    }
    return null;
};

// ================== CHANNEL SINGLE POST DELETE ====================
// Use: channel ki post par reply karke  .cdel
cmd({
    pattern: "cdel",
    alias: ["cdelete", "cpostdel", "delpost"],
    desc: "Reply to a channel post to delete it",
    category: "channel",
    react: "🗑️",
    filename: __filename
}, async (conn, mek, m, {
    from,
    isCreator,
    args,
    reply
}) => {
    try {
        if (!isCreator) return reply('❌ Only the bot creator can use this command!');

        // Channel JID: channel ke andar ho to m.chat, warna args se
        const channelJid = (m.chat && m.chat.endsWith('@newsletter'))
            ? m.chat
            : args.find(a => a.endsWith('@newsletter'));

        if (!channelJid) {
            return reply('❌ Ye command channel ke andar use karein, ya JID dein:\n.cdel 1203xxxx@newsletter (post par reply karke)');
        }

        // Post ki ID: reply se ya direct number se
        const quotedId = m.quoted?.id || args.find(a => /^\d+$/.test(a));
        if (!quotedId) return reply('❌ Jis post ko delete karna hai us par reply karke .cdel likhein!');

        const serverId = await findServerId(conn, channelJid, quotedId);
        if (!serverId) return reply('❌ Ye post channel ki recent posts mein nahi mili.');

        const key = {
            remoteJid: channelJid,
            fromMe: true,
            id: serverId
        };

        await conn.sendMessage(channelJid, { delete: key });
        await reply('✅ Post delete ho gayi!');

    } catch (err) {
        console.error(err);
        await reply('❌ Post delete nahi ho saki. Check karein ke bot channel ka owner/admin hai.');
    }
});
