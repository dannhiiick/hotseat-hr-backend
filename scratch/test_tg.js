const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');

const TG_API_ID = 1738362;
const TG_API_HASH = '344583e45741c457fe1862106095a5eb';

async function test() {
  console.log('Starting TelegramClient test...');
  try {
    const session = new StringSession('');
    const client = new TelegramClient(session, TG_API_ID, TG_API_HASH, {
      connectionRetries: 5
    });
    console.log('Client created, connecting...');
    await client.connect();
    console.log('Connected successfully!');
    await client.disconnect();
    console.log('Disconnected!');
  } catch (err) {
    console.error('Test failed with error:', err);
  }
}

test();
