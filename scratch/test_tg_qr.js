const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');

const TG_API_ID = 1738362;
const TG_API_HASH = '344583e45741c457fe1862106095a5eb';

async function test() {
  try {
    const session = new StringSession('');
    const client = new TelegramClient(session, TG_API_ID, TG_API_HASH, {
      connectionRetries: 5
    });
    await client.connect();
    console.log('Connected to Telegram. Requesting QR...');

    await client.signInUserWithQrCode(
      { apiId: TG_API_ID, apiHash: TG_API_HASH },
      {
        onError: (err) => {
          console.error('onError callback:', err);
        },
        qrCode: async (code) => {
          console.log('qrCode callback received! Keys of code:', Object.keys(code));
          console.log('code.token type:', typeof code.token);
          if (code.token) {
            console.log('code.token isBuffer:', Buffer.isBuffer(code.token));
            console.log('code.token string base64:', code.token.toString('base64'));
          }
          await client.disconnect();
          process.exit(0);
        }
      }
    );
  } catch (err) {
    console.error('Test failed with error:', err);
    process.exit(1);
  }
}

test();
