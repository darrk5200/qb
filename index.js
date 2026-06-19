const { Client, GatewayIntentBits, EmbedBuilder, AttachmentBuilder, Collection } = require('discord.js');
const sqlite3 = require('sqlite3').verbose();
const { open } = require('sqlite');
const path = require('path');
const fs = require('fs');
const { createCanvas } = require('canvas');

// Bot configuration
const TOKEN = 'YOUR_BOT_TOKEN_HERE';
const PREFIX = 'q';
const DAILY_AMOUNT = 3;

// Initialize database
let db;

async function initializeDatabase() {
    const dbPath = path.join(__dirname, 'economy.db');
    
    // Check if database exists, if not create it
    db = await open({
        filename: dbPath,
        driver: sqlite3.Database
    });

    // Create users table if it doesn't exist
    await db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            user_id TEXT PRIMARY KEY,
            balance INTEGER DEFAULT 0,
            last_daily TIMESTAMP
        )
    `);

    console.log('Database initialized successfully');
}

// Create the bot client
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages
    ]
});

// Command cooldowns
const cooldowns = new Collection();

// Helper function to get user data
async function getUserData(userId) {
    let user = await db.get('SELECT * FROM users WHERE user_id = ?', userId);
    if (!user) {
        await db.run('INSERT INTO users (user_id, balance) VALUES (?, ?)', userId, 0);
        user = await db.get('SELECT * FROM users WHERE user_id = ?', userId);
    }
    return user;
}

// Helper function to update user balance
async function updateBalance(userId, amount) {
    await db.run('UPDATE users SET balance = balance + ? WHERE user_id = ?', amount, userId);
}

// Helper function to update daily timestamp
async function updateDaily(userId) {
    await db.run('UPDATE users SET last_daily = CURRENT_TIMESTAMP WHERE user_id = ?', userId);
}

// Function to generate balance image
function generateBalanceImage(balance, username) {
    const width = 800;
    const height = 400;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    // Black background
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    // Green text
    ctx.fillStyle = '#00ff00';
    ctx.font = 'bold 60px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw username
    ctx.font = 'bold 40px Arial';
    ctx.fillText(`${username}'s Balance`, width/2, 130);

    // Draw balance with larger font
    ctx.font = 'bold 80px Arial';
    ctx.fillText(`$${balance}`, width/2, 250);

    // Add some visual elements (border)
    ctx.strokeStyle = '#00ff00';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, width - 40, height - 40);

    // Add small decorative elements
    ctx.font = '20px Arial';
    ctx.fillStyle = '#00ff00';
    ctx.fillText('💰', 50, 50);
    ctx.fillText('💰', width - 50, height - 50);

    return canvas.toBuffer();
}

// Command handler
client.on('messageCreate', async (message) => {
    // Ignore bot messages and messages without prefix
    if (message.author.bot) return;
    if (!message.content.startsWith(PREFIX)) return;

    // Parse command and arguments
    const args = message.content.slice(PREFIX.length).trim().split(/ +/);
    const commandName = args.shift().toLowerCase();
    const userId = message.author.id;

    // Command cooldown check
    if (!cooldowns.has(commandName)) {
        cooldowns.set(commandName, new Collection());
    }

    const now = Date.now();
    const timestamps = cooldowns.get(commandName);
    const cooldownAmount = 3000; // 3 seconds cooldown

    if (timestamps.has(userId)) {
        const expirationTime = timestamps.get(userId) + cooldownAmount;
        if (now < expirationTime) {
            const timeLeft = (expirationTime - now) / 1000;
            return message.reply(`Please wait ${timeLeft.toFixed(1)} more second(s) before using this command again.`);
        }
    }

    timestamps.set(userId, now);
    setTimeout(() => timestamps.delete(userId), cooldownAmount);

    try {
        // Command execution
        switch (commandName) {
            case 'help':
                await handleHelp(message);
                break;

            case 'ping':
                await handlePing(message);
                break;

            case 'coinflip':
                await handleCoinflip(message, args);
                break;

            case 'daily':
                await handleDaily(message, userId);
                break;

            case 'balance':
            case 'bal':
                await handleBalance(message, userId, args);
                break;

            default:
                await message.reply('Unknown command. Use `qhelp` to see available commands.');
                break;
        }
    } catch (error) {
        console.error('Error executing command:', error);
        await message.reply('An error occurred while executing the command.');
    }
});

// Command functions

async function handleHelp(message) {
    const embed = new EmbedBuilder()
        .setColor(0x00ff00)
        .setTitle('💰 Economy Bot Commands')
        .setDescription('Here are the available commands:')
        .addFields(
            { name: `${PREFIX}help`, value: 'Shows this help message', inline: true },
            { name: `${PREFIX}ping`, value: 'Check bot latency', inline: true },
            { name: `${PREFIX}coinflip [heads/tails]`, value: 'Flip a coin and bet 1 coin', inline: true },
            { name: `${PREFIX}daily`, value: `Claim your daily ${DAILY_AMOUNT} coins`, inline: true },
            { name: `${PREFIX}balance or ${PREFIX}bal [@user]`, value: 'Check your or another user\'s balance with an image', inline: true }
        )
        .setFooter({ text: `Prefix: ${PREFIX}` });

    await message.reply({ embeds: [embed] });
}

