const { JWT } = require("google-auth-library");
const { createPrivateKey } = require("node:crypto");
let client;
function getVisionClient() {
  if (client) return client;
  const raw = process.env.GOOGLE_VISION_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  const account = JSON.parse(raw);
  if (account.type !== "service_account" || account.project_id !== "freecvresume-ocr" ||
      account.client_email !== "freecvresume-ocr@freecvresume-ocr.iam.gserviceaccount.com" ||
      createPrivateKey(account.private_key).asymmetricKeyType !== "rsa") throw new Error("Invalid Vision account");
  client = new JWT({email:account.client_email,key:account.private_key,keyId:account.private_key_id,
    scopes:["https://www.googleapis.com/auth/cloud-vision"]});
  return client;
}
async function visionHeaders(client) {
  const {token} = await client.getAccessToken();
  if (!token) throw new Error("Vision authentication unavailable");
  return {Authorization:"Bearer "+token};
}
module.exports = {getVisionClient,visionHeaders};
