// plugins/viewonce.js - ESM Version
import { fileURLToPath } from 'url';
import { cmd } from '../command.js';
import config from '../config.js';
import { downloadMediaMessage } from "@whiskeysockets/baileys";

const __filename = fileURLToPath(import.meta.url);

// ==================== VV COMMAND ====================
cmd({
    pattern: "vv",
    alias: ["viewonce", 'retrive'],
    react: '🐳',
    desc: "Owner Only - retrieve quoted message back to user",
    category: "owner",
    filename: __filename
}, async (client, message, m, { 
    from, 
    isCreator,
    userConfig
}) => {
    try {
        if (!isCreator) {
            return await client.sendMessage(from, {
                text: "*📛 This is an owner command.*"
            }, { quoted: message });
        }

        const DESCRIPTION = userConfig?.DESCRIPTION || config.DESCRIPTION || "";

        if (!m.quoted) {
            return await client.sendMessage(from, {
                text: "*🍁 Please reply to a view once message!*"
            }, { quoted: message });
        }

        // ── 1) Unwrap the message to get the actual view-once container ──
        //    Handles: direct message, quoted message, and all view-once variants
        const ctx = message?.message?.extendedTextMessage?.contextInfo
                 || message?.message?.imageMessage?.contextInfo
                 || message?.message?.videoMessage?.contextInfo
                 || message?.message?.documentMessage?.contextInfo;
        const quoted = ctx?.quotedMessage || null;

        // Pick source: quoted message (reply) takes priority, else the incoming msg
        const source = quoted || message?.message;
        if (!source) {
            return await client.sendMessage(from, {
                text: "*❌ Could not read the replied message.*"
            }, { quoted: message });
        }

        // ── 2) Unwrap view-once wrappers (V2 > V2Extension > V1) ──
        const inner =
            source.viewOnceMessageV2?.message ||
            source.viewOnceMessageV2Extension?.message ||
            source.viewOnceMessage?.message ||
            source;

        if (!inner) {
            return await client.sendMessage(from, {
                text: "*❌ Could not unwrap view once message.*"
            }, { quoted: message });
        }

        // ── 3) Detect media type ──
        const mediaKey =
            inner.imageMessage ? "imageMessage" :
            inner.videoMessage ? "videoMessage" :
            inner.audioMessage ? "audioMessage" :
            inner.documentMessage ? "documentMessage" :
            null;

        if (!mediaKey) {
            return await client.sendMessage(from, {
                text: "❌ Only image, video, audio and document view once messages are supported"
            }, { quoted: message });
        }

        const media = inner[mediaKey];
        const caption =
            media.caption ||
            inner.imageMessage?.caption ||
            inner.videoMessage?.caption ||
            undefined;

        // ── 4) Build a valid key + message pair for downloadMediaMessage ──
        const downloadKey = ctx?.stanzaId
            ? {
                remoteJid: message.key.remoteJid,
                fromMe: ctx.participant
                    ? ctx.participant === (message.key.participant || message.key.remoteJid)
                    : message.key.fromMe,
                id: ctx.stanzaId,
                participant: ctx.participant,
              }
            : message.key;

        const downloadMessage = { [mediaKey]: media };

        // ── 5) Download buffer ──
        const buffer = await downloadMediaMessage(
            { key: downloadKey, message: downloadMessage },
            "buffer",
            {},
            {
                logger: client.logger,
                reuploadRequest: client.updateMediaMessage,
            }
        );

        if (!buffer) {
            return await client.sendMessage(from, {
                text: "❌ Failed to download view once media."
            }, { quoted: message });
        }

        const options = { quoted: message };
        let messageContent = {};

        // ── 6) Build outgoing content ──
        switch (mediaKey) {
            case "imageMessage":
                messageContent = {
                    image: buffer,
                    caption: caption ? `${caption}\n\n> ${DESCRIPTION}` : `> ${DESCRIPTION}`,
                    mimetype: media.mimetype || "image/jpeg"
                };
                break;
            case "videoMessage":
                messageContent = {
                    video: buffer,
                    caption: caption ? `${caption}\n\n> ${DESCRIPTION}` : `> ${DESCRIPTION}`,
                    mimetype: media.mimetype || "video/mp4",
                    gifPlayback: media.gifPlayback || false
                };
                break;
            case "audioMessage":
                messageContent = {
                    audio: buffer,
                    mimetype: media.mimetype || "audio/mp4",
                    ptt: media.ptt || false
                };
                break;
            case "documentMessage":
                messageContent = {
                    document: buffer,
                    mimetype: media.mimetype || "application/octet-stream",
                    fileName: media.fileName || "file",
                    caption: caption ? `${caption}\n\n> ${DESCRIPTION}` : `> ${DESCRIPTION}`
                };
                break;
        }

        await client.sendMessage(from, messageContent, options);
    } catch (error) {
        console.error("vv Error:", error);
        await client.sendMessage(from, {
            text: "❌ Error fetching vv message:\n" + error.message
        }, { quoted: message });
    }
});
