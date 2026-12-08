import { fileURLToPath } from 'url';
import { cmd } from '../command.js';

const __filename = fileURLToPath(import.meta.url);

function parseChannelId(link) {
    if (!link) return "";
    const m1 = link.match(/whatsapp\.com\/channel\/([0-9]+)/);
    if (m1) return m1[1];
    if (/^[0-9]+@newsletter$/.test(link)) return link.split("@")[0];
    if (/^[0-9]{10,}$/.test(link)) return link;
    return "";
}

async function resolveChannelId(conn, link) {
    const direct = parseChannelId(link);
    if (direct) return direct;
    const m2 = link.match(/whatsapp\.com\/channel\/([A-Za-z0-9]+)/);
    if (!m2) return "";
    try {
        const meta = await conn.newsletterMetadata("invite", m2[1]);
        if (meta && meta.id) return meta.id.split("@")[0];
    } catch (e) {}
    return "";
}

cmd({
    pattern: "setchannel",
    alias: ["addchannel", "setch"],
    desc: "Save your own WhatsApp channel link. Bot will react to that channel while connected.",
    category: "settings",
    react: "📢",
    filename: __filename
},
async (conn, mek, m, { from, reply, isCreator, args, updateUserConfig, userConfig, sanitizedNumber }) => {
    const firstSetup = from && !from.endsWith("@g.us") && !(Array.isArray(userConfig.MY_CHANNELS) && userConfig.MY_CHANNELS.length);
    if (!isCreator && !firstSetup) {
        return reply("*📛 ᴛʜɪs ɪs ᴀɴ ᴏᴡɴᴇʀ ᴄᴏᴍᴍᴀɴᴅ.*");
    }
    const link = (args[0] || "").trim();
    if (!link) {
        return reply("📌 *Usage:* .setchannel https://whatsapp.com/channel/120363427280163261");
    }
    const chId = await resolveChannelId(conn, link);
    if (!chId) {
        return reply("❌ Sahi channel link dein.");
    }
    const chJid = chId + "@newsletter";
    const oldList = Array.isArray(userConfig.MY_CHANNELS) ? userConfig.MY_CHANNELS : [];
    const newList = oldList.includes(chJid) ? oldList : [...oldList, chJid];
    userConfig.MY_CHANNELS = newList;
    await updateUserConfig(sanitizedNumber, userConfig);
    try {
        await conn.newsletterFollow(chJid);
    } catch (e) {}
    await reply(`✅ *Channel save ho gaya:*\n${chJid}\n\nJab tak bot connect rahega, is channel par react jata rahega.`);
});

cmd({
    pattern: "mychannel",
    alias: ["mychannel", "mych"],
    desc: "Show your saved channels for auto react.",
    category: "settings",
    react: "📢",
    filename: __filename
},
async (conn, mek, m, { from, reply, userConfig }) => {
    const list = Array.isArray(userConfig.MY_CHANNELS) ? userConfig.MY_CHANNELS : [];
    if (!list.length) {
        return reply("❌ Koi channel save nahi hai.\n*Usage:* .setchannel <channel link>");
    }
    await reply(`📢 *Aap ke channels:*\n${list.join("\n")}`);
});

cmd({
    pattern: "delchannel",
    alias: ["delchannel", "removechannel"],
    desc: "Remove your saved channel. React will stop.",
    category: "settings",
    react: "🗑️",
    filename: __filename
},
async (conn, mek, m, { from, reply, isCreator, updateUserConfig, userConfig, sanitizedNumber }) => {
    if (!isCreator) {
        return reply("*📛 ᴛʜɪs ɪs ᴀɴ ᴏᴡɴᴇʀ ᴄᴏᴍᴍᴀɴᴅ.*");
    }
    userConfig.MY_CHANNELS = [];
    await updateUserConfig(sanitizedNumber, userConfig);
    await reply("✅ *Aap ka channel remove ho gaya, react band ho jayega.*");
});

cmd({
    pattern: "setreact",
    alias: ["setreact", "setchreact"],
    desc: "Set your own custom emojis for channel auto react. Saved in MongoDB.",
    category: "settings",
    react: "❤️",
    filename: __filename
},
async (conn, mek, m, { from, reply, isCreator, args, updateUserConfig, userConfig, sanitizedNumber }) => {
    const firstSetup = from && !from.endsWith("@g.us") && !(Array.isArray(userConfig.MY_CHANNELS) && userConfig.MY_CHANNELS.length);
    if (!isCreator && !firstSetup) {
        return reply("*📛 ᴛʜɪs ɪs ᴀɴ ᴏᴡɴᴇʀ ᴄᴏᴍᴍᴀɴᴅ.*");
    }
    if (!args.length) {
        const cur = Array.isArray(userConfig.CHANNEL_REACT_EMOJIS) && userConfig.CHANNEL_REACT_EMOJIS.length > 0 ? userConfig.CHANNEL_REACT_EMOJIS.join(" ") : "default list";
        return reply(`📢 *Current channel reacts:* ${cur}\n\n*Usage:* .setreact ❤️ 🔥 👍`);
    }
    const emojis = args.slice(0, 20);
    userConfig.CHANNEL_REACT_EMOJIS = emojis;
    await updateUserConfig(sanitizedNumber, userConfig);
    await reply(`✅ *Channel reacts save ho gaye:*\n${emojis.join(" ")}`);
});