async function handlePing(message) {
    const sent = await message.reply('Pinging...');
    const ping = sent.createdTimestamp - message.createdTimestamp;
    await sent.edit(`🏓 Pong! Latency: ${ping}ms | API Latency: ${Math.round(client.ws.ping)}ms`);
}

async function handleCoinflip(message, args) {
    const userId = message.author.id;
    const betAmount = 1;
    const userData = await getUserData(userId);

    if (userData.balance < betAmount) {
        return message.reply(`❌ You don't have enough coins! You need ${betAmount} coins to play.`);
    }

    const choice = args[0]?.toLowerCase();
    const validChoices = ['heads', 'tails'];
    
    if (!choice || !validChoices.includes(choice)) {
        return message.reply('Please specify `heads` or `tails`. Example: `qcoinflip heads`');
    }

    const result = Math.random() < 0.5 ? 'heads' : 'tails';
    const win = choice === result;

    // Update balance
    if (win) {
        await updateBalance(userId, betAmount);
    } else {
        await updateBalance(userId, -betAmount);
    }

    const newBalance = (await getUserData(userId)).balance;
    
    const embed = new EmbedBuilder()
        .setColor(win ? 0x00ff00 : 0xff0000)
        .setTitle('🪙 Coin Flip Result')
        .setDescription(`You chose **${choice}** and the coin landed on **${result}**!`)
        .addFields(
            { name: 'Result', value: win ? '✅ You won!' : '❌ You lost!', inline: true },
            { name: 'Amount', value: win ? `+${betAmount}` : `-${betAmount}`, inline: true },
            { name: 'New Balance', value: `${newBalance} coins`, inline: true }
        );

    await message.reply({ embeds: [embed] });
}

async function handleDaily(message, userId) {
    const userData = await getUserData(userId);
    const now = new Date();
    const lastDaily = userData.last_daily ? new Date(userData.last_daily) : null;

    // Check if 24 hours have passed
    if (lastDaily) {
        const hoursSinceLastDaily = (now - lastDaily) / (1000 * 60 * 60);
        if (hoursSinceLastDaily < 24) {
            const remainingHours = 24 - hoursSinceLastDaily;
            const hours = Math.floor(remainingHours);
            const minutes = Math.floor((remainingHours - hours) * 60);
            return message.reply(`⏰ You've already claimed your daily reward! Come back in ${hours}h ${minutes}m.`);
        }
    }

    // Give daily reward
    await updateBalance(userId, DAILY_AMOUNT);
    await updateDaily(userId);

    const newBalance = (await getUserData(userId)).balance;

    const embed = new EmbedBuilder()
        .setColor(0x00ff00)
        .setTitle('🎉 Daily Reward Claimed!')
        .setDescription(`You received **${DAILY_AMOUNT}** coins!`)
        .addFields(
            { name: 'New Balance', value: `${newBalance} coins`, inline: true },
            { name: 'Next Daily', value: 'Available in 24 hours', inline: true }
        )
        .setFooter({ text: 'Keep collecting your daily rewards!' });

    await message.reply({ embeds: [embed] });
}

async function handleBalance(message, userId, args) {
    let targetUser = message.author;
    
    // Check if user mentioned someone
    if (args.length > 0 && message.mentions.users.size > 0) {
        targetUser = message.mentions.users.first();
    }

    const userData = await getUserData(targetUser.id);
    const balance = userData.balance;

    try {
        // Generate the balance image
        const imageBuffer = generateBalanceImage(balance, targetUser.username);
        const attachment = new AttachmentBuilder(imageBuffer, { name: 'balance.png' });

        await message.reply({ 
            content: `${targetUser.username}'s Balance: **${balance}** coins`,
            files: [attachment] 
        });
    } catch (error) {
        console.error('Error generating balance image:', error);
        // Fallback to text-only response if image generation fails
        await message.reply(`${targetUser.username}'s balance: **${balance}** coins`);
    }
}

// Error handling
client.on('error', (error) => {
    console.error('Discord client error:', error);
});

client.on('ready', () => {
    console.log(`Logged in as ${client.user.tag}!`);
    console.log(`Bot is ready with prefix: ${PREFIX}`);
    console.log('Commands: help, ping, coinflip, daily, balance');
});

// Initialize database and start the bot
async function startBot() {
    try {
        await initializeDatabase();
        
        // Login the bot
        await client.login(TOKEN);
    } catch (error) {
        console.error('Failed to start bot:', error);
        if (db) await db.close();
        process.exit(1);
    }
}

// Handle process termination
process.on('SIGINT', async () => {
    console.log('Shutting down...');
    if (db) await db.close();
    client.destroy();
    process.exit(0);
});

// Start the bot
startBot();
