import { cmd } from "../command.js";
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Channel ki posts fetch karo (alag Baileys versions ke liye dono tareeqe)
const fetchPosts = async (conn, jid, count = 100) => {
    try {
        return await conn.newsletterFetchMessages(jid, count);
    } catch {
        return await conn.newsletterFetchMessages('jid', jid, count);
    }
};

const BATCH_SIZE = 5;     // ek sath kitni posts delete hon
const BATCH_DELAY = 800;  // har batch ke baad gap (ms)
const MAX_ROUNDS = 50;    // max 50 x 100 = 5000 posts

// ================== CHANNEL WIPE (FAST DELETE ALL) ====================
cmd({
    pattern: "cwipe",
    alias: ["cdeleteeverything", "cdelfast", "cwipeall"],
    desc: "Fast delete ALL posts of your channel",
    category: "channel",
    react: "🧹",
    filename: __filename
}, async (conn, mek, m, {
    from,
    isCreator,
    args,
    reply
}) => {
    try {
        if (!isCreator) return reply('❌ Only the bot creator can use this command!');

        const channelJid = (m.chat && m.chat.endsWith('@newsletter'))
            ? m.chat
            : args.find(a => a.endsWith('@newsletter'));

        if (!channelJid) {
            return reply('❌ Channel JID missing!\n\nUsage:\n.cwipe 1203xxxx@newsletter confirm');
        }

        if (!args.includes('confirm')) {
            return reply(`⚠️ Channel ki SARI posts delete ho jayengi!\n\nContinue karne ke liye likhein:\n.cwipe ${channelJid} confirm`);
        }

        await reply('🧹 Saari posts delete ho rahi hain, please wait...');

        let deleted = 0;
        let failed = 0;
        const done = new Set();
        const failedIds = new Set();

        for (let round = 0; round < MAX_ROUNDS; round++) {
            const posts = await fetchPosts(conn, channelJid, 100);
            if (!posts || posts.length === 0) break;

            // Sirf wo posts lo jo abhi tak delete nahi hui / fail nahi hui
            const ids = posts
                .map(p => p.server_id || p.id || p.key?.id)
                .filter(id => id && !done.has(id) && !failedIds.has(id));

            if (ids.length === 0) break;

            // Batch mein delete karo (ek sath BATCH_SIZE posts)
            for (let i = 0; i < ids.length; i += BATCH_SIZE) {
                const batch = ids.slice(i, i + BATCH_SIZE);

                const results = await Promise.allSettled(
                    batch.map(id =>
                        conn.sendMessage(channelJid, {
                            delete: { remoteJid: channelJid, fromMe: true, id }
                        })
                    )
                );

                results.forEach((r, idx) => {
                    if (r.status === 'fulfilled') {
                        deleted++;
                        done.add(batch[idx]);
                    } else {
                        failed++;
                        failedIds.add(batch[idx]);
                        console.error('Delete failed for', batch[idx], r.reason?.message);
                    }
                });

                await sleep(BATCH_DELAY);
            }
        }

        await reply(`✅ Done!\n\n🗑️ Deleted: ${deleted}\n❌ Failed: ${failed}`);

    } catch (err) {
        console.error(err);
        await reply('❌ Posts delete nahi ho sakin. Check karein ke bot channel ka owner/admin hai.');
    }
});
