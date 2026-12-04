import { AccessToken } from 'livekit-server-sdk';
const apiKey='<apikey>'
const apiSecret='<secret>'
async function main() {
  const token = new AccessToken(apiKey, apiSecret, {
    identity: '<user-id>',
    ttl: '1h',
  });

  token.addGrant({
    roomJoin: true,
    room: '<room-name>',
    canPublish: true,
    canSubscribe: true,
  });

  console.log(await token.toJwt());
}

main();