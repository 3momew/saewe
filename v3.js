
const {
    Client,
    GatewayIntentBits,
    Events,
    PermissionsBitField
} = require('discord.js');

const { DisTube } = require('distube');

const { YouTubePlugin } = require('@distube/youtube');
const { SoundCloudPlugin } = require('@distube/soundcloud');
const { SpotifyPlugin } = require('@distube/spotify');
const { YtDlpPlugin } = require('@distube/yt-dlp');

const fs = require('fs');
const path = require('path');


const TOKENS_FILE = path.join(__dirname, 'tokens.json');

const VOLUME = 100;
const RECONNECT_INTERVAL = 15000;

const STOP_MESSAGE =
    '<:yeq:1586413437792166049>, ***The Song Skipped,*** *And the queue has ended*';

const ADD_EMOJI = '<:muice:1586413376110596228>';

const PLAY_COMMANDS = ['ش', 'شغل', 'p'];
const STOP_COMMANDS = ['س', 'وقف', 's'];


if (!fs.existsSync(TOKENS_FILE)) {
    process.exit(1);
}

let config;

try {
    config = JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf8'));
} catch {
    process.exit(1);
}

if (!Array.isArray(config.bots) || !config.bots.length) {
    process.exit(1);
}



function createBot(botConfig, index) {

    const { token, voiceChannelId } = botConfig;

    if (!token || !voiceChannelId) return;

    const client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
            GatewayIntentBits.GuildVoiceStates
        ]
    });
    

    const distube = new DisTube(client, {
        plugins: [
            new SoundCloudPlugin(),
            new SpotifyPlugin(),
            new YouTubePlugin(),
            new YtDlpPlugin({
                update: true
            })
        ]
    });

    let reconnecting = false;
    let voiceChannelCache = null;

    const lastRequestMessages = new Map();
    const manuallyStopped = new Set();


    distube.on('error', () => {});

    client.on('error', () => {});


    async function replyToMessage(message, content) {

        if (!message) return;

        try {
            await message.reply({
                content,
                allowedMentions: {
                    repliedUser: false
                }
            });
        } catch {
            try {
                await message.channel.send(content);
            } catch {}
        }
    }

    
    async function getVoiceChannel(guild = null) {

        let channel =
            guild?.channels.cache.get(voiceChannelId) ||
            client.channels.cache.get(voiceChannelId) ||
            voiceChannelCache;

        if (!channel) {
            channel = await client.channels.fetch(voiceChannelId);
        }

        if (!channel || !channel.isVoiceBased()) {
            throw new Error('Invalid voice channel');
        }

        voiceChannelCache = channel;

        return channel;
    }


    async function connectVoice() {

        if (!client.isReady() || reconnecting) return;

        reconnecting = true;

        try {

            const channel = await getVoiceChannel();

            const currentVoice = distube.voices.get(channel.guild.id);

            if (
                currentVoice &&
                currentVoice.channelId === channel.id
            ) {
                return;
            }

            await distube.voices.join(channel);

        } catch {
        } finally {
            reconnecting = false;
        }
    }


    distube.on('finish', async (queue) => {

        const guildId = queue.id;

        if (manuallyStopped.has(guildId)) {
            manuallyStopped.delete(guildId);
            return;
        }

        const originalMessage = lastRequestMessages.get(guildId);

        lastRequestMessages.delete(guildId);

        await replyToMessage(
            originalMessage,
            STOP_MESSAGE
        );

    });


    client.once(Events.ClientReady, async () => {

        await connectVoice();

        const timer = setInterval(
            connectVoice,
            RECONNECT_INTERVAL
        );

        timer.unref?.();

    });


    async function playMusic(message, query) {

        try {

            const channel = await getVoiceChannel(message.guild);

            const permissions = channel.permissionsFor(client.user);

            if (
                !permissions?.has(PermissionsBitField.Flags.Connect) ||
                !permissions?.has(PermissionsBitField.Flags.Speak)
            ) {
                return replyToMessage(
                    message,
                    'البوت يحتاج صلاحيات Connect و Speak'
                );
            }

            const currentVoice = distube.voices.get(message.guild.id);

            if (
                !currentVoice ||
                currentVoice.channelId !== voiceChannelId
            ) {
                await distube.voices.join(channel);
            }


            await distube.play(
                channel,
                query,
                {
                    member: message.member,
                    textChannel: message.channel,
                    message: message
                }
            );

            const queue = distube.getQueue(message.guild.id);

            if (!queue) return;

            queue.setVolume(VOLUME);

            lastRequestMessages.set(
                message.guild.id,
                message
            );

            const songs = queue.songs || [];

            const song = songs[songs.length - 1];

            if (!song) return;

            const songIndex = songs.indexOf(song);

            const position = songIndex >= 0
                ? songIndex + 1
                : songs.length;

            await replyToMessage(
                message,
                `${ADD_EMOJI} , Added: **${song.name}** - (${song.formattedDuration}), to position **#${position}**`
            );

        } catch (error) {

            await replyToMessage(
                message,
                ` تعذر تشغيل الموسيقى.\n\`${String(error.message || 'Unknown error').slice(0, 1500)}\``
            );

        }

    }


    async function stopMusic(message) {

        try {

            const queue = distube.getQueue(message.guild.id);

            if (!queue) return;

            if (queue.songs.length > 1) {

                await queue.skip();

            } else {

                manuallyStopped.add(message.guild.id);

                lastRequestMessages.delete(message.guild.id);

                try {
                    await queue.stop();
                } finally {

                    setTimeout(() => {
                        manuallyStopped.delete(message.guild.id);
                    }, 5000).unref?.();

                }

                await replyToMessage(
                    message,
                    STOP_MESSAGE
                );

            }

        } catch {

            manuallyStopped.delete(message.guild.id);

            await replyToMessage(
                message,
                'erorr'
            );

        }

    }


    client.on(Events.MessageCreate, (message) => {

        if (message.author.bot || !message.guild) return;

        if (message.channelId !== voiceChannelId) return;

        if (
            message.member?.voice?.channelId !== voiceChannelId
        ) return;

        const content = message.content.trim();

        if (!content) return;

        const args = content.split(/\s+/);

        const command = args.shift().toLowerCase();

        // PLAY

        if (PLAY_COMMANDS.includes(command)) {

            if (!args.length) {

                void replyToMessage(
                    message,
                    'اكتب اسم الأغنية أو رابطها'
                );

                return;
            }

            void playMusic(
                message,
                args.join(' ')
            );

            return;
        }


        if (STOP_COMMANDS.includes(command)) {

            void stopMusic(message);

        }

    });


    client.on(Events.VoiceStateUpdate, (oldState, newState) => {

        if (!client.user || oldState.id !== client.user.id) return;

        if (
            oldState.channelId === voiceChannelId &&
            newState.channelId !== voiceChannelId
        ) {

            setTimeout(() => {
                void connectVoice();
            }, 3000).unref?.();

        }

    });


    client.login(token).catch(() => {});

}


config.bots.forEach((botConfig, index) => {
    createBot(botConfig, index);
});
